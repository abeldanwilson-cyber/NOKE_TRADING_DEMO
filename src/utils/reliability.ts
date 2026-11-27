import type {
  GroundingSource,
  RawModelResearch,
  ReliabilityAssessment,
  SignalVerdict,
} from '../types/research.ts';

export const RELIABILITY_THRESHOLD = 0.6;
export const MANDATORY_DISCLAIMER = 'Research support, not financial advice.';

export interface QueryValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

/**
 * Validates user input for an NSE stock symbol or Indian company name.
 */
export function validateStockQuery(raw: unknown): QueryValidationResult {
  if (typeof raw !== 'string') {
    return {
      valid: false,
      normalized: '',
      error: 'Enter an NSE stock name or symbol (for example, RELIANCE or TCS).',
    };
  }

  const trimmed = raw.replace(/\s+/g, ' ').trim();
  if (!trimmed) {
    return {
      valid: false,
      normalized: '',
      error: 'Enter an NSE stock name or symbol (for example, RELIANCE or TCS).',
    };
  }

  if (trimmed.length > 80) {
    return {
      valid: false,
      normalized: trimmed.slice(0, 80),
      error: 'Stock query must be 80 characters or fewer.',
    };
  }

  // Allow alphanumeric, spaces, ampersand (M&M, L&T), hyphens (BAJAJ-AUTO), periods, parentheses, colon (NSE:TCS)
  if (!/^[A-Za-z0-9\s&.\-:()']+$/u.test(trimmed)) {
    return {
      valid: false,
      normalized: trimmed,
      error: 'Use letters, numbers, spaces, or standard ticker punctuation (e.g., M&M, BAJAJ-AUTO).',
    };
  }

  return {
    valid: true,
    normalized: trimmed,
  };
}

/**
 * Clamps any numeric confidence value to [0, 1] rounded to 2 decimal places.
 */
export function clampConfidence(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) {
    return 0;
  }
  const bounded = Math.min(1, Math.max(0, num));
  return Math.round(bounded * 100) / 100;
}

/**
 * Normalizes a model verdict string into Bullish | Bearish | Neutral, or null if unrecognized.
 */
export function normalizeVerdict(raw: unknown): SignalVerdict | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'bullish') return 'Bullish';
  if (cleaned === 'bearish') return 'Bearish';
  if (cleaned === 'neutral') return 'Neutral';
  return null;
}

/**
 * Enforces NOKE Markets' honesty & reliability rule:
 * If confidence < 0.6, OR data is sparse/contradictory, OR not listed on NSE,
 * OR concrete evidence points are insufficient, suppress any bullish/bearish verdict
 * and return the "No reliable signal" amber badge with a clear explanation.
 */
export function evaluateReliability(raw: RawModelResearch): ReliabilityAssessment {
  const confidence = clampConfidence(raw.confidence);
  const cleanedEvidence = Array.isArray(raw.evidencePoints)
    ? raw.evidencePoints
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter((item) => item.length > 0)
        .slice(0, 6)
    : [];

  const normalizedVerdict = normalizeVerdict(raw.verdict);
  const lowConfidence = confidence < RELIABILITY_THRESHOLD;
  const sparseOrContradictory =
    Boolean(raw.isSparseOrContradictory) ||
    !raw.isListedOnNSE ||
    cleanedEvidence.length < 2 ||
    normalizedVerdict === null;

  if (lowConfidence || sparseOrContradictory) {
    let explanation = (raw.noSignalReason ?? '').trim();

    if (!explanation) {
      if (!raw.isListedOnNSE) {
        explanation =
          'We could not verify an active National Stock Exchange (NSE) equity listing matching this query, so NOKE Markets withholds any directional verdict.';
      } else if (Boolean(raw.isSparseOrContradictory) && lowConfidence) {
        explanation = `Confidence is ${confidence.toFixed(2)} (below the 0.60 reliability threshold) because available price, fundamental, and news signals are sparse or point in conflicting directions.`;
      } else if (Boolean(raw.isSparseOrContradictory)) {
        explanation =
          'Available fundamental metrics, price action, and recent news conflict or lack sufficient verification, so issuing a directional call would be misleading.';
      } else if (lowConfidence) {
        explanation = `Gathered evidence scored ${confidence.toFixed(2)} confidence, below the 0.60 minimum required for a reliable directional verdict.`;
      } else {
        explanation =
          'Insufficient corroborated evidence was found across NSE price history, fundamentals, and recent disclosures to support a reliable signal.';
      }
    }

    return {
      confidence,
      isSparseOrContradictory: true,
      hasReliableSignal: false,
      badgeLabel: 'No reliable signal',
      verdict: null,
      explanation,
      evidencePoints: cleanedEvidence,
    };
  }

  const explanation =
    (raw.evidenceSummary ?? '').trim() ||
    'Recent NSE price trends, core financial fundamentals, and verified disclosures are mutually consistent and sufficient to support this assessment.';

  return {
    confidence,
    isSparseOrContradictory: false,
    hasReliableSignal: true,
    badgeLabel: null,
    verdict: normalizedVerdict,
    explanation,
    evidencePoints: cleanedEvidence,
  };
}

/**
 * Validates external grounding URLs to ensure strictly http/https protocols (preventing XSS via javascript:/data:).
 */
export function sanitizeExternalUrl(rawUrl: unknown): { uri: string; domain: string } | null {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const domain = parsed.hostname.replace(/^www\./i, '');
    if (!domain) return null;
    return {
      uri: parsed.toString(),
      domain,
    };
  } catch {
    return null;
  }
}

/**
 * Formats 1M / 1Y percentage trend strings so positive percentages carry an explicit leading '+'.
 */
export function formatTrendLabel(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return 'Unverified';
  if (/^\d+(\.\d+)?%/.test(trimmed)) {
    return `+${trimmed}`;
  }
  return trimmed;
}

/**
 * Deduplicates and sanitizes grounding chunks from Gemini API response,
 * ensuring distinct accessible link labels when multiple citations share a publisher domain.
 */
export function extractSafeSources(
  chunks: Array<{ web?: { uri?: string; title?: string } }> | undefined,
): GroundingSource[] {
  if (!Array.isArray(chunks)) return [];
  const seenUris = new Set<string>();
  const titleCounts = new Map<string, number>();
  const results: GroundingSource[] = [];

  for (const chunk of chunks) {
    const sanitized = sanitizeExternalUrl(chunk?.web?.uri);
    if (!sanitized || seenUris.has(sanitized.uri)) continue;
    seenUris.add(sanitized.uri);

    const baseTitle =
      (typeof chunk?.web?.title === 'string' ? chunk.web.title.trim() : '') ||
      sanitized.domain;
    const count = (titleCounts.get(baseTitle) ?? 0) + 1;
    titleCounts.set(baseTitle, count);

    results.push({
      title: count > 1 ? `${baseTitle} (${count})` : baseTitle,
      uri: sanitized.uri,
      domain: sanitized.domain,
    });

    if (results.length >= 8) break;
  }

  return results;
}

/**
 * Safely parses JSON text returned by Gemini (handling accidental markdown code fences if any).
 */
export function parseModelJsonPayload(rawText: string): RawModelResearch {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('Model response did not contain a valid JSON object.');
  }

  const jsonSlice = candidate.slice(firstBrace, lastBrace + 1);
  const parsed = JSON.parse(jsonSlice) as Record<string, unknown>;

  const str = (key: string, fallback = ''): string =>
    typeof parsed[key] === 'string' ? (parsed[key] as string).trim() : fallback;

  const priceAction = str('priceAction');
  const fundamentals = str('fundamentals');
  const risks = str('risks');
  const outlook = str('outlook');

  if (!priceAction || !fundamentals || !risks || !outlook) {
    throw new Error('Incomplete research fields returned from analysis.');
  }

  return {
    isListedOnNSE: parsed.isListedOnNSE !== false,
    symbol: str('symbol', 'UNKNOWN').toUpperCase(),
    companyName: str('companyName', 'Unknown Entity'),
    sector: str('sector', 'NSE Equity'),
    latestPriceINR: str('latestPriceINR', 'N/A'),
    oneMonthTrend: str('oneMonthTrend', 'N/A'),
    oneYearTrend: str('oneYearTrend', 'N/A'),
    priceAction,
    fundamentals,
    risks,
    outlook,
    confidence: clampConfidence(parsed.confidence),
    isSparseOrContradictory: Boolean(parsed.isSparseOrContradictory),
    verdict: str('verdict'),
    noSignalReason: str('noSignalReason'),
    evidenceSummary: str('evidenceSummary'),
    evidencePoints: Array.isArray(parsed.evidencePoints)
      ? parsed.evidencePoints.filter((x): x is string => typeof x === 'string')
      : [],
  };
}
