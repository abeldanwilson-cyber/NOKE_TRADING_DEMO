# app/signals.py — Technical indicator calculation, per-signal directional votes, and agreement score.
"""Technical signal computation and agreement checking for NOKE Markets.

Computes six transparent indicators from 1-year daily NSE closing prices:
1. 1-month return (~21 trading days)
2. 3-month return (~63 trading days)
3. Price vs 50-day moving average
4. Price vs 200-day moving average
5. RSI(14) (Wilder smoothing)
6. Annualized 20-day realized volatility

Each indicator votes `bullish`, `bearish`, or `neutral`, and the module returns
all individual votes alongside the overall directional agreement score.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
import pandas as pd

from app.config import Settings, get_settings

VoteLiteral = str  # "bullish" | "bearish" | "neutral"


@dataclass(frozen=True)
class SignalItem:
    """Single technical indicator computation and directional vote."""

    key: str
    label: str
    value: float | None
    formatted_value: str
    vote: VoteLiteral
    detail: str

    def to_dict(self) -> dict[str, object]:
        """Convert the signal item into a JSON-serializable dictionary."""
        return {
            "key": self.key,
            "label": self.label,
            "value": round(self.value, 6) if self.value is not None else None,
            "formatted_value": self.formatted_value,
            "vote": self.vote,
            "detail": self.detail,
        }


@dataclass(frozen=True)
class SignalReport:
    """Aggregated result of all six technical indicators and their agreement."""

    signals: list[SignalItem]
    vote_counts: dict[str, int]
    dominant_vote: str
    has_tie: bool
    agreement_score: float

    def to_dict(self) -> dict[str, object]:
        """Serialize the complete signal report to a dictionary."""
        return {
            "items": [item.to_dict() for item in self.signals],
            "votes": {item.key: item.vote for item in self.signals},
            "vote_counts": self.vote_counts,
            "dominant_vote": self.dominant_vote,
            "has_tie": self.has_tie,
            "agreement_score": round(self.agreement_score, 4),
        }


def _compute_return_signal(
    closes: pd.Series,
    lookback_days: int,
    key: str,
    label: str,
    bullish_threshold: float,
    bearish_threshold: float,
) -> SignalItem:
    """Compute trailing percentage return over `lookback_days` and classify its vote."""
    if len(closes) <= lookback_days:
        return SignalItem(
            key=key,
            label=label,
            value=None,
            formatted_value="Insufficient data",
            vote="neutral",
            detail=f"Requires >{lookback_days} trading days (have {len(closes)}).",
        )

    latest = float(closes.iloc[-1])
    prior = float(closes.iloc[-(lookback_days + 1)])
    ret = (latest / prior) - 1.0
    formatted = f"{ret * 100.0:+.2f}%"

    if ret > bullish_threshold:
        vote = "bullish"
        detail = f"Above +{bullish_threshold * 100:.1f}% threshold over {lookback_days} trading days."
    elif ret < bearish_threshold:
        vote = "bearish"
        detail = f"Below {bearish_threshold * 100:.1f}% threshold over {lookback_days} trading days."
    else:
        vote = "neutral"
        detail = (
            f"Within {bearish_threshold * 100:.1f}% to +{bullish_threshold * 100:.1f}% neutral band."
        )

    return SignalItem(
        key=key,
        label=label,
        value=ret,
        formatted_value=formatted,
        vote=vote,
        detail=detail,
    )


def _compute_ma_signal(
    closes: pd.Series,
    window: int,
    key: str,
    label: str,
    deadband: float,
) -> SignalItem:
    """Compare latest closing price to a simple moving average over `window` trading days."""
    if len(closes) < window:
        return SignalItem(
            key=key,
            label=label,
            value=None,
            formatted_value=f"Insufficient data (<{window}D)",
            vote="neutral",
            detail=f"Requires at least {window} trading days (have {len(closes)}).",
        )

    latest = float(closes.iloc[-1])
    ma_value = float(closes.iloc[-window:].mean())
    diff_pct = (latest / ma_value) - 1.0
    formatted = f"{diff_pct * 100.0:+.2f}% (MA{window}: ₹{ma_value:,.2f})"

    if diff_pct > deadband:
        vote = "bullish"
        detail = f"Trading {diff_pct * 100.0:.2f}% above {window}-day moving average."
    elif diff_pct < -deadband:
        vote = "bearish"
        detail = f"Trading {abs(diff_pct) * 100.0:.2f}% below {window}-day moving average."
    else:
        vote = "neutral"
        detail = f"Trading within ±{deadband * 100.0:.1f}% of {window}-day moving average."

    return SignalItem(
        key=key,
        label=label,
        value=diff_pct,
        formatted_value=formatted,
        vote=vote,
        detail=detail,
    )


def _compute_rsi_signal(closes: pd.Series, settings: Settings) -> SignalItem:
    """Compute Wilder's RSI(14) and map momentum/stretch zones to a directional vote."""
    period = settings.rsi_period
    if len(closes) < period + 1:
        return SignalItem(
            key="rsi_14",
            label=f"RSI ({period})",
            value=None,
            formatted_value="Insufficient data",
            vote="neutral",
            detail=f"Requires at least {period + 1} trading days (have {len(closes)}).",
        )

    deltas = closes.diff().dropna()
    gains = deltas.clip(lower=0.0)
    losses = (-deltas).clip(lower=0.0)

    avg_gain = float(gains.ewm(alpha=1.0 / period, min_periods=period, adjust=False).mean().iloc[-1])
    avg_loss = float(losses.ewm(alpha=1.0 / period, min_periods=period, adjust=False).mean().iloc[-1])

    if avg_loss == 0.0:
        rsi = 50.0 if avg_gain == 0.0 else 100.0
    else:
        rs = avg_gain / avg_loss
        rsi = 100.0 - (100.0 / (1.0 + rs))

    formatted = f"{rsi:.1f}"

    if rsi > settings.rsi_overbought:
        vote = "bearish"
        detail = f"Overbought (>{settings.rsi_overbought:.0f}); short-term upside may be stretched."
    elif rsi > settings.rsi_bullish_min:
        vote = "bullish"
        detail = (
            f"Constructive upward momentum ({settings.rsi_bullish_min:.0f}–{settings.rsi_overbought:.0f})."
        )
    elif rsi < settings.rsi_oversold:
        vote = "bullish"
        detail = f"Oversold (<{settings.rsi_oversold:.0f}); downside selling may be stretched."
    elif rsi < settings.rsi_bearish_max:
        vote = "bearish"
        detail = (
            f"Weak downward momentum ({settings.rsi_oversold:.0f}–{settings.rsi_bearish_max:.0f})."
        )
    else:
        vote = "neutral"
        detail = f"Balanced momentum ({settings.rsi_bearish_max:.0f}–{settings.rsi_bullish_min:.0f})."

    return SignalItem(
        key="rsi_14",
        label=f"RSI ({period})",
        value=rsi,
        formatted_value=formatted,
        vote=vote,
        detail=detail,
    )


def _compute_volatility_signal(closes: pd.Series, settings: Settings) -> SignalItem:
    """Compute annualized realized volatility over `volatility_window` daily returns."""
    window = settings.volatility_window
    if len(closes) < window + 1:
        return SignalItem(
            key="volatility",
            label=f"Volatility ({window}D Ann.)",
            value=None,
            formatted_value="Insufficient data",
            vote="neutral",
            detail=f"Requires at least {window + 1} trading days (have {len(closes)}).",
        )

    daily_returns = closes.pct_change().dropna().iloc[-window:]
    ann_vol = float(daily_returns.std(ddof=1) * math.sqrt(settings.trading_days_per_year))
    formatted = f"{ann_vol * 100.0:.1f}%"

    if ann_vol < settings.volatility_low_max:
        vote = "bullish"
        detail = f"Calm price regime (<{settings.volatility_low_max * 100.0:.0f}% annualized)."
    elif ann_vol > settings.volatility_high_min:
        vote = "bearish"
        detail = f"Elevated swing risk (>{settings.volatility_high_min * 100.0:.0f}% annualized)."
    else:
        vote = "neutral"
        detail = (
            f"Moderate volatility ({settings.volatility_low_max * 100.0:.0f}%–"
            f"{settings.volatility_high_min * 100.0:.0f}% annualized)."
        )

    return SignalItem(
        key="volatility",
        label=f"Volatility ({window}D Ann.)",
        value=ann_vol,
        formatted_value=formatted,
        vote=vote,
        detail=detail,
    )


def compute_agreement(votes: list[VoteLiteral]) -> tuple[dict[str, int], str, bool, float]:
    """Calculate vote counts, plurality winner (or `'mixed'` on ties), and agreement score."""
    counts: dict[str, int] = {"bullish": 0, "bearish": 0, "neutral": 0}
    for vote in votes:
        if vote in counts:
            counts[vote] += 1

    total = len(votes)
    if total == 0:
        return counts, "mixed", True, 0.0

    max_count = max(counts.values())
    leaders = [direction for direction, count in counts.items() if count == max_count]
    has_tie = len(leaders) > 1
    dominant_vote = leaders[0] if not has_tie else "mixed"
    agreement_score = max_count / total
    return counts, dominant_vote, has_tie, agreement_score


def compute_signals(history: pd.DataFrame, settings: Settings | None = None) -> SignalReport:
    """Compute all six technical signals, their votes, and the directional agreement score."""
    cfg = settings or get_settings()
    if history is None or history.empty or "Close" not in history.columns:
        raise ValueError("Price history DataFrame must contain non-empty 'Close' prices.")

    closes = pd.to_numeric(history["Close"], errors="coerce").dropna()
    if closes.empty:
        raise ValueError("Price history contains no valid numeric 'Close' prices.")

    items: list[SignalItem] = [
        _compute_return_signal(
            closes=closes,
            lookback_days=cfg.return_1m_days,
            key="return_1m",
            label="1-Month Return",
            bullish_threshold=cfg.return_1m_bullish,
            bearish_threshold=cfg.return_1m_bearish,
        ),
        _compute_return_signal(
            closes=closes,
            lookback_days=cfg.return_3m_days,
            key="return_3m",
            label="3-Month Return",
            bullish_threshold=cfg.return_3m_bullish,
            bearish_threshold=cfg.return_3m_bearish,
        ),
        _compute_ma_signal(
            closes=closes,
            window=cfg.ma_short_window,
            key="price_vs_ma50",
            label="Price vs 50-Day MA",
            deadband=cfg.ma_diff_deadband,
        ),
        _compute_ma_signal(
            closes=closes,
            window=cfg.ma_long_window,
            key="price_vs_ma200",
            label="Price vs 200-Day MA",
            deadband=cfg.ma_diff_deadband,
        ),
        _compute_rsi_signal(closes=closes, settings=cfg),
        _compute_volatility_signal(closes=closes, settings=cfg),
    ]

    counts, dominant_vote, has_tie, agreement_score = compute_agreement([i.vote for i in items])
    return SignalReport(
        signals=items,
        vote_counts=counts,
        dominant_vote=dominant_vote,
        has_tie=has_tie,
        agreement_score=agreement_score,
    )
