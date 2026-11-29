# NOKE Markets

Live demo: https://noke-markets-175171764633.asia-south1.run.app  
Demo video: https://youtu.be/QUTZpgIXJ7A?si=x4pzLDRJdcdxUw_u

An honest AI research assistant for Indian (**NSE**) retail investors.

> **Research support, not financial advice.**
> Verdicts represent an evidence-consistency check across real 1-year NSE price history, six technical indicators, and Google Search grounded fundamentals/news — never a price prediction.

---

## Features
- **NSE Price & Signal Engine:** Normalises symbols (`TCS` -> `TCS.NS`), fetches 1 year of daily NSE prices via `yfinance`, and computes 1M return, 3M return, Price vs 50-DMA, Price vs 200-DMA, RSI(14), and 20D annualized volatility with directional agreement scoring.
- **Grounded Gemini Synthesis:** Uses `google-genai` (`gemini-4-hydrogen` default, with automatic fast-model discovery if unavailable and exponential backoff retries on HTTP 429/503) to gather Google Search grounded fundamentals & news and synthesize **Price Action**, **Fundamentals**, **Risks**, and **Outlook** in plain language.
- **Strict Reliability Verdict:** Returns **"No reliable signal"** whenever `< 200` trading days exist, signal agreement is `< 60%`, AI `evidence_confidence < 0.60`, or any data/API call fails.
- **Single-Page Dark UI:** Minimal, mobile-friendly vanilla HTML/CSS/JS frontend served directly by FastAPI on port `8080`.

---

## Built vs next
- **Built:** NSE price and signal engine, Gemini grounded synthesis, reliability gate, 10-minute cache, rate limiting, retries, Cloud Run deployment.
- **Next:** voice input, daily screener with alerts, signal tracking against the NIFTY 50.

---

## Local Setup

1. Create `.env` from `.env.example`:
   ```powershell
   Copy-Item .env.example .env
   # Edit .env and set GEMINI_API_KEY=<your_key>
   ```
2. Create a virtual environment and install dependencies:
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   ```
3. Start the server on port `8080`:
   ```powershell
   uvicorn app.main:app --host 0.0.0.0 --port 8080
   ```
4. Open `http://localhost:8080` in your browser, or warm the 10-minute cache before a demo:
   ```powershell
   python warm.py --verify-cache
   ```

---

## Deploying to Google Cloud Run (`asia-south1`)

Replace `YOUR_GEMINI_API_KEY` or pass from your shell environment variable without hardcoding it:

```bash
gcloud run deploy noke-markets \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --port 8080 \
  --set-env-vars "GEMINI_API_KEY=YOUR_GEMINI_API_KEY"
```

PowerShell equivalent (using an already-exported `$env:GEMINI_API_KEY`):

```powershell
gcloud run deploy noke-markets `
  --source . `
  --region asia-south1 `
  --allow-unauthenticated `
  --port 8080 `
  --set-env-vars "GEMINI_API_KEY=$env:GEMINI_API_KEY"
```
