import { AlertTriangle, TrendingUp, TrendingDown, Minus, ShieldCheck } from 'lucide-react';
import type { ReliabilityAssessment, SignalVerdict } from '../types/research';
import { RELIABILITY_THRESHOLD } from '../utils/reliability';

interface ReliabilitySectionProps {
  reliability: ReliabilityAssessment;
  sourceCount: number;
}

function getVerdictVisuals(verdict: SignalVerdict) {
  switch (verdict) {
    case 'Bullish':
      return {
        Icon: TrendingUp,
        textClass: 'text-emerald-300',
        surfaceClass: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300',
        barClass: 'bg-emerald-400',
      };
    case 'Bearish':
      return {
        Icon: TrendingDown,
        textClass: 'text-rose-300',
        surfaceClass: 'bg-rose-500/10 border-rose-500/30 text-rose-300',
        barClass: 'bg-rose-400',
      };
    case 'Neutral':
      return {
        Icon: Minus,
        textClass: 'text-sky-300',
        surfaceClass: 'bg-sky-500/10 border-sky-500/30 text-sky-300',
        barClass: 'bg-sky-400',
      };
  }
}

export function ReliabilitySection({ reliability, sourceCount }: ReliabilitySectionProps) {
  const {
    confidence,
    hasReliableSignal,
    verdict,
    explanation,
    evidencePoints,
  } = reliability;

  const percentWidth = Math.max(2, Math.min(100, Math.round(confidence * 100)));
  const thresholdPercent = Math.round(RELIABILITY_THRESHOLD * 100);

  const verdictStyle = verdict ? getVerdictVisuals(verdict) : null;

  return (
    <div aria-labelledby="reliability-heading" className="pt-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <h3 id="reliability-heading" className="text-base font-semibold text-slate-100">
            Reliability
          </h3>
          <span aria-hidden="true" className="text-slate-600">
            ·
          </span>
          <span className="text-xs text-slate-400 font-mono tabular-nums">
            Confidence {confidence.toFixed(2)} / 1.00
          </span>
          <span aria-hidden="true" className="text-slate-600">
            ·
          </span>
          <span className="text-xs text-slate-400 font-mono tabular-nums">
            {sourceCount} {sourceCount === 1 ? 'source' : 'sources'}
          </span>
        </div>

        {/* Either show the amber "No reliable signal" badge OR the reliable Verdict */}
        {!hasReliableSignal || !verdict || !verdictStyle ? (
          <div
            role="status"
            className="inline-flex items-center gap-1.5 self-start sm:self-auto px-3 py-1 rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
            <span>No reliable signal</span>
          </div>
        ) : (
          <div
            role="status"
            className={`inline-flex items-center gap-1.5 self-start sm:self-auto px-3 py-1 rounded-md border text-xs font-semibold whitespace-nowrap shrink-0 ${verdictStyle.surfaceClass}`}
          >
            <verdictStyle.Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Verdict: {verdict}</span>
          </div>
        )}
      </div>

      {/* Confidence scale with 0.60 threshold marker */}
      <div className="mb-4">
        <div
          role="meter"
          aria-label="Evidence confidence score"
          aria-valuemin={0}
          aria-valuemax={1}
          aria-valuenow={confidence}
          className="w-full"
        >
          <svg
            viewBox="0 0 100 4"
            preserveAspectRatio="none"
            className="w-full h-2 rounded-full overflow-hidden block"
            aria-hidden="true"
          >
            <rect x="0" y="0" width="100" height="4" className="fill-slate-800" />
            <rect
              x="0"
              y="0"
              width={percentWidth}
              height="4"
              className={
                hasReliableSignal && verdict === 'Bullish'
                  ? 'fill-emerald-400'
                  : hasReliableSignal && verdict === 'Bearish'
                    ? 'fill-rose-400'
                    : hasReliableSignal && verdict === 'Neutral'
                      ? 'fill-sky-400'
                      : 'fill-amber-400'
              }
            />
            <rect
              x={thresholdPercent - 0.35}
              y="0"
              width="0.7"
              height="4"
              className="fill-slate-200/80"
            />
          </svg>
        </div>
        <div className="flex justify-between items-center text-[11px] font-mono tabular-nums text-slate-500 mt-1.5">
          <span>0.00</span>
          <span>0.60 threshold</span>
          <span>1.00</span>
        </div>
      </div>

      {/* Explanation of why signal was withheld OR why evidence supports verdict */}
      <p
        className={`text-sm leading-relaxed ${
          hasReliableSignal ? 'text-slate-300' : 'text-amber-100/90'
        }`}
      >
        {explanation}
      </p>

      {/* Supporting Evidence list */}
      {evidencePoints.length > 0 && (
        <div className="mt-4 pt-4 border-t border-slate-800/70">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400 mb-2.5">
            <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
            <span>{hasReliableSignal ? 'Supporting evidence' : 'Available partial observations'}</span>
          </div>
          <ul className="space-y-1.5 text-sm text-slate-300">
            {evidencePoints.map((point, index) => (
              <li key={index} className="flex items-start gap-2.5 leading-relaxed">
                <span aria-hidden="true" className="text-slate-500 font-mono text-xs mt-1 select-none">
                  {String(index + 1).padStart(2, '0')}.
                </span>
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
