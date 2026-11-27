import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampConfidence,
  evaluateReliability,
  extractSafeSources,
  formatTrendLabel,
  parseModelJsonPayload,
  sanitizeExternalUrl,
  validateStockQuery,
} from './reliability';
import type { RawModelResearch } from '../types/research';

const baseValidPayload: RawModelResearch = {
  isListedOnNSE: true,
  symbol: 'TCS',
  companyName: 'Tata Consultancy Services Limited',
  sector: 'Information Technology',
  latestPriceINR: '₹3,920',
  oneMonthTrend: '+2.4% (1M)',
  oneYearTrend: '+8.1% (1Y)',
  priceAction: 'TCS gained 2.4% over the past month and 8.1% over the past year. Shares have traded steadily above recent support levels.',
  fundamentals: 'Operating margins remain resilient above 24% with strong free cash flow conversion. The balance sheet carries zero net debt.',
  risks: 'Discretionary IT spending recovery in North America remains gradual. Currency fluctuations could pressure near-term margins.',
  outlook: 'Deal pipeline bookings provide steady revenue visibility over the coming quarters. Analysts watch BFSI recovery for further re-rating.',
  confidence: 0.78,
  isSparseOrContradictory: false,
  verdict: 'Bullish',
  noSignalReason: '',
  evidenceSummary: 'Consistent quarterly filings, margin stability, and verified NSE price data align.',
  evidencePoints: [
    'Verified 1M and 1Y NSE price performance from market data.',
    'Q3/Q4 audited margin and deal TCV disclosures confirm steady cash generation.',
    'Multiple independent news and brokerage sources corroborate BFSI order trends.',
  ],
};

test('validateStockQuery accepts standard NSE symbols and Indian tickers with punctuation', () => {
  assert.equal(validateStockQuery('RELIANCE').valid, true);
  assert.equal(validateStockQuery('M&M').valid, true);
  assert.equal(validateStockQuery('BAJAJ-AUTO').valid, true);
  assert.equal(validateStockQuery('  Tata Motors Ltd.  ').normalized, 'Tata Motors Ltd.');
});

test('validateStockQuery rejects empty, overly long, or unsafe inputs', () => {
  assert.equal(validateStockQuery('').valid, false);
  assert.equal(validateStockQuery('    ').valid, false);
  assert.equal(validateStockQuery('A'.repeat(85)).valid, false);
  assert.equal(validateStockQuery('<script>alert(1)</script>').valid, false);
});

test('clampConfidence bounds numbers to [0, 1] and defaults NaN to 0', () => {
  assert.equal(clampConfidence(0.756), 0.76);
  assert.equal(clampConfidence(-0.3), 0);
  assert.equal(clampConfidence(1.5), 1);
  assert.equal(clampConfidence('invalid'), 0);
});

test('evaluateReliability shows verdict when confidence >= 0.6 and data is consistent', () => {
  const result = evaluateReliability(baseValidPayload);
  assert.equal(result.hasReliableSignal, true);
  assert.equal(result.badgeLabel, null);
  assert.equal(result.verdict, 'Bullish');
  assert.equal(result.confidence, 0.78);
  assert.equal(result.evidencePoints.length, 3);
});

test('evaluateReliability enforces "No reliable signal" when confidence < 0.6 even if model gave a verdict', () => {
  const lowConf = evaluateReliability({
    ...baseValidPayload,
    confidence: 0.59,
    verdict: 'Bullish',
    noSignalReason: 'Recent quarterly results were delayed and volume is thin.',
  });
  assert.equal(lowConf.hasReliableSignal, false);
  assert.equal(lowConf.badgeLabel, 'No reliable signal');
  assert.equal(lowConf.verdict, null);
  assert.match(lowConf.explanation, /delayed/);
});

test('evaluateReliability enforces "No reliable signal" when data is sparse or contradictory even if confidence >= 0.6', () => {
  const contradictory = evaluateReliability({
    ...baseValidPayload,
    confidence: 0.72,
    isSparseOrContradictory: true,
    verdict: 'Bearish',
    noSignalReason: 'Revenue surged 30% YoY, but auditor qualifications and pledging disclosures contradict management guidance.',
  });
  assert.equal(contradictory.hasReliableSignal, false);
  assert.equal(contradictory.badgeLabel, 'No reliable signal');
  assert.equal(contradictory.verdict, null);
  assert.match(contradictory.explanation, /contradict/);
});

test('evaluateReliability enforces "No reliable signal" when stock is not listed on NSE', () => {
  const unlisted = evaluateReliability({
    ...baseValidPayload,
    isListedOnNSE: false,
    confidence: 0.85,
    noSignalReason: '',
  });
  assert.equal(unlisted.hasReliableSignal, false);
  assert.equal(unlisted.badgeLabel, 'No reliable signal');
  assert.equal(unlisted.verdict, null);
});

test('sanitizeExternalUrl and extractSafeSources block non-http schemes and deduplicate', () => {
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeExternalUrl('data:text/html,<h1>x</h1>'), null);
  const valid = sanitizeExternalUrl('https://www.nseindia.com/get-quotes/equity?symbol=TCS');
  assert.equal(valid?.domain, 'nseindia.com');

  const chunks = [
    { web: { uri: 'https://www.moneycontrol.com/india/stockpricequote/tcs', title: 'moneycontrol.com' } },
    { web: { uri: 'https://www.moneycontrol.com/india/stockpricequote/tcs', title: 'moneycontrol.com' } },
    { web: { uri: 'https://www.moneycontrol.com/news/tcs-q2', title: 'moneycontrol.com' } },
    { web: { uri: 'javascript:void(0)', title: 'Bad Link' } },
  ];
  const safe = extractSafeSources(chunks);
  assert.equal(safe.length, 2);
  assert.equal(safe[0].title, 'moneycontrol.com');
  assert.equal(safe[1].title, 'moneycontrol.com (2)');
});

test('parseModelJsonPayload handles markdown-fenced JSON cleanly', () => {
  const wrapped = '```json\n' + JSON.stringify(baseValidPayload) + '\n```';
  const parsed = parseModelJsonPayload(wrapped);
  assert.equal(parsed.symbol, 'TCS');
  assert.equal(parsed.confidence, 0.78);
});

test('formatTrendLabel prepends + to unsigned positive percentages and preserves negatives', () => {
  assert.equal(formatTrendLabel('4.2% (1M)'), '+4.2% (1M)');
  assert.equal(formatTrendLabel('+4.2% (1M)'), '+4.2% (1M)');
  assert.equal(formatTrendLabel('-16.5% (1Y)'), '-16.5% (1Y)');
  assert.equal(formatTrendLabel(''), 'Unverified');
});
