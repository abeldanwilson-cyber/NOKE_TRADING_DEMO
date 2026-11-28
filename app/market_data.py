# app/market_data.py — NSE ticker normalisation and 1-year daily OHLCV fetching via yfinance.
"""NSE market data module for NOKE Markets.

Normalises user-entered symbols to NSE format (`SYMBOL.NS`) and fetches
1 year of daily historical prices using yfinance. Never returns mocked or
hardcoded price data.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
import pandas as pd
import yfinance as yf

from app.config import Settings, get_settings

logger = logging.getLogger("noke_markets.market_data")

# Valid NSE base ticker pattern (supports alphanumeric, '&' as in M&M, and '-' as in BAJAJ-AUTO).
_NSE_SYMBOL_PATTERN = re.compile(r"^[A-Z0-9][A-Z0-9&-]{0,19}$")


class InvalidSymbolError(ValueError):
    """Raised when the user-supplied stock symbol is empty or syntactically invalid."""


class MarketDataError(RuntimeError):
    """Raised when fetching real NSE market data fails or returns no usable prices."""


@dataclass(frozen=True)
class MarketDataResult:
    """Container for validated 1-year NSE daily price history and summary metrics."""

    symbol: str
    nse_symbol: str
    history: pd.DataFrame
    trading_days: int
    latest_close: float
    previous_close: float | None
    day_change_pct: float | None
    high_1y: float
    low_1y: float
    start_date: str
    end_date: str
    currency: str = "INR"

    def to_summary_dict(self) -> dict[str, object]:
        """Serialize summary price statistics into a JSON-friendly dictionary."""
        return {
            "symbol": self.symbol,
            "nse_symbol": self.nse_symbol,
            "trading_days": self.trading_days,
            "latest_close": round(self.latest_close, 2),
            "previous_close": round(self.previous_close, 2) if self.previous_close is not None else None,
            "day_change_pct": round(self.day_change_pct * 100.0, 2) if self.day_change_pct is not None else None,
            "high_1y": round(self.high_1y, 2),
            "low_1y": round(self.low_1y, 2),
            "start_date": self.start_date,
            "end_date": self.end_date,
            "currency": self.currency,
        }

    def to_price_series(self) -> list[dict[str, object]]:
        """Serialize the 1-year daily closing history into compact `{date, close}` points."""
        if self.history is None or self.history.empty or "Close" not in self.history.columns:
            return []
        series: list[dict[str, object]] = []
        for idx, close_val in self.history["Close"].items():
            series.append(
                {
                    "date": pd.Timestamp(idx).strftime("%Y-%m-%d"),
                    "close": round(float(close_val), 2),
                }
            )
        return series


def normalize_nse_symbol(raw_symbol: str, nse_suffix: str = ".NS") -> tuple[str, str]:
    """Validate and normalise a raw ticker string into `(base_symbol, nse_symbol)`.

    Examples:
        - `"tcs"` -> `("TCS", "TCS.NS")`
        - `"INFY.NS"` -> `("INFY", "INFY.NS")`
        - `"NSE:RELIANCE"` -> `("RELIANCE", "RELIANCE.NS")`

    Raises:
        InvalidSymbolError: If the symbol is blank, uses a non-NSE exchange suffix,
            or contains disallowed characters.
    """
    if raw_symbol is None:
        raise InvalidSymbolError("Please enter an NSE stock symbol (e.g. TCS, INFY, RELIANCE).")

    cleaned = raw_symbol.strip().upper()
    if not cleaned:
        raise InvalidSymbolError("Please enter an NSE stock symbol (e.g. TCS, INFY, RELIANCE).")

    if cleaned.startswith("NSE:"):
        cleaned = cleaned[4:].strip()

    suffix_upper = nse_suffix.upper()
    if cleaned.endswith(suffix_upper):
        base = cleaned[: -len(suffix_upper)]
    elif "." in cleaned:
        raise InvalidSymbolError(
            f"Unsupported exchange suffix in '{raw_symbol}'. Enter an NSE symbol such as TCS or TCS.NS."
        )
    else:
        base = cleaned

    if not _NSE_SYMBOL_PATTERN.match(base):
        raise InvalidSymbolError(
            f"'{raw_symbol}' is not a valid NSE ticker format. Use letters/numbers (e.g. TCS, INFY, M&M, BAJAJ-AUTO)."
        )

    return base, f"{base}{suffix_upper}"


def _clean_price_dataframe(df: pd.DataFrame) -> pd.DataFrame:
    """Flatten columns if needed and retain sorted rows with valid positive Close prices."""
    if df is None or df.empty:
        return pd.DataFrame()

    cleaned = df.copy()
    if isinstance(cleaned.columns, pd.MultiIndex):
        cleaned.columns = cleaned.columns.get_level_values(0)

    if "Close" not in cleaned.columns:
        return pd.DataFrame()

    cleaned["Close"] = pd.to_numeric(cleaned["Close"], errors="coerce")
    cleaned = cleaned.dropna(subset=["Close"])
    cleaned = cleaned[cleaned["Close"] > 0]
    cleaned = cleaned.sort_index()
    return cleaned


def fetch_market_data(raw_symbol: str, settings: Settings | None = None) -> MarketDataResult:
    """Normalise `raw_symbol` to NSE format and fetch 1 year of daily prices via yfinance.

    Raises:
        InvalidSymbolError: When the ticker format itself is invalid.
        MarketDataError: When yfinance fails or returns no historical NSE trading data.
    """
    cfg = settings or get_settings()
    base_symbol, nse_symbol = normalize_nse_symbol(raw_symbol, cfg.nse_suffix)

    logger.info("Fetching %s daily price history for %s", cfg.history_period, nse_symbol)
    try:
        ticker = yf.Ticker(nse_symbol)
        raw_df = ticker.history(
            period=cfg.history_period,
            interval=cfg.history_interval,
            auto_adjust=True,
        )
    except Exception as exc:
        logger.error("yfinance fetch failed for %s: %s", nse_symbol, exc)
        raise MarketDataError(
            f"Failed to retrieve market data from Yahoo Finance for {nse_symbol}: {exc}"
        ) from exc

    history = _clean_price_dataframe(raw_df)
    if history.empty:
        logger.warning("No NSE price history returned for %s", nse_symbol)
        raise MarketDataError(
            f"No NSE trading data found for '{nse_symbol}'. Please verify the ticker is listed on NSE."
        )

    closes = history["Close"]
    latest_close = float(closes.iloc[-1])
    previous_close = float(closes.iloc[-2]) if len(closes) >= 2 else None
    day_change_pct = (
        (latest_close / previous_close) - 1.0
        if previous_close is not None and previous_close > 0
        else None
    )

    high_col = pd.to_numeric(history["High"], errors="coerce").dropna() if "High" in history.columns else closes
    low_col = pd.to_numeric(history["Low"], errors="coerce").dropna() if "Low" in history.columns else closes
    high_1y = float(high_col.max()) if not high_col.empty else float(closes.max())
    low_1y = float(low_col.min()) if not low_col.empty else float(closes.min())

    start_date = pd.Timestamp(history.index[0]).strftime("%Y-%m-%d")
    end_date = pd.Timestamp(history.index[-1]).strftime("%Y-%m-%d")

    logger.info(
        "Fetched %d trading days for %s (%s to %s), latest close INR %.2f",
        len(history),
        nse_symbol,
        start_date,
        end_date,
        latest_close,
    )

    return MarketDataResult(
        symbol=base_symbol,
        nse_symbol=nse_symbol,
        history=history,
        trading_days=int(len(history)),
        latest_close=latest_close,
        previous_close=previous_close,
        day_change_pct=day_change_pct,
        high_1y=high_1y,
        low_1y=low_1y,
        start_date=start_date,
        end_date=end_date,
        currency="INR",
    )
