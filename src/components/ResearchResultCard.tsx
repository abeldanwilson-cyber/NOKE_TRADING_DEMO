import { ExternalLink } from 'lucide-react';
import type { StockResearchResponse } from '../types/research';
import { ReliabilitySection } from './ReliabilitySection';

interface ResearchResultCardProps {
  data: StockResearchResponse;
}

export function ResearchResultCard({ data }: ResearchResultCardProps) {
  const formattedTime = (() => {
    try {
      return new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(data.asOfIso));
    } catch {
      return data.asOfIso;
    }
  })();

  const coreSections = [
    { id: 'price-action', title: 'Price action', body: data.priceAction },
    { id: 'fundamentals', title: 'Fundamentals', body: data.fundamentals },
    { id: 'risks', title: 'Risks', body: data.risks },
    { id: 'outlook', title: 'Outlook', body: data.outlook },
  ];

  return (
    <article
      aria-labelledby="result-stock-heading"
      className="w-full rounded-xl border border-slate-800/90 bg-[#111620] p-5 sm:p-7"
    >
      {/* Header: Stock Identity & Unboxed Price Metadata */}
      <div className="flex flex-col lg:flex-row lg:items-baseline lg:justify-between gap-4 pb-5 border-b border-slate-800/80">
        <div>
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <h2
              id="result-stock-heading"
              className="text-xl sm:text-2xl font-semibold text-slate-50 tracking-tight"
            >
              {data.companyName}
            </h2>
            <span className="text-sm font-mono font-medium text-slate-400">
              {data.isListedOnNSE ? `NSE: ${data.symbol}` : data.symbol}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
            <span>{data.sector}</span>
            <span aria-hidden="true">·</span>
            <span>Checked {formattedTime}</span>
          </div>
        </div>

        {/* Key Price Metrics Strip (Unboxed Tabular Numerals) */}
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2 font-mono tabular-nums text-sm">
          <div>
            <span className="text-xs text-slate-500 mr-1.5">Last</span>{' '}
            <span className="font-semibold text-slate-100">{data.latestPriceINR}</span>
          </div>
          <span aria-hidden="true" className="text-slate-700 hidden sm:inline">
            /
          </span>
          <div>
            <span className="text-xs text-slate-500 mr-1.5">1M</span>{' '}
            <span className="text-slate-200">{data.oneMonthTrend}</span>
          </div>
          <span aria-hidden="true" className="text-slate-700 hidden sm:inline">
            /
          </span>
          <div>
            <span className="text-xs text-slate-500 mr-1.5">1Y</span>{' '}
            <span className="text-slate-200">{data.oneYearTrend}</span>
          </div>
        </div>
      </div>

      {/* 4 Core Sections: Price action, Fundamentals, Risks, Outlook (2-3 plain sentences each) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6 py-6 border-b border-slate-800/80">
        {coreSections.map((section) => (
          <section key={section.id} aria-labelledby={`heading-${section.id}`}>
            <h3
              id={`heading-${section.id}`}
              className="text-sm font-semibold text-slate-200 mb-2"
            >
              {section.title}
            </h3>
            <p className="text-[15px] leading-relaxed text-slate-300">{section.body}</p>
          </section>
        ))}
      </div>

      {/* Reliability Section */}
      <ReliabilitySection
        reliability={data.reliability}
        sourceCount={data.sources.length}
      />

      {/* Grounded Web Sources */}
      {data.sources.length > 0 && (
        <div className="mt-6 pt-5 border-t border-slate-800/80">
          <h3 className="text-xs font-medium text-slate-400 mb-2.5">
            Grounded web sources
          </h3>
          <ul className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
            {data.sources.map((src) => (
              <li key={src.uri} className="max-w-full">
                <a
                  href={src.uri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-slate-300 hover:text-amber-300 underline decoration-slate-700 hover:decoration-amber-400/70 underline-offset-4 transition-colors max-w-[260px] sm:max-w-[320px]"
                >
                  <span className="truncate">{src.title}</span>
                  <ExternalLink className="w-3 h-3 shrink-0 text-slate-500" aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Mandatory Disclaimer inside Result Card */}
      <div className="mt-6 pt-4 border-t border-slate-800/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <p className="font-medium text-slate-300">{data.disclaimer}</p>
        <span>NSE India retail equity research brief</span>
      </div>
    </article>
  );
}
