# app/config.py — Centralized configuration, model names, thresholds, and settings for NOKE Markets.
"""Centralized configuration for NOKE Markets.

All model identifiers, technical indicator thresholds, reliability gates,
and retry/backoff settings live in this module. Secrets are read exclusively
from environment variables (.env locally) and are never logged or hardcoded.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from dotenv import load_dotenv

# Resolve project root (`noke-markets/`) and optional workspace parent `.env` for local dev.
PROJECT_ROOT: Path = Path(__file__).resolve().parent.parent
WORKSPACE_ROOT: Path = PROJECT_ROOT.parent

# Load local `noke-markets/.env` first; fall back to parent workspace `.env` if present without overriding.
load_dotenv(PROJECT_ROOT / ".env", override=False)
load_dotenv(WORKSPACE_ROOT / ".env", override=False)

# Mandatory UI/API disclaimers and honest framing strings
DISCLAIMER_TEXT: str = "Research support, not financial advice."
HONESTY_NOTE: str = "This is an evidence-consistency check, not a price prediction."

# Gemini model configuration — ALL model names live here.
DEFAULT_GENERATION_MODEL: str = "gemini-4-hydrogen"

# Ordered preference patterns used when selecting the closest fast model from `client.models.list()`
# if `DEFAULT_GENERATION_MODEL` is unavailable (404/unsupported) for the active API key.
FAST_MODEL_PREFERENCES: tuple[str, ...] = (
    "gemini-3.8-flash",
    "gemini-3.7-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "flash",
)

# Model-specific thinking_level rules — ALL model names and defaults live in config.py.
# Never use thinking_budget on Gemini 3+/4 models and never pass "minimal" to Gemini 4.
MODEL_THINKING_LEVELS: dict[str, str] = {
    "gemini-3.5-flash-lite": "minimal",
    "gemini-3.1-flash-lite": "minimal",
    "gemini-4-hydrogen": "low",
    "gemini-4-neon": "low",
    "gemini-4-argon": "low",
    "gemini-4-carbon": "low",
    "gemini-3.8-flash": "low",
    "gemini-3.7-flash": "low",
    "gemini-3.6-flash": "low",
    "gemini-3.5-flash": "low",
}


def resolve_thinking_level(model_name: str) -> str | None:
    """Return the lowest valid `thinking_level` for `model_name`, or `None` to omit `thinking_config`.

    Rules:
    - `gemini-3.5-flash-lite` (and 3.x flash-lite variants): `"minimal"`
    - Gemini 4 models (`gemini-4-hydrogen`, `gemini-4-neon`, etc.): `"low"` (never `"minimal"`)
    - Other Gemini 3+ models: `"low"`
    - Older/unknown models: `None` (omit `thinking_config`)
    """
    normalized = model_name.strip().lower()
    if normalized.startswith("models/"):
        normalized = normalized[7:]

    if normalized in MODEL_THINKING_LEVELS:
        return MODEL_THINKING_LEVELS[normalized]
    if normalized.startswith("gemini-4"):
        return "low"
    if normalized.startswith("gemini-3") and "flash-lite" in normalized:
        return "minimal"
    if normalized.startswith("gemini-3"):
        return "low"
    return None
EXCLUDED_MODEL_SUBSTRINGS: tuple[str, ...] = (
    "embedding",
    "image",
    "imagen",
    "veo",
    "tts",
    "audio",
    "live",
    "robotics",
    "computer-use",
    "aqa",
    "bisheng",
    "learnlm",
    "banana",
)


@dataclass(frozen=True)
class Settings:
    """Immutable application settings and analytical thresholds."""

    # Server & runtime
    app_name: str = "NOKE Markets"
    app_version: str = "1.0.0"
    port: int = field(default_factory=lambda: int(os.getenv("PORT", "8080")))
    log_level: str = field(default_factory=lambda: os.getenv("LOG_LEVEL", "INFO").upper())

    # Caching & API rate limiting
    cache_ttl_seconds: int = 600        # 10-minute in-memory cache per normalised NSE symbol
    rate_limit_requests: int = 10       # Max requests per client IP per window
    rate_limit_window_seconds: int = 60 # 1-minute sliding rate-limit window

    # Market data settings
    nse_suffix: str = ".NS"
    history_period: str = "1y"
    history_interval: str = "1d"
    trading_days_per_year: int = 252

    # Technical indicator windows
    return_1m_days: int = 21
    return_3m_days: int = 63
    ma_short_window: int = 50
    ma_long_window: int = 200
    rsi_period: int = 14
    volatility_window: int = 20

    # Technical vote thresholds
    return_1m_bullish: float = 0.02     # > +2.0% over ~1 month -> bullish
    return_1m_bearish: float = -0.02    # < -2.0% over ~1 month -> bearish
    return_3m_bullish: float = 0.05     # > +5.0% over ~3 months -> bullish
    return_3m_bearish: float = -0.05    # < -5.0% over ~3 months -> bearish
    ma_diff_deadband: float = 0.01      # +/- 1.0% around 50/200 DMA -> neutral
    rsi_bullish_min: float = 55.0       # 55 < RSI <= 70 -> bullish momentum
    rsi_overbought: float = 70.0        # RSI > 70 -> bearish (overbought stretch)
    rsi_bearish_max: float = 45.0       # 30 <= RSI < 45 -> bearish momentum
    rsi_oversold: float = 30.0          # RSI < 30 -> bullish (oversold stretch)
    volatility_low_max: float = 0.20    # < 20% annualized vol -> bullish (calm regime)
    volatility_high_min: float = 0.32   # > 32% annualized vol -> bearish (elevated risk)

    # Reliability gate thresholds
    min_trading_days: int = 200
    signal_agreement_threshold: float = 0.60
    min_evidence_confidence: float = 0.60
    signal_weight_in_confidence: float = 0.50
    evidence_weight_in_confidence: float = 0.50

    # Gemini API & retry settings
    generation_model: str = field(
        default_factory=lambda: os.getenv("GEMINI_MODEL", DEFAULT_GENERATION_MODEL).strip()
        or DEFAULT_GENERATION_MODEL
    )
    fast_model_preferences: tuple[str, ...] = FAST_MODEL_PREFERENCES
    excluded_model_substrings: tuple[str, ...] = EXCLUDED_MODEL_SUBSTRINGS
    gemini_timeout_ms: int = 45000
    max_retries: int = 3
    initial_backoff_seconds: float = 1.5
    backoff_multiplier: float = 2.0

    @property
    def thinking_level(self) -> str | None:
        """Return the active `thinking_level` resolved for `generation_model`."""
        return resolve_thinking_level(self.generation_model)


def get_settings() -> Settings:
    """Return a fresh Settings instance reflecting current environment variables."""
    return Settings()


def get_gemini_api_key() -> str | None:
    """Read GEMINI_API_KEY from the environment without logging or exposing its value."""
    key = os.getenv("GEMINI_API_KEY")
    if key:
        stripped = key.strip().strip("\"'")
        return stripped if stripped else None
    return None
