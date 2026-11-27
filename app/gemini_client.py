# app/gemini_client.py — Parallel-ready Google Search grounding, low-thinking synthesis, retries, and call logging.
"""Gemini API client wrapper for NOKE Markets.

Designed for low-latency parallel execution:
1. `fetch_grounded_context(symbol, nse_symbol)`: Runs Google Search grounding
   with a <= 5 bullet (<150 words) prompt and the lowest supported thinking
   level (`LOW` on `gemini-4-hydrogen`) so it can execute concurrently with
   NSE price fetching and signal computation.
2. `synthesize_from_grounded_or_fallback(...)`: Runs a single structured JSON
   synthesis call (lowest thinking level) using ONLY the verified NSE market
   data, computed signals, and grounded bullets (or falls back gracefully to
   price-and-technical-only synthesis with `Fundamentals: "Unavailable right now"`
   when search grounding fails after retries).

Every Gemini call logs `model`, `config`, `prompt`, and `output` (never the
API key), enforces a strict maximum of 3 retries with exponential backoff, and
supports automatic HTTP 404 fast-model fallback via `client.models.list()`.
"""

from __future__ import annotations

import json
import logging
import random
import threading
import time
from dataclasses import dataclass
from typing import Callable

from google import genai
from google.genai import errors as genai_errors
from google.genai import types
from pydantic import BaseModel, Field

from app.config import Settings, get_gemini_api_key, get_settings, resolve_thinking_level
from app.market_data import MarketDataResult
from app.signals import SignalReport

FUNDAMENTALS_UNAVAILABLE_TEXT: str = "Unavailable right now"
SEARCH_UNAVAILABLE_NOTE: str = (
    "Search data was unavailable. Price action, risks, and outlook were generated "
    "from NSE price data and technical signals only."
)


class _KeyRedactingFilter(logging.Filter):
    """Logging filter that scrubs `GEMINI_API_KEY` if it ever appears in log records."""

    def filter(self, record: logging.LogRecord) -> bool:
        """Redact any occurrence of the configured API key from the formatted message."""
        secret = get_gemini_api_key()
        if secret:
            msg = record.getMessage()
            if secret in msg:
                record.msg = msg.replace(secret, "[REDACTED_API_KEY]")
                record.args = ()
        return True


logger = logging.getLogger("noke_markets.gemini")
logger.addFilter(_KeyRedactingFilter())

# Cached resolved model name if the primary configured model returns 404/NOT_FOUND.
_RESOLVED_MODEL_CACHE: dict[str, str] = {}

# Pooled Gemini clients keyed by (api_key_hash, timeout_ms) to reuse HTTP/TLS connections.
_CLIENT_POOL: dict[tuple[int, int], genai.Client] = {}
_CLIENT_POOL_LOCK = threading.Lock()


class GeminiCallError(RuntimeError):
    """Raised when a Gemini API request fails or returns unusable output."""


class SynthesisSchema(BaseModel):
    """Structured JSON schema returned when grounded search data is available."""

    company_name: str = Field(
        description="Full company name listed on NSE India, or the ticker symbol if uncertain."
    )
    price_action: str = Field(
        description="2 to 3 plain-language sentences describing recent NSE price action and technical posture using ONLY the provided numbers."
    )
    fundamentals: str = Field(
        description="2 to 3 plain-language sentences summarizing business fundamentals and financial metrics using ONLY the grounded data provided."
    )
    risks: str = Field(
        description="2 to 3 plain-language sentences outlining key company, valuation, volatility, or data-completeness risks using ONLY the provided data."
    )
    outlook: str = Field(
        description="2 to 3 plain-language sentences summarizing what the combined evidence indicates without making price predictions or giving buy/sell advice."
    )
    evidence_confidence: float = Field(
        ge=0.0,
        le=1.0,
        description="Score from 0.0 to 1.0 measuring completeness, recency, and internal consistency of the provided evidence.",
    )
    reasons: list[str] = Field(
        description="2 to 4 concise plain-language bullet points explaining the evidence_confidence score and key supporting or conflicting facts."
    )


class TechnicalOnlySynthesisSchema(BaseModel):
    """Structured JSON schema used when Google Search grounding is unavailable."""

    price_action: str = Field(
        description="2 to 3 plain-language sentences describing recent NSE price action and technical indicators using ONLY the provided numbers."
    )
    risks: str = Field(
        description="2 to 3 plain-language sentences outlining technical, volatility, drawdown, or momentum risks using ONLY the provided price and signal data."
    )
    outlook: str = Field(
        description="2 to 3 plain-language sentences summarizing what the price trend and technical indicators show without making price predictions or buy/sell advice."
    )
    evidence_confidence: float = Field(
        ge=0.0,
        le=1.0,
        description="Score from 0.0 to 1.0 measuring ONLY the completeness and internal consistency of the provided NSE price history and technical signals (do not penalize for unavailable web search).",
    )
    reasons: list[str] = Field(
        description="2 to 4 concise plain-language bullet points explaining the consistency of the price history and technical signals."
    )


@dataclass(frozen=True)
class GroundingSource:
    """Web citation returned by Gemini Google Search grounding metadata."""

    title: str
    url: str

    def to_dict(self) -> dict[str, str]:
        """Serialize grounding citation to a dictionary."""
        return {"title": self.title, "url": self.url}


@dataclass(frozen=True)
class GroundingResult:
    """Output from Stage 1 Google Search grounding call (runnable in parallel with market data)."""

    available: bool
    model_used: str
    summary: str | None
    sources: list[GroundingSource]
    note: str | None = None
    error: str | None = None


@dataclass(frozen=True)
class GeminiResearchResult:
    """Complete output from the Gemini research and synthesis pipeline."""

    model_used: str
    company_name: str
    grounded_summary: str | None
    sources: list[GroundingSource]
    price_action: str
    fundamentals: str
    risks: str
    outlook: str
    evidence_confidence: float
    reasons: list[str]
    search_available: bool = True
    search_note: str | None = None

    def to_sections_dict(self) -> dict[str, str]:
        """Return the four plain-language research sections."""
        return {
            "price_action": self.price_action,
            "fundamentals": self.fundamentals,
            "risks": self.risks,
            "outlook": self.outlook,
        }

    def to_dict(self) -> dict[str, object]:
        """Serialize the research result into a JSON-compatible dictionary."""
        return {
            "model_used": self.model_used,
            "company_name": self.company_name,
            "search_available": self.search_available,
            "search_note": self.search_note,
            "sections": self.to_sections_dict(),
            "evidence_confidence": round(self.evidence_confidence, 4),
            "reasons": self.reasons,
            "sources": [src.to_dict() for src in self.sources],
            "grounded_summary": self.grounded_summary,
        }


def _strip_models_prefix(model_name: str) -> str:
    """Normalise `'models/gemini-...'` identifiers to `'gemini-...'`."""
    cleaned = model_name.strip()
    return cleaned[7:] if cleaned.startswith("models/") else cleaned


def _build_thinking_config(model_name: str) -> types.ThinkingConfig | None:
    """Construct a `ThinkingConfig` using `thinking_level` appropriate for `model_name`.

    Uses `"minimal"` for `gemini-3.5-flash-lite` and `"low"` for Gemini 4 models
    (`gemini-4-hydrogen`, `gemini-4-neon`). Never sets `thinking_budget`.
    """
    level_name = resolve_thinking_level(model_name)
    if not level_name:
        return None
    thinking_enum = getattr(types, "ThinkingLevel", None)
    enum_key = level_name.upper()
    if thinking_enum is not None and hasattr(thinking_enum, enum_key):
        return types.ThinkingConfig(thinking_level=getattr(thinking_enum, enum_key))
    return None


def _is_model_not_found_error(exc: Exception) -> bool:
    """Return True if `exc` indicates the requested model name does not exist or is retired."""
    code = getattr(exc, "code", None)
    text = str(exc).lower()
    if code == 404 or "404" in text or "not_found" in text or "not found" in text:
        return True
    if code == 400 and ("model" in text and ("not supported" in text or "invalid" in text)):
        return True
    return False


def _is_thinking_config_error(exc: Exception) -> bool:
    """Return True if a model rejects `thinking_config` with HTTP 400."""
    code = getattr(exc, "code", None)
    text = str(exc).lower()
    return (code == 400 or "400" in text) and "thinking" in text


def _is_retryable_error(exc: Exception) -> bool:
    """Return True for retryable Gemini/network errors (429, 500, 502, 503, 504, timeouts)."""
    if isinstance(exc, (TimeoutError, ConnectionError)):
        return True
    code = getattr(exc, "code", None)
    if code in (429, 500, 502, 503, 504):
        return True
    if code in (400, 401, 403, 404):
        return False
    text = str(exc).upper()
    return any(
        token in text
        for token in (
            "429",
            "500",
            "502",
            "503",
            "504",
            "RESOURCE_EXHAUSTED",
            "UNAVAILABLE",
            "INTERNAL",
            "DEADLINE_EXCEEDED",
            "TOO MANY REQUESTS",
            "TIMED OUT",
            "TIMEOUT",
        )
    )


def list_available_generation_models(client: genai.Client) -> list[str]:
    """List model names available to the active API key that support `generateContent`."""
    available: list[str] = []
    for model_obj in client.models.list():
        raw_name = getattr(model_obj, "name", "") or ""
        if not raw_name:
            continue
        actions = getattr(model_obj, "supported_actions", None) or []
        if actions and "generateContent" not in actions:
            continue
        available.append(_strip_models_prefix(raw_name))
    return available


def choose_closest_fast_model(available_models: list[str], settings: Settings) -> str:
    """Select the closest fast text-generation model from `available_models` using `settings`."""
    filtered = [
        m
        for m in available_models
        if not any(excluded in m.lower() for excluded in settings.excluded_model_substrings)
    ]
    pool = filtered if filtered else available_models
    if not pool:
        raise GeminiCallError("No generateContent-capable models are available for this API key.")

    for pref in settings.fast_model_preferences:
        pref_lower = pref.lower()
        for candidate in pool:
            if candidate.lower() == pref_lower:
                return candidate
        for candidate in pool:
            if pref_lower in candidate.lower():
                return candidate

    return pool[0]


def _serialize_config_for_log(config: types.GenerateContentConfig) -> dict[str, object]:
    """Build a clean, secret-free dictionary representation of `GenerateContentConfig` for logging."""
    has_google_search = False
    if config.tools:
        for tool in config.tools:
            if getattr(tool, "google_search", None) is not None:
                has_google_search = True
    schema_name = None
    if config.response_schema is not None:
        schema_name = getattr(config.response_schema, "__name__", str(config.response_schema))
    thinking_level = None
    if config.thinking_config is not None:
        tl = getattr(config.thinking_config, "thinking_level", None)
        thinking_level = getattr(tl, "value", str(tl)) if tl is not None else None

    return {
        "thinking_level": thinking_level,
        "google_search_grounding": has_google_search,
        "response_mime_type": config.response_mime_type,
        "response_schema": schema_name,
    }


def _call_gemini_with_retry(
    *,
    client: genai.Client,
    model_name: str,
    prompt: str,
    config: types.GenerateContentConfig,
    settings: Settings,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> tuple[types.GenerateContentResponse, str]:
    """Execute `generate_content` with 404 model fallback, max-3 backoff retries, and full logging."""
    active_model = _RESOLVED_MODEL_CACHE.get(model_name, model_name)
    active_config = config
    attempt = 0
    tried_fallback_discovery = False
    dropped_thinking_config = False

    while True:
        config_log = _serialize_config_for_log(active_config)
        try:
            response = client.models.generate_content(
                model=active_model,
                contents=prompt,
                config=active_config,
            )
            output_text = response.text or ""
            logger.info(
                "GEMINI_CALL | status=OK | model=%s | config=%s | prompt=%s | output=%s",
                active_model,
                json.dumps(config_log),
                json.dumps(prompt),
                json.dumps(output_text),
            )
            return response, active_model

        except Exception as exc:
            logger.warning(
                "GEMINI_CALL | status=ERROR | attempt=%d | model=%s | config=%s | prompt=%s | output=%s",
                attempt + 1,
                active_model,
                json.dumps(config_log),
                json.dumps(prompt),
                json.dumps(f"{type(exc).__name__}: {exc}"),
            )

            # If a fallback model rejects thinking_config, strip thinking_config and retry once.
            if (
                not dropped_thinking_config
                and active_config.thinking_config is not None
                and _is_thinking_config_error(exc)
            ):
                dropped_thinking_config = True
                active_config = active_config.model_copy(update={"thinking_config": None})
                logger.warning(
                    "Model '%s' rejected thinking_config; retrying without thinking_config.",
                    active_model,
                )
                continue

            # If configured default model name errors as not found / unsupported, discover closest fast model.
            if not tried_fallback_discovery and _is_model_not_found_error(exc):
                tried_fallback_discovery = True
                logger.warning(
                    "Model '%s' unavailable; listing available models to select closest fast model.",
                    active_model,
                )
                available = list_available_generation_models(client)
                candidates = [m for m in available if m != active_model]
                fallback_model = choose_closest_fast_model(candidates, settings)
                _RESOLVED_MODEL_CACHE[model_name] = fallback_model
                logger.info(
                    "Selected fallback fast model '%s' from %d available models.",
                    fallback_model,
                    len(available),
                )
                active_model = fallback_model
                active_config = active_config.model_copy(
                    update={"thinking_config": _build_thinking_config(active_model)}
                )
                continue

            # Retry with exponential backoff up to settings.max_retries (3).
            if _is_retryable_error(exc) and attempt < settings.max_retries:
                backoff = settings.initial_backoff_seconds * (
                    settings.backoff_multiplier ** attempt
                )
                jitter = random.uniform(0.0, 0.25 * backoff)
                wait_seconds = round(backoff + jitter, 2)
                attempt += 1
                logger.warning(
                    "Transient/quota Gemini error (attempt %d/%d) on model '%s'; retrying in %.2fs.",
                    attempt,
                    settings.max_retries,
                    active_model,
                    wait_seconds,
                )
                sleep_fn(wait_seconds)
                continue

            if isinstance(exc, genai_errors.APIError):
                code = getattr(exc, "code", None)
                raise GeminiCallError(
                    f"Gemini API error ({code}) on model '{active_model}': {exc}"
                ) from exc
            raise GeminiCallError(
                f"Gemini request failed on model '{active_model}': {exc}"
            ) from exc


def _extract_grounding_sources(response: types.GenerateContentResponse) -> list[GroundingSource]:
    """Extract deduplicated web source titles and URLs from Gemini grounding metadata."""
    sources: list[GroundingSource] = []
    seen_urls: set[str] = set()
    candidates = getattr(response, "candidates", None) or []
    if not candidates:
        return sources

    grounding_meta = getattr(candidates[0], "grounding_metadata", None)
    chunks = getattr(grounding_meta, "grounding_chunks", None) or []
    for chunk in chunks:
        web = getattr(chunk, "web", None)
        if web is None:
            continue
        uri = getattr(web, "uri", None) or ""
        title = getattr(web, "title", None) or uri
        if uri and uri not in seen_urls:
            seen_urls.add(uri)
            sources.append(GroundingSource(title=title.strip(), url=uri.strip()))
    return sources


def build_grounding_prompt(symbol: str, nse_symbol: str) -> str:
    """Construct a fast Stage 1 Google Search grounding prompt (<= 5 short bullets, <150 words)."""
    return (
        f"Google Search NSE stock '{symbol}' ({nse_symbol}). Reply with at most 5 short bullet facts "
        f"(strictly under 120 words total):\n"
        "- Company name & sector\n"
        "- Latest quarter revenue & net profit YoY trend (with quarter)\n"
        "- Cited P/E & ROE\n"
        "- Up to 2 material news items from the last 90 days\n"
        "Only verified search facts; note briefly if unavailable."
    )


def build_synthesis_prompt(
    market_data: MarketDataResult,
    signal_report: SignalReport,
    grounded_summary: str,
) -> str:
    """Construct a concise Stage 2 synthesis prompt using ONLY verified market, signal, and grounded facts."""
    payload = {
        "market_data": market_data.to_summary_dict(),
        "signals": {
            "agree": round(signal_report.agreement_score, 4),
            "dom": signal_report.dominant_vote,
            "counts": signal_report.vote_counts,
            "items": [
                {"k": i.label, "v": i.formatted_value, "vote": i.vote}
                for i in signal_report.signals
            ],
        },
        "facts": grounded_summary,
    }
    return (
        "Honest NSE equity research assistant. Using ONLY DATA below:\n"
        "- Write `price_action`, `fundamentals`, `risks`, `outlook` in 2 concise plain sentences each (max 45 words per section).\n"
        "- `reasons`: 2-3 short bullets (max 18 words each).\n"
        "- Never invent figures/news, never give buy/sell advice, never predict prices.\n"
        "- Score `evidence_confidence` (0-1) on completeness, recency & consistency (<0.60 if sparse/stale/contradictory).\n"
        f"DATA:{json.dumps(payload, separators=(',', ':'), ensure_ascii=False)}"
    )


def build_technical_only_synthesis_prompt(
    market_data: MarketDataResult,
    signal_report: SignalReport,
) -> str:
    """Construct a concise technical-only synthesis prompt when Google Search grounding is unavailable."""
    payload = {
        "market_data": market_data.to_summary_dict(),
        "signals": {
            "agree": round(signal_report.agreement_score, 4),
            "dom": signal_report.dominant_vote,
            "counts": signal_report.vote_counts,
            "items": [
                {"k": i.label, "v": i.formatted_value, "vote": i.vote}
                for i in signal_report.signals
            ],
        },
    }
    return (
        "Honest NSE equity research assistant. Web search is unavailable; use ONLY DATA (NSE prices & signals):\n"
        "- Write `price_action`, `risks`, `outlook` in 2 concise plain sentences each (max 45 words per section).\n"
        "- `reasons`: 2-3 short bullets (max 18 words each).\n"
        "- Never invent fundamentals/news, never give buy/sell advice, never predict prices.\n"
        "- Do NOT treat unavailable search as a negative signal.\n"
        "- Score `evidence_confidence` (0-1) strictly on trading-day coverage and signal consistency "
        "(>=0.70 when trading_days>=200 and >=4/6 signals align; <0.60 if split or <200 days).\n"
        f"DATA:{json.dumps(payload, separators=(',', ':'), ensure_ascii=False)}"
    )


def create_gemini_client(api_key: str, settings: Settings) -> genai.Client:
    """Return a pooled `genai.Client` with explicit timeout and single-attempt transport."""
    cache_key = (hash(api_key), settings.gemini_timeout_ms)
    with _CLIENT_POOL_LOCK:
        existing = _CLIENT_POOL.get(cache_key)
        if existing is not None:
            return existing
        client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(
                timeout=settings.gemini_timeout_ms,
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )
        _CLIENT_POOL[cache_key] = client
        return client


def fetch_grounded_context(
    symbol: str,
    nse_symbol: str,
    settings: Settings | None = None,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> GroundingResult:
    """Run Stage 1 Google Search grounding independently so it can execute in parallel with yfinance."""
    cfg = settings or get_settings()
    api_key = get_gemini_api_key()
    if not api_key:
        raise GeminiCallError(
            "GEMINI_API_KEY is not set. Configure GEMINI_API_KEY in your .env or environment."
        )

    client = create_gemini_client(api_key=api_key, settings=cfg)
    grounding_prompt = build_grounding_prompt(symbol, nse_symbol)
    grounding_config = types.GenerateContentConfig(
        tools=[types.Tool(google_search=types.GoogleSearch())],
        thinking_config=_build_thinking_config(cfg.generation_model),
    )

    try:
        grounded_response, active_model = _call_gemini_with_retry(
            client=client,
            model_name=cfg.generation_model,
            prompt=grounding_prompt,
            config=grounding_config,
            settings=cfg,
            sleep_fn=sleep_fn,
        )
        grounded_text = (grounded_response.text or "").strip()
        if not grounded_text:
            raise GeminiCallError(
                f"Google Search grounding returned empty text for {nse_symbol}."
            )
        sources = _extract_grounding_sources(grounded_response)
        return GroundingResult(
            available=True,
            model_used=active_model,
            summary=grounded_text,
            sources=sources,
            note=None,
            error=None,
        )
    except GeminiCallError as exc:
        logger.warning(
            "Google Search grounding unavailable for %s after retries (%s); "
            "will fall back to price-and-technical-only synthesis.",
            nse_symbol,
            exc,
        )
        fallback_model = _RESOLVED_MODEL_CACHE.get(cfg.generation_model, cfg.generation_model)
        return GroundingResult(
            available=False,
            model_used=fallback_model,
            summary=None,
            sources=[],
            note=SEARCH_UNAVAILABLE_NOTE,
            error=str(exc),
        )


def synthesize_research_from_context(
    *,
    client: genai.Client,
    model_name: str,
    market_data: MarketDataResult,
    signal_report: SignalReport,
    grounded_summary: str,
    sources: list[GroundingSource],
    settings: Settings,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> GeminiResearchResult:
    """Run the full Stage 2 structured JSON synthesis call with grounded fundamentals & news."""
    synthesis_prompt = build_synthesis_prompt(market_data, signal_report, grounded_summary)
    synthesis_config = types.GenerateContentConfig(
        response_mime_type="application/json",
        response_schema=SynthesisSchema,
        thinking_config=_build_thinking_config(model_name),
    )

    synth_response, resolved_model = _call_gemini_with_retry(
        client=client,
        model_name=model_name,
        prompt=synthesis_prompt,
        config=synthesis_config,
        settings=settings,
        sleep_fn=sleep_fn,
    )

    raw_json = (synth_response.text or "").strip()
    if not raw_json:
        raise GeminiCallError("Gemini synthesis call returned an empty response.")

    try:
        parsed = SynthesisSchema.model_validate_json(raw_json)
    except Exception as exc:
        raise GeminiCallError(f"Gemini synthesis returned invalid structured JSON: {exc}") from exc

    return GeminiResearchResult(
        model_used=resolved_model,
        company_name=parsed.company_name.strip() or market_data.symbol,
        grounded_summary=grounded_summary,
        sources=sources,
        price_action=parsed.price_action.strip(),
        fundamentals=parsed.fundamentals.strip(),
        risks=parsed.risks.strip(),
        outlook=parsed.outlook.strip(),
        evidence_confidence=float(parsed.evidence_confidence),
        reasons=[r.strip() for r in parsed.reasons if r and r.strip()],
        search_available=True,
        search_note=None,
    )


def synthesize_technical_only_research(
    *,
    client: genai.Client,
    model_name: str,
    market_data: MarketDataResult,
    signal_report: SignalReport,
    settings: Settings,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> GeminiResearchResult:
    """Generate Price action, Risks, and Outlook from price data and technical signals only."""
    prompt = build_technical_only_synthesis_prompt(market_data, signal_report)
    config = types.GenerateContentConfig(
        response_mime_type="application/json",
        response_schema=TechnicalOnlySynthesisSchema,
        thinking_config=_build_thinking_config(model_name),
    )

    response, resolved_model = _call_gemini_with_retry(
        client=client,
        model_name=model_name,
        prompt=prompt,
        config=config,
        settings=settings,
        sleep_fn=sleep_fn,
    )

    raw_json = (response.text or "").strip()
    if not raw_json:
        raise GeminiCallError("Gemini technical-only synthesis call returned an empty response.")

    try:
        parsed = TechnicalOnlySynthesisSchema.model_validate_json(raw_json)
    except Exception as exc:
        raise GeminiCallError(
            f"Gemini technical-only synthesis returned invalid structured JSON: {exc}"
        ) from exc

    return GeminiResearchResult(
        model_used=resolved_model,
        company_name=market_data.symbol,
        grounded_summary=None,
        sources=[],
        price_action=parsed.price_action.strip(),
        fundamentals=FUNDAMENTALS_UNAVAILABLE_TEXT,
        risks=parsed.risks.strip(),
        outlook=parsed.outlook.strip(),
        evidence_confidence=float(parsed.evidence_confidence),
        reasons=[r.strip() for r in parsed.reasons if r and r.strip()],
        search_available=False,
        search_note=SEARCH_UNAVAILABLE_NOTE,
    )


def synthesize_from_grounding_result(
    *,
    market_data: MarketDataResult,
    signal_report: SignalReport,
    grounding: GroundingResult,
    settings: Settings | None = None,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> GeminiResearchResult:
    """Synthesize final structured research from a completed `GroundingResult` (or technical fallback)."""
    cfg = settings or get_settings()
    api_key = get_gemini_api_key()
    if not api_key:
        raise GeminiCallError(
            "GEMINI_API_KEY is not set. Configure GEMINI_API_KEY in your .env or environment."
        )

    client = create_gemini_client(api_key=api_key, settings=cfg)
    if grounding.available and grounding.summary:
        return synthesize_research_from_context(
            client=client,
            model_name=grounding.model_used,
            market_data=market_data,
            signal_report=signal_report,
            grounded_summary=grounding.summary,
            sources=grounding.sources,
            settings=cfg,
            sleep_fn=sleep_fn,
        )

    return synthesize_technical_only_research(
        client=client,
        model_name=grounding.model_used,
        market_data=market_data,
        signal_report=signal_report,
        settings=cfg,
        sleep_fn=sleep_fn,
    )


def generate_stock_research(
    market_data: MarketDataResult,
    signal_report: SignalReport,
    settings: Settings | None = None,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> GeminiResearchResult:
    """Convenience sequential wrapper running grounding then synthesis for a stock."""
    cfg = settings or get_settings()
    grounding = fetch_grounded_context(
        symbol=market_data.symbol,
        nse_symbol=market_data.nse_symbol,
        settings=cfg,
        sleep_fn=sleep_fn,
    )
    return synthesize_from_grounding_result(
        market_data=market_data,
        signal_report=signal_report,
        grounding=grounding,
        settings=cfg,
        sleep_fn=sleep_fn,
    )
