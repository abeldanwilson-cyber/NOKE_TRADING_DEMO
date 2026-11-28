# app/main.py — FastAPI async routes, parallel execution, SSE progress streaming, caching, and rate limiting.
"""FastAPI application entrypoint and HTTP routes for NOKE Markets.

Exposes:
- `GET /`: Single-page HTML/CSS/JS frontend.
- `GET /api/health`: Health and configuration status check (never exposes keys).
- `GET /api/analyze?symbol=TCS`: Async parallel NSE market data + Google Search
  grounding, technical signals, structured Gemini synthesis, and reliability verdict.
- `GET /api/analyze/stream?symbol=TCS`: Server-Sent Events (SSE) endpoint emitting
  live progress steps ("Fetching prices", "Computing signals", "Searching news",
  "Writing analysis") followed by the final analysis JSON payload.

Includes:
- Thread-safe 10-minute in-memory TTL cache per normalised NSE symbol.
- Thread-safe sliding-window rate limiter (10 requests/minute per client IP).
"""

from __future__ import annotations

import asyncio
import copy
import json
import logging
import math
import threading
import time
from collections import deque
from pathlib import Path
from typing import AsyncGenerator, Awaitable, Callable

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from app.config import (
    DISCLAIMER_TEXT,
    HONESTY_NOTE,
    PROJECT_ROOT,
    Settings,
    get_gemini_api_key,
    get_settings,
)
from app.gemini_client import (
    GeminiCallError,
    GroundingResult,
    fetch_grounded_context,
    synthesize_from_grounding_result,
)
from app.market_data import (
    InvalidSymbolError,
    MarketDataError,
    MarketDataResult,
    fetch_market_data,
    normalize_nse_symbol,
)
from app.reliability import evaluate_reliability
from app.signals import SignalReport, compute_signals

settings = get_settings()

logging.basicConfig(
    level=getattr(logging, settings.log_level, logging.INFO),
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger("noke_markets.api")

STATIC_DIR: Path = PROJECT_ROOT / "static"

ProgressCallback = Callable[[str, str, str], Awaitable[None]]


class SymbolTTLCache:
    """Thread-safe in-memory TTL cache storing successful analysis payloads per NSE symbol."""

    def __init__(
        self,
        ttl_seconds: int = 600,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        """Initialize the cache with a TTL in seconds and a monotonic clock."""
        self._ttl_seconds = ttl_seconds
        self._clock = clock
        self._store: dict[str, tuple[float, dict[str, object]]] = {}
        self._lock = threading.Lock()

    def get(self, key: str) -> tuple[dict[str, object] | None, int]:
        """Return `(cached_payload_copy, remaining_ttl_seconds)` or `(None, 0)` on miss/expiry."""
        now = self._clock()
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                return None, 0
            expires_at, payload = entry
            remaining = expires_at - now
            if remaining <= 0:
                del self._store[key]
                return None, 0
            return copy.deepcopy(payload), max(1, int(math.ceil(remaining)))

    def set(self, key: str, payload: dict[str, object]) -> None:
        """Store a deep copy of `payload` under `key` for `ttl_seconds`."""
        expires_at = self._clock() + self._ttl_seconds
        with self._lock:
            self._store[key] = (expires_at, copy.deepcopy(payload))

    def clear(self) -> None:
        """Remove all entries from the cache."""
        with self._lock:
            self._store.clear()


class SlidingWindowRateLimiter:
    """Thread-safe sliding-window per-IP rate limiter."""

    def __init__(
        self,
        max_requests: int = 10,
        window_seconds: int = 60,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        """Initialize the limiter with `max_requests` allowed within `window_seconds`."""
        self._max_requests = max_requests
        self._window_seconds = window_seconds
        self._clock = clock
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def check_and_record(self, client_ip: str) -> tuple[bool, int, int]:
        """Record a request for `client_ip` if allowed.

        Returns:
            `(allowed, remaining_requests, retry_after_seconds)`
        """
        now = self._clock()
        cutoff = now - self._window_seconds
        with self._lock:
            bucket = self._hits.setdefault(client_ip, deque())
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= self._max_requests:
                oldest = bucket[0]
                retry_after = max(1, int(math.ceil(self._window_seconds - (now - oldest))))
                return False, 0, retry_after

            bucket.append(now)
            remaining = max(0, self._max_requests - len(bucket))
            return True, remaining, 0

    def reset(self) -> None:
        """Clear all tracked client IP request timestamps."""
        with self._lock:
            self._hits.clear()


analysis_cache = SymbolTTLCache(ttl_seconds=settings.cache_ttl_seconds)
rate_limiter = SlidingWindowRateLimiter(
    max_requests=settings.rate_limit_requests,
    window_seconds=settings.rate_limit_window_seconds,
)

app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description="Honest AI research assistant for Indian (NSE) retail investors.",
)

app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


def _extract_client_ip(request: Request) -> str:
    """Resolve the originating client IP, honoring Cloud Run's `X-Forwarded-For` header."""
    forwarded_for = request.headers.get("x-forwarded-for", "")
    if forwarded_for:
        first_ip = forwarded_for.split(",")[0].strip()
        if first_ip:
            return first_ip
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _enforce_rate_limit(request: Request, cfg: Settings) -> dict[str, str]:
    """Check per-IP rate limit and return response rate-limit headers or raise HTTP 429."""
    client_ip = _extract_client_ip(request)
    allowed, remaining, retry_after = rate_limiter.check_and_record(client_ip)
    headers = {
        "X-RateLimit-Limit": str(cfg.rate_limit_requests),
        "X-RateLimit-Remaining": str(remaining),
    }
    if not allowed:
        headers["Retry-After"] = str(retry_after)
        headers["X-RateLimit-Remaining"] = "0"
        raise HTTPException(
            status_code=429,
            detail=(
                f"Rate limit exceeded: maximum {cfg.rate_limit_requests} requests per minute per IP. "
                f"Please wait {retry_after}s and try again."
            ),
            headers=headers,
        )
    return headers


def _friendly_gemini_error(exc: GeminiCallError) -> str:
    """Format a clear, plain-language error explanation without leaking sensitive details."""
    raw = str(exc)
    upper = raw.upper()
    if "GEMINI_API_KEY IS NOT SET" in upper:
        return "GEMINI_API_KEY is not configured on the server."
    if "429" in upper or "RESOURCE_EXHAUSTED" in upper:
        return (
            "Gemini API quota or rate limit exceeded (HTTP 429 RESOURCE_EXHAUSTED) after retries. "
            "Check your Gemini API plan/quota."
        )
    if "503" in upper or "UNAVAILABLE" in upper:
        return "Gemini API is temporarily overloaded (HTTP 503 UNAVAILABLE) after retries. Please try again shortly."
    return f"AI research synthesis failed: {raw}"


async def _noop_progress(step: str, label: str, status: str) -> None:
    """No-op async progress hook used by non-streaming JSON callers."""
    return None


async def _run_analysis_pipeline(
    *,
    base_symbol: str,
    nse_symbol: str,
    cfg: Settings,
    emit_progress: ProgressCallback = _noop_progress,
) -> tuple[dict[str, object], bool, int]:
    """Execute the parallel NSE price/signal + Google Search grounding pipeline and synthesis.

    Returns:
        `(payload, cache_hit, cache_ttl_remaining)`
    """
    t_start = time.perf_counter()

    # Check 10-minute per-symbol TTL cache before running external calls.
    cached_payload, ttl_left = analysis_cache.get(nse_symbol)
    if cached_payload is not None:
        await emit_progress("fetching_prices", "Fetching prices", "done")
        await emit_progress("computing_signals", "Computing signals", "done")
        await emit_progress("searching_news", "Searching news", "done")
        await emit_progress("writing_analysis", "Writing analysis", "done")
        cached_payload["cached"] = True
        cached_payload["latency_seconds"] = round(time.perf_counter() - t_start, 3)
        return cached_payload, True, ttl_left

    async def _price_and_signals_branch() -> tuple[MarketDataResult, SignalReport]:
        """Fetch 1Y NSE price history and compute technical signals."""
        await emit_progress("fetching_prices", "Fetching prices", "active")
        md = await asyncio.to_thread(fetch_market_data, base_symbol, cfg)
        await emit_progress("fetching_prices", "Fetching prices", "done")
        await emit_progress("computing_signals", "Computing signals", "active")
        sig = await asyncio.to_thread(compute_signals, md.history, cfg)
        await emit_progress("computing_signals", "Computing signals", "done")
        return md, sig

    async def _grounding_branch() -> GroundingResult:
        """Fetch concise Google Search grounded fundamentals and recent news."""
        await emit_progress("searching_news", "Searching news", "active")
        gr = await asyncio.to_thread(fetch_grounded_context, base_symbol, nse_symbol, cfg)
        await emit_progress(
            "searching_news",
            "Searching news",
            "done" if gr.available else "skipped",
        )
        return gr

    # Launch price/signals fetch and Google Search grounding concurrently via asyncio.
    price_task = asyncio.create_task(_price_and_signals_branch())
    grounding_task = asyncio.create_task(_grounding_branch())

    # Await price/signals first so invalid NSE tickers short-circuit without waiting for search.
    try:
        market_data, signal_report = await price_task
    except MarketDataError as exc:
        grounding_task.cancel()
        await emit_progress("fetching_prices", "Fetching prices", "error")
        err_msg = str(exc)
        verdict = evaluate_reliability(
            price_data_ok=False,
            price_error=err_msg,
            gemini_ok=False,
            gemini_error="Skipped AI synthesis because valid NSE price history could not be fetched.",
            settings=cfg,
        )
        return (
            {
                "ok": False,
                "cached": False,
                "latency_seconds": round(time.perf_counter() - t_start, 3),
                "symbol": base_symbol,
                "nse_symbol": nse_symbol,
                "company_name": None,
                "search_available": False,
                "search_note": None,
                "error": err_msg,
                "market_data": None,
                "price_series": [],
                "signals": None,
                "sections": None,
                "research": None,
                "reliability": verdict.to_dict(),
                "disclaimer": DISCLAIMER_TEXT,
                "honesty_note": HONESTY_NOTE,
            },
            False,
            0,
        )

    # Await the parallel Google Search grounding call (already running in background).
    try:
        grounding_result = await grounding_task
    except GeminiCallError as exc:
        friendly_err = _friendly_gemini_error(exc)
        logger.error("Gemini grounding setup failed for %s: %s", nse_symbol, friendly_err)
        await emit_progress("searching_news", "Searching news", "error")
        verdict = evaluate_reliability(
            price_data_ok=True,
            trading_days=market_data.trading_days,
            signal_report=signal_report,
            gemini_ok=False,
            gemini_error=friendly_err,
            settings=cfg,
        )
        return (
            {
                "ok": False,
                "cached": False,
                "latency_seconds": round(time.perf_counter() - t_start, 3),
                "symbol": base_symbol,
                "nse_symbol": nse_symbol,
                "company_name": None,
                "search_available": False,
                "search_note": None,
                "error": friendly_err,
                "market_data": market_data.to_summary_dict(),
                "price_series": market_data.to_price_series(),
                "signals": signal_report.to_dict(),
                "sections": None,
                "research": None,
                "reliability": verdict.to_dict(),
                "disclaimer": DISCLAIMER_TEXT,
                "honesty_note": HONESTY_NOTE,
            },
            False,
            0,
        )

    # Stage 2: Single structured JSON synthesis call (grounded or technical-only fallback).
    await emit_progress("writing_analysis", "Writing analysis", "active")
    try:
        research = await asyncio.to_thread(
            synthesize_from_grounding_result,
            market_data=market_data,
            signal_report=signal_report,
            grounding=grounding_result,
            settings=cfg,
        )
        await emit_progress("writing_analysis", "Writing analysis", "done")
    except GeminiCallError as exc:
        friendly_err = _friendly_gemini_error(exc)
        logger.error("Gemini synthesis failed for %s: %s", nse_symbol, friendly_err)
        await emit_progress("writing_analysis", "Writing analysis", "error")
        verdict = evaluate_reliability(
            price_data_ok=True,
            trading_days=market_data.trading_days,
            signal_report=signal_report,
            gemini_ok=False,
            gemini_error=friendly_err,
            settings=cfg,
        )
        return (
            {
                "ok": False,
                "cached": False,
                "latency_seconds": round(time.perf_counter() - t_start, 3),
                "symbol": base_symbol,
                "nse_symbol": nse_symbol,
                "company_name": None,
                "search_available": grounding_result.available,
                "search_note": grounding_result.note,
                "error": friendly_err,
                "market_data": market_data.to_summary_dict(),
                "price_series": market_data.to_price_series(),
                "signals": signal_report.to_dict(),
                "sections": None,
                "research": None,
                "reliability": verdict.to_dict(),
                "disclaimer": DISCLAIMER_TEXT,
                "honesty_note": HONESTY_NOTE,
            },
            False,
            0,
        )

    verdict = evaluate_reliability(
        price_data_ok=True,
        trading_days=market_data.trading_days,
        signal_report=signal_report,
        gemini_ok=True,
        evidence_confidence=research.evidence_confidence,
        gemini_reasons=research.reasons,
        settings=cfg,
    )

    result_payload: dict[str, object] = {
        "ok": True,
        "cached": False,
        "latency_seconds": round(time.perf_counter() - t_start, 3),
        "symbol": base_symbol,
        "nse_symbol": nse_symbol,
        "company_name": research.company_name,
        "search_available": research.search_available,
        "search_note": research.search_note,
        "error": None,
        "market_data": market_data.to_summary_dict(),
        "price_series": market_data.to_price_series(),
        "signals": signal_report.to_dict(),
        "sections": research.to_sections_dict(),
        "research": research.to_dict(),
        "reliability": verdict.to_dict(),
        "disclaimer": DISCLAIMER_TEXT,
        "honesty_note": HONESTY_NOTE,
    }
    analysis_cache.set(nse_symbol, result_payload)
    return result_payload, False, cfg.cache_ttl_seconds


@app.get("/", include_in_schema=False)
def serve_index() -> FileResponse:
    """Serve the single-page frontend HTML shell."""
    index_file = STATIC_DIR / "index.html"
    if not index_file.exists():
        raise HTTPException(status_code=404, detail="Frontend index.html not found.")
    return FileResponse(index_file)


@app.get("/api/health")
def health_check() -> dict[str, object]:
    """Return service health metadata without exposing API keys."""
    cfg = get_settings()
    return {
        "status": "ok",
        "app": cfg.app_name,
        "version": cfg.app_version,
        "configured_model": cfg.generation_model,
        "thinking_level": cfg.thinking_level,
        "gemini_key_present": bool(get_gemini_api_key()),
        "cache_ttl_seconds": cfg.cache_ttl_seconds,
        "rate_limit_per_minute": cfg.rate_limit_requests,
        "max_gemini_retries": cfg.max_retries,
        "disclaimer": DISCLAIMER_TEXT,
        "honesty_note": HONESTY_NOTE,
    }


@app.get("/api/analyze")
async def analyze_stock(
    request: Request,
    response: Response,
    symbol: str = Query(..., description="NSE stock symbol, e.g. TCS, INFY, RELIANCE"),
) -> dict[str, object]:
    """Analyze an NSE stock using parallel async fetching, caching, and rate limiting."""
    cfg = get_settings()
    rl_headers = _enforce_rate_limit(request, cfg)
    for k, v in rl_headers.items():
        response.headers[k] = v

    try:
        base_symbol, nse_symbol = normalize_nse_symbol(symbol, cfg.nse_suffix)
    except InvalidSymbolError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    payload, cache_hit, ttl_left = await _run_analysis_pipeline(
        base_symbol=base_symbol,
        nse_symbol=nse_symbol,
        cfg=cfg,
    )
    response.headers["X-Cache"] = "HIT" if cache_hit else "MISS"
    if cache_hit:
        response.headers["X-Cache-TTL"] = str(ttl_left)
    return payload


@app.get("/api/analyze/stream")
async def analyze_stock_stream(
    request: Request,
    symbol: str = Query(..., description="NSE stock symbol, e.g. TCS, INFY, RELIANCE"),
) -> StreamingResponse:
    """Stream live progress step events via Server-Sent Events followed by the final analysis result."""
    cfg = get_settings()
    rl_headers = _enforce_rate_limit(request, cfg)

    try:
        base_symbol, nse_symbol = normalize_nse_symbol(symbol, cfg.nse_suffix)
    except InvalidSymbolError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    queue: asyncio.Queue[tuple[str, dict[str, object]] | None] = asyncio.Queue()

    async def _push_step(step: str, label: str, status: str) -> None:
        """Enqueue a live SSE progress event."""
        await queue.put(("progress", {"step": step, "label": label, "status": status}))

    async def _worker() -> None:
        """Run the async analysis pipeline and push the final result event."""
        try:
            payload, _, _ = await _run_analysis_pipeline(
                base_symbol=base_symbol,
                nse_symbol=nse_symbol,
                cfg=cfg,
                emit_progress=_push_step,
            )
            await queue.put(("result", payload))
        except Exception as exc:
            logger.exception("Unhandled error in SSE stream for %s: %s", nse_symbol, exc)
            await queue.put(("error", {"detail": f"Analysis failed: {exc}"}))
        finally:
            await queue.put(None)

    async def _event_generator() -> AsyncGenerator[str, None]:
        """Yield SSE-formatted `event:` / `data:` frames until the pipeline completes."""
        worker_task = asyncio.create_task(_worker())
        try:
            while True:
                item = await queue.get()
                if item is None:
                    break
                event_name, event_data = item
                yield f"event: {event_name}\ndata: {json.dumps(event_data, ensure_ascii=False)}\n\n"
        finally:
            if not worker_task.done():
                worker_task.cancel()

    stream_headers = {
        **rl_headers,
        "Cache-Control": "no-cache",
        "X-Accel-Buffering": "no",
    }
    return StreamingResponse(
        _event_generator(),
        media_type="text/event-stream",
        headers=stream_headers,
    )
