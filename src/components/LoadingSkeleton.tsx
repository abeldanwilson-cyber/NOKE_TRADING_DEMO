import { Loader2 } from 'lucide-react';

interface LoadingSkeletonProps {
  query: string;
}

export function LoadingSkeleton({ query }: LoadingSkeletonProps) {
  const displayTarget = query.trim().toUpperCase() || 'NSE EQUITY';

  return (
    <section
      aria-live="polite"
      aria-busy="true"
      aria-label={`Gathering grounded NSE research for ${displayTarget}`}
      className="w-full rounded-xl border border-slate-800/90 bg-[#111620] p-5 sm:p-7"
    >
      <div className="flex items-center gap-3 pb-5 border-b border-slate-800/80">
        <Loader2 className="w-4 h-4 text-amber-400 animate-spin shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-200 truncate">
            Gathering live NSE evidence for <span className="font-mono">{displayTarget}</span>
          </p>
          <p className="text-xs text-slate-400 mt-0.5">
            Checking 1-month &amp; 1-year price trends, quarterly fundamentals, news, and source consistency...
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 py-6 border-b border-slate-800/80 animate-pulse">
        {['Price action', 'Fundamentals', 'Risks', 'Outlook'].map((label) => (
          <div key={label} className="space-y-2.5">
            <div className="text-xs font-medium text-slate-500">{label}</div>
            <div className="h-3.5 bg-slate-800/80 rounded w-11/12" />
            <div className="h-3.5 bg-slate-800/80 rounded w-full" />
            <div className="h-3.5 bg-slate-800/60 rounded w-3/4" />
          </div>
        ))}
      </div>

      <div className="pt-6 space-y-3 animate-pulse">
        <div className="flex items-center justify-between">
          <div className="text-xs font-medium text-slate-500">Reliability</div>
          <div className="h-4 bg-slate-800/80 rounded w-28" />
        </div>
        <div className="h-2 bg-slate-800/80 rounded-full w-full" />
        <div className="h-3.5 bg-slate-800/60 rounded w-4/5" />
      </div>
    </section>
  );
}
