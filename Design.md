# NOKE Markets — Design Document

## 1. Purpose & Honest Research Philosophy
**NOKE Markets** is a single-page web application and REST API built for Indian retail equity investors researching stocks listed on the **National Stock Exchange of India (NSE)**.

Unlike speculative stock-tip tools, NOKE Markets enforces strict **evidence-consistency checks**:
- **Real data only:** Historical prices come exclusively from NSE tickers (`SYMBOL.NS`) via `yfinance`; company fundamentals and recent news come from Gemini with **Google Search grounding**. Never mocked or hardcoded.
- **Abstention over guessing:** Whenever price history is too short (`< 200` trading days), technical indicators disagree, AI evidence confidence is weak (`< 0.60`), or any upstream call fails, the verdict is explicitly **"No reliable signal"**.
- **Transparent framing:**
  - Always displayed: *"Research support, not financial advice."*
  - Verdict note: *"This is an evidence-consistency check, not a price prediction."*

---

## 2. System Architecture & File Map (One File per Feature)

```text
noke-markets/
├── app/
│   ├── config.py          # Model names, indicator windows/thresholds, reliability gates, retry config
│   ├── main.py            # FastAPI routes (/, /api/health, /api/analyze) & static asset mounting
│   ├── market_data.py     # NSE ticker validation/normalisation (SYMBOL.NS) & 1Y daily yfinance fetch
│   ├── signals.py         # 6 technical indicators, directional votes, and agreement score
│   ├── gemini_client.py   # Google Search grounding + structured JSON synthesis, backoff, call logging
│   └── reliability.py     # 5-gate evidence-consistency verdict engine
├── static/
│   ├── index.html         # Single-page responsive HTML shell (no build step)
│   ├── style.css          # Dark, minimal, mobile-friendly stylesheet
│   └── app.js             # Vanilla JS search controller, state transitions, and result renderer
├── Dockerfile             # Python 3.11-slim container listening on $PORT (default 8080) for Cloud Run
├── warm.py                # Pre-demo cache warmer running real analyses for TCS, INFY, and RELIANCE
├── requirements.txt       # Python runtime dependencies
├── .env.example           # Environment variable template (GEMINI_API_KEY, PORT)
├── .gitignore             # Excludes .env, .venv/, bytecode, and logs
├── Design.md              # Architecture and feature specification (this file)
└── README.md              # Local setup, testing, and Cloud Run deployment guide
```

---

## 3. Feature Specifications

### 3.1 Configuration, Caching, Rate Limiting & Secret Safety (`app/config.py`, `app/main.py`)
- Reads `GEMINI_API_KEY` from the environment (`.env` locally via `python-dotenv`).
- **Default generation model:** `"gemini-4-hydrogen"` (`DEFAULT_GENERATION_MODEL`).
- **Fallback fast-model preferences:** `("gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "flash")`, used if the primary model name returns HTTP 404 / unsupported on a given API key.
- **Per-Symbol Cache (`SymbolTTLCache`):** Thread-safe 10-minute (`600s`) in-memory TTL cache keyed by normalised NSE ticker (`TCS.NS`) for completed analyses (`ok=True`), exposing `X-Cache: HIT|MISS` and `X-Cache-TTL` headers plus `"cached": true|false`.
- **Per-IP Rate Limiting (`SlidingWindowRateLimiter`):** Thread-safe sliding 60-second window enforcing a maximum of **10 requests per minute per client IP** on `/api/analyze` (reading Cloud Run's `X-Forwarded-For` header with fallback to direct client host), returning HTTP `429` with `Retry-After`, `X-RateLimit-Limit`, and `X-RateLimit-Remaining`.
- **Gemini Retry Ceiling:** Strict maximum of **3 retries** (`max_retries = 3`, with SDK transport retries disabled via `HttpRetryOptions(attempts=1)`) on retryable Gemini/network errors (`429`, `500`, `502`, `503`, `504`, timeouts).
- Centralizes all indicator windows, directional vote cutoffs, reliability thresholds, and exponential backoff parameters.

### 3.2 NSE Market Data (`app/market_data.py`)
- `normalize_nse_symbol(raw_symbol)`:
  - Strips whitespace, uppercases, strips optional `NSE:` prefix, and normalises to `(SYMBOL, SYMBOL.NS)`.
  - Supports valid NSE symbols containing letters, digits, `&` (e.g. `M&M`), and `-` (e.g. `BAJAJ-AUTO`).
  - Rejects blank strings, non-NSE exchange suffixes (e.g. `.BO`), and malformed inputs with `InvalidSymbolError` (HTTP `400`).
- `fetch_market_data(raw_symbol)`:
  - Fetches `period="1y", interval="1d", auto_adjust=True` from `yfinance`.
  - Cleans numeric `Close` rows (`Close > 0`), computes `trading_days`, `latest_close`, `previous_close`, `day_change_pct`, `high_1y`, `low_1y`, `start_date`, and `end_date` in `INR`, and serializes a compact `price_series` (`[{"date": "YYYY-MM-DD", "close": float}, ...]`, `[]` on fetch failure) for the inline 1-year SVG price chart.
  - Raises `MarketDataError` if Yahoo Finance fails or returns empty history.

### 3.3 Technical Signal Engine (`app/signals.py`)
Computes six indicators over daily NSE closing prices and maps each to `"bullish"`, `"bearish"`, or `"neutral"`:

| Key | Indicator | Bullish Rule | Bearish Rule | Neutral Rule |
|---|---|---|---|---|
| `return_1m` | 1-Month Return (21D) | `> +2.0%` | `< -2.0%` | `-2.0%` to `+2.0%` |
| `return_3m` | 3-Month Return (63D) | `> +5.0%` | `< -5.0%` | `-5.0%` to `+5.0%` |
| `price_vs_ma50` | Price vs 50-Day MA | `> +1.0%` above MA50 | `< -1.0%` below MA50 | Within `±1.0%` of MA50 |
| `price_vs_ma200` | Price vs 200-Day MA | `> +1.0%` above MA200 | `< -1.0%` below MA200 | Within `±1.0%` (or `<200` days) |
| `rsi_14` | Wilder RSI (14) | `55 < RSI <= 70` or `< 30` (oversold) | `> 70` (overbought) or `30 <= RSI < 45` | `45 <= RSI <= 55` |
| `volatility` | 20D Annualized Volatility | `< 20%` annualized | `> 32%` annualized | `20%` to `32%` annualized |

- **Agreement Score:** `max(vote_counts.values()) / 6`. If two directions tie for the highest count, `dominant_vote` is marked `"mixed"` (`has_tie = True`).

### 3.4 Parallel Two-Stage Gemini Pipeline & Latency Optimizations (`app/gemini_client.py`, `app/main.py`)
1. **Parallel Execution (`asyncio`) & Live Progress Streaming (`/api/analyze/stream`):**
   - `fetch_market_data` + `compute_signals` and Stage 1 `fetch_grounded_context` (Google Search grounding) launch concurrently via `asyncio.create_task` + `asyncio.to_thread`.
   - Invalid NSE tickers short-circuit as soon as `yfinance` fails, cancelling the background search task without waiting for Gemini.
   - `GET /api/analyze/stream` emits live SSE progress events (`"Fetching prices"`, `"Computing signals"`, `"Searching news"`, `"Writing analysis"`) consumed by the UI before delivering the final analysis payload.
2. **Stage 1 — Fast Google Search Grounded Briefing (1 Gemini call):**
   - Limited strictly to **at most 5 short bullet facts (under 150 words)** using model-appropriate `thinking_level` (`"minimal"` for `gemini-3.5-flash-lite`, `"low"` for Gemini 4 models like `gemini-4-hydrogen` / `gemini-4-neon`, with zero `thinking_budget` and zero custom sampling parameters).
3. **Stage 2 — Grounded Structured JSON Synthesis (1 Gemini call):**
   - Reuses a pooled `genai.Client` connection with the model's resolved `thinking_level` (no `thinking_budget`, no custom `temperature`/`top_p`/`top_k`/penalties) and concise 2-sentence plain-language sections, producing `price_action`, `fundamentals`, `risks`, `outlook`, `evidence_confidence`, and `reasons` in 2 total Gemini calls per uncached analysis (0 calls on cache hit).
4. **Graceful Technical-Only Fallback (when Google Search grounding fails after retries):**
   - Instead of treating a failed search as a negative signal, NOKE runs a price-and-technical-only synthesis (`TechnicalOnlySynthesisSchema`) generating `price_action`, `risks`, and `outlook` strictly from NSE price history and the 6 technical signals.
   - Sets `fundamentals` explicitly to `"Unavailable right now"`, sets `search_available = false`, and returns an informational `search_note` stating search data was unavailable.
   - Evaluates `evidence_confidence` purely on price/technical coverage and signal consistency so the reliability gate continues working cleanly on the signals without penalizing missing search.
5. **Pre-Demo Cache Warming (`warm.py`):**
   - Runs real analyses for `TCS`, `INFY`, and `RELIANCE` concurrently against a running server to populate the 10-minute cache ahead of demos.
6. **Resilience, Model Discovery & Audit Logging:**
   - **Retries:** Exponential backoff with jitter (`1.5s`, `3.0s`, `6.0s`, max 3 retries) on retryable Gemini/network errors (`429`, `500`, `502`, `503`, `504`, timeouts).
   - **Model Discovery:** If the configured model raises `404 NOT_FOUND`, queries `client.models.list()` and selects the closest available fast model from `config.py`.
   - **Audit Logging:** Logs `model`, `config`, `prompt`, and `output` for every Gemini call via `noke_markets.gemini`, protected by `_KeyRedactingFilter` so `GEMINI_API_KEY` is never logged.

### 3.5 Reliability Verdict Engine (`app/reliability.py`)
Evaluates five boolean gates:
1. `price_data_ok`: Real NSE price history fetched without error.
2. `min_trading_days_ok`: `trading_days >= 200`.
3. `signal_agreement_ok`: No vote tie and `agreement_score >= 0.60` (at least 4 of 6 signals agree).
4. `gemini_ok`: Both Gemini calls succeeded.
5. `evidence_confidence_ok`: `evidence_confidence >= 0.60`.

- If **any** gate is `False`: returns `verdict = "No reliable signal"` (`badge_color = "amber"`) along with human-readable `blocking_reasons`.
- If **all** gates are `True`: returns `"Bullish"` (`green`), `"Bearish"` (`red`), or `"Neutral"` (`green`) with blended consistency score (`0.5 * signal_agreement + 0.5 * evidence_confidence`) and `supporting_evidence`.

### 3.6 Frontend Single-Page UI (`static/`)
- Dark, minimal, mobile-responsive interface served directly by FastAPI with zero build tooling.
- Persistent top disclaimer bar and footer (`"Research support, not financial advice."`).
- Search input with `NSE` badge, quick-pick chips (`TCS`, `INFY`, `RELIANCE`, `VAIBHAVGBL`), animated loading card, error alert banner, reliability verdict card with gate checklist chips, 2x2 plain-language research grid, grounded citation links, and 6-row technical signal table.
- Honest partial-data degradation: if NSE price & signal computation succeed while Gemini fails (e.g. API quota limit), real price metrics, technical signal votes, and the `"No reliable signal"` verdict still render while hiding unverified AI narrative sections.

### 3.7 Cloud Run Container (`Dockerfile`)
- Built on `python:3.11-slim`, runs as unprivileged `appuser`, excludes `.env` and `.venv`, and binds Uvicorn to `0.0.0.0:${PORT:-8080}`.
