import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  MANDATORY_DISCLAIMER,
  evaluateReliability,
  extractSafeSources,
  formatTrendLabel,
  parseModelJsonPayload,
  validateStockQuery,
} from './src/utils/reliability.ts';
import type { StockResearchResponse } from './src/types/research.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const MODEL_NAME = 'gemini-4-hydrogen';

// Per-IP sliding window rate limit (30 requests per minute) to guard API quota
const rateWindowMs = 60_000;
const maxRequestsPerWindow = 30;
const ipHits = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (ipHits.get(ip) ?? []).filter((ts) => now - ts < rateWindowMs);
  if (recent.length >= maxRequestsPerWindow) {
    ipHits.set(ip, recent);
    return true;
  }
  recent.push(now);
  ipHits.set(ip, recent);
  return false;
}

function getGenAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('MISSING_API_KEY');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const SYSTEM_INSTRUCTION = `You are NOKE Markets, an honest, skeptical, evidence-first equity research assistant built for Indian retail investors researching stocks listed on the National Stock Exchange of India (NSE).

Your mandate:
1. Use Google Search to gather real, current, verifiable NSE market data for the requested company or symbol:
   - Latest NSE share price in Indian Rupees (₹), plus recent 1-month (1M) price trend/percentage change and 1-year (1Y) price trend/percentage change.
   - Core financial fundamentals (revenue & profit trajectory, margins, ROE/ROCE, debt/balance sheet health, and valuation multiples such as P/E or P/B).
   - Recent material news, quarterly results, exchange/SEBI disclosures, governance notes, or sector headwinds.
2. Never fabricate, guess, or mock prices, percentages, multiples, or events. If a specific figure cannot be verified via search, explicitly say so rather than inventing a number.
3. If the queried entity is NOT listed on NSE India (for example, a foreign-only ticker, private startup, cryptocurrency, or unrecognizable name), set "isListedOnNSE" to false, set "isSparseOrContradictory" to true, set "confidence" below 0.3, and explain clearly in "noSignalReason".
4. Write each of the four core sections — "priceAction", "fundamentals", "risks", and "outlook" — in EXACTLY 2 to 3 plain, clear, jargon-light sentences that an everyday Indian retail investor can understand. Cite concrete figures and timeframes where verified.
5. Rate how consistent and sufficient the gathered evidence is:
   - "confidence": a number between 0.0 and 1.0 reflecting data completeness, recency, source agreement, and directional clarity.
   - "isSparseOrContradictory": set to true if search results are thin, outdated, missing key 1M/1Y or fundamental data, or if fundamentals, price action, and news point in sharply conflicting directions without a clear dominant thesis.
   - If confidence < 0.6 OR isSparseOrContradictory is true, provide a clear plain-language "noSignalReason" explaining why no reliable bullish/bearish signal can be issued (e.g., conflicting earnings vs. valuation, thin coverage, regulatory uncertainty, or missing NSE data).
   - Otherwise, set "verdict" to "Bullish", "Bearish", or "Neutral", summarize why the evidence is consistent in "evidenceSummary", and list 3 to 5 specific, verifiable facts in "evidencePoints".`;

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    isListedOnNSE: {
      type: Type.BOOLEAN,
      description: 'True only if the company has an active equity listing on NSE India.',
    },
    symbol: {
      type: Type.STRING,
      description: 'Official NSE ticker symbol in uppercase (e.g., RELIANCE, TCS, HDFCBANK).',
    },
    companyName: {
      type: Type.STRING,
      description: 'Full official company name.',
    },
    sector: {
      type: Type.STRING,
      description: 'Industry or sector classification.',
    },
    latestPriceINR: {
      type: Type.STRING,
      description: 'Latest verified NSE share price in INR with ₹ symbol (e.g., "₹1,285.40"), or "Unverified" if unavailable.',
    },
    oneMonthTrend: {
      type: Type.STRING,
      description: 'Concise 1-month NSE price change label (e.g., "+4.2% (1M)" or "-3.1% (1M)").',
    },
    oneYearTrend: {
      type: Type.STRING,
      description: 'Concise 1-year NSE price change label (e.g., "+18.6% (1Y)" or "-6.4% (1Y)").',
    },
    priceAction: {
      type: Type.STRING,
      description: '2-3 plain sentences covering latest NSE price, 1-month trend, and 1-year trend.',
    },
    fundamentals: {
      type: Type.STRING,
      description: '2-3 plain sentences covering revenue/earnings trajectory, valuation multiples, and balance-sheet quality.',
    },
    risks: {
      type: Type.STRING,
      description: '2-3 plain sentences covering key business, valuation, regulatory, or macro risks.',
    },
    outlook: {
      type: Type.STRING,
      description: '2-3 plain sentences summarizing forward catalysts and what investors should monitor next.',
    },
    confidence: {
      type: Type.NUMBER,
      description: 'Evidence consistency and sufficiency score from 0.0 to 1.0.',
    },
    isSparseOrContradictory: {
      type: Type.BOOLEAN,
      description: 'True if gathered data is incomplete, stale, unverified, or mutually contradictory.',
    },
    verdict: {
      type: Type.STRING,
      description: 'One of "Bullish", "Bearish", or "Neutral" when reliable; empty or "Neutral" when unreliable.',
    },
    noSignalReason: {
      type: Type.STRING,
      description: 'Plain-language explanation of why evidence is insufficient or contradictory when confidence < 0.6 or isSparseOrContradictory is true.',
    },
    evidenceSummary: {
      type: Type.STRING,
      description: '1-2 plain sentences explaining why the gathered evidence is consistent and sufficient.',
    },
    evidencePoints: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3 to 5 specific grounded facts (price figures, filings, multiples, or news items) supporting the assessment.',
    },
  },
  required: [
    'isListedOnNSE',
    'symbol',
    'companyName',
    'sector',
    'latestPriceINR',
    'oneMonthTrend',
    'oneYearTrend',
    'priceAction',
    'fundamentals',
    'risks',
    'outlook',
    'confidence',
    'isSparseOrContradictory',
    'evidencePoints',
  ],
};

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.post('/api/research', async (req, res) => {
    const clientIp =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0].trim()
        : req.socket.remoteAddress) || 'unknown';

    if (isRateLimited(clientIp)) {
      res.status(429).json({
        error: 'Too many research requests in a short period. Please wait a moment and try again.',
      });
      return;
    }

    const validation = validateStockQuery(req.body?.query);
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const stockQuery = validation.normalized;
    const todayDate = new Date().toISOString().slice(0, 10);

    try {
      const ai = getGenAIClient();
      const userPrompt = `Research the Indian NSE stock matching "${stockQuery}" as of ${todayDate}.
Search Google for:
1. Current NSE share price (INR), 1-month return/trend, and 1-year return/trend for "${stockQuery}" on NSE India.
2. Latest quarterly financial results, key valuation multiples (P/E, P/B, ROE/ROCE), and debt/cash position.
3. Recent material corporate news, exchange filings, analyst commentary, and key risks.

Evaluate honestly whether the gathered evidence is consistent and sufficient (confidence 0 to 1). Return the structured JSON assessment.`;

      let rawModel: ReturnType<typeof parseModelJsonPayload> | null = null;
      let chunks: Array<{ web?: { uri?: string; title?: string } }> | undefined;
      let lastErr: unknown = null;

      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await ai.models.generateContent({
            model: MODEL_NAME,
            contents: userPrompt,
            config: {
              systemInstruction: SYSTEM_INSTRUCTION,
              thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
              tools: [{ googleSearch: {} }],
              responseMimeType: 'application/json',
              responseSchema: RESPONSE_SCHEMA,
            },
          });

          const rawText = response.text;
          if (!rawText) {
            throw new Error('EMPTY_MODEL_RESPONSE');
          }

          rawModel = parseModelJsonPayload(rawText);
          chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks as
            | Array<{ web?: { uri?: string; title?: string } }>
            | undefined;
          break;
        } catch (attemptErr: unknown) {
          lastErr = attemptErr;
          const msg = attemptErr instanceof Error ? attemptErr.message : String(attemptErr);
          if (/API_KEY_INVALID|PERMISSION_DENIED|403|RESOURCE_EXHAUSTED|429/i.test(msg)) {
            throw attemptErr;
          }
          if (attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 1200));
          }
        }
      }

      if (!rawModel) {
        throw lastErr ?? new Error('EMPTY_MODEL_RESPONSE');
      }

      const sources = extractSafeSources(chunks);

      // If no grounded web sources came back at all, treat evidence as sparse so we stay strictly honest
      if (sources.length === 0) {
        rawModel.isSparseOrContradictory = true;
        if (!rawModel.noSignalReason) {
          rawModel.noSignalReason =
            'Live web search returned no verifiable source links for this query, so NOKE Markets withholds any directional verdict.';
        }
      }

      const reliability = evaluateReliability(rawModel);

      const payload: StockResearchResponse = {
        query: stockQuery,
        isListedOnNSE: rawModel.isListedOnNSE,
        symbol: rawModel.symbol,
        companyName: rawModel.companyName,
        sector: rawModel.sector || 'NSE Equity',
        latestPriceINR: rawModel.latestPriceINR || 'Unverified',
        oneMonthTrend: formatTrendLabel(rawModel.oneMonthTrend),
        oneYearTrend: formatTrendLabel(rawModel.oneYearTrend),
        priceAction: rawModel.priceAction,
        fundamentals: rawModel.fundamentals,
        risks: rawModel.risks,
        outlook: rawModel.outlook,
        reliability,
        sources,
        asOfIso: new Date().toISOString(),
        disclaimer: MANDATORY_DISCLAIMER,
      };

      res.json(payload);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);

      if (message === 'MISSING_API_KEY' || /API_KEY_INVALID|PERMISSION_DENIED|403/i.test(message)) {
        res.status(503).json({
          error:
            'Gemini API key is missing or unauthorized. Please check your GEMINI_API_KEY in the Settings > Secrets panel.',
        });
        return;
      }

      if (/RESOURCE_EXHAUSTED|429/i.test(message)) {
        res.status(429).json({
          error:
            'API rate limit reached. Please wait a moment and retry, or check your quota in Settings > Secrets.',
        });
        return;
      }

      console.error('Research endpoint error:', message);
      res.status(502).json({
        error: 'Unable to complete live grounded research right now. Please try again shortly.',
      });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NOKE Markets server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
