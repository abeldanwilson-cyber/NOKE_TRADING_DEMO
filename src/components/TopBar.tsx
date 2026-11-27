interface TopBarProps {
  onNewSearch: () => void;
  hasRecent: boolean;
}

export function TopBar({ onNewSearch, hasRecent }: TopBarProps) {
  return (
    <header className="w-full border-b border-slate-800/80 bg-[#0B0E14]">
      <div className="max-w-5xl mx-auto flex items-center justify-between gap-8 px-4 sm:px-6 py-4">
        {/* Zone 1: Single text element wordmark */}
        <a
          href="#workspace"
          onClick={(e) => {
            e.preventDefault();
            onNewSearch();
          }}
          className="text-lg font-bold tracking-tight text-slate-50 whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 rounded"
        >
          NOKE Markets
        </a>

        {/* Zone 2: Concise single-line navigation links */}
        <nav
          aria-label="Primary navigation"
          className="hidden sm:flex items-center gap-6 text-sm font-medium text-slate-400"
        >
          <a
            href="#workspace"
            className="hover:text-slate-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Research
          </a>
          {hasRecent && (
            <a
              href="#recent-lookups"
              className="hover:text-slate-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Recent
            </a>
          )}
          <a
            href="#methodology"
            className="hover:text-slate-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Reliability Standard
          </a>
          <a
            href="#disclaimer-note"
            className="hover:text-slate-100 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Disclosures
          </a>
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onNewSearch}
            className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium text-slate-200 bg-[#141A26] hover:bg-[#1B2333] border border-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 cursor-pointer"
          >
            New Lookup
          </button>
        </div>
      </div>
    </header>
  );
}
