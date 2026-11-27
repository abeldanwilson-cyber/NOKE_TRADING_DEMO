export type SignalVerdict = 'Bullish' | 'Bearish' | 'Neutral';

export interface GroundingSource {
  title: string;
  uri: string;
  domain: string;
}

export interface RawModelResearch {
  isListedOnNSE: boolean;
  symbol: string;
  companyName: string;
  sector?: string;
  latestPriceINR?: string;
  oneMonthTrend?: string;
  oneYearTrend?: string;
  priceAction: string;
  fundamentals: string;
  risks: string;
  outlook: string;
  confidence: number;
  isSparseOrContradictory: boolean;
  verdict?: string;
  noSignalReason?: string;
  evidenceSummary?: string;
  evidencePoints: string[];
}

export interface ReliabilityAssessment {
  confidence: number;
  isSparseOrContradictory: boolean;
  hasReliableSignal: boolean;
  badgeLabel: 'No reliable signal' | null;
  verdict: SignalVerdict | null;
  explanation: string;
  evidencePoints: string[];
}

export interface StockResearchResponse {
  query: string;
  isListedOnNSE: boolean;
  symbol: string;
  companyName: string;
  sector: string;
  latestPriceINR: string;
  oneMonthTrend: string;
  oneYearTrend: string;
  priceAction: string;
  fundamentals: string;
  risks: string;
  outlook: string;
  reliability: ReliabilityAssessment;
  sources: GroundingSource[];
  asOfIso: string;
  disclaimer: string;
}
