import React, { useRef } from 'react';
import { Search, X, ArrowRight } from 'lucide-react';
import { validateStockQuery } from '../utils/reliability';

const QUICK_TICKERS = [
  { symbol: 'RELIANCE', name: 'Reliance Industries' },
  { symbol: 'TCS', name: 'Tata Consultancy Services' },
  { symbol: 'HDFCBANK', name: 'HDFC Bank' },
  { symbol: 'INFY', name: 'Infosys' },
  { symbol: 'SUNPHARMA', name: 'Sun Pharma' },
  { symbol: 'IDEA', name: 'Vodafone Idea' },
];

interface SearchFormProps {
  query: string;
  onQueryChange: (val: string) => void;
  onSubmitSearch: (stockQuery: string) => void;
  isLoading: boolean;
  validationError: string | null;
  onClearValidation: () => void;
}

export function SearchForm({
  query,
  onQueryChange,
  onSubmitSearch,
  isLoading,
  validationError,
  onClearValidation,
}: SearchFormProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmitSearch(query);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onQueryChange(e.target.value);
    if (validationError) {
      const check = validateStockQuery(e.target.value);
      if (check.valid || e.target.value === '') {
        onClearValidation();
      }
    }
  };

  const handleClear = () => {
    onQueryChange('');
    onClearValidation();
    inputRef.current?.focus();
  };

  const handleQuickPick = (symbol: string) => {
    onQueryChange(symbol);
    onClearValidation();
    onSubmitSearch(symbol);
  };

  return (
    <section aria-labelledby="search-heading" className="w-full">
      <form onSubmit={handleSubmit} noValidate className="w-full">
        <label
          htmlFor="nse-stock-input"
          id="search-heading"
          className="block text-sm font-medium text-slate-300 mb-2"
        >
          NSE stock name or symbol
        </label>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400"
            />
            <input
              ref={inputRef}
              id="nse-stock-input"
              name="query"
              type="text"
              value={query}
              onChange={handleInputChange}
              disabled={isLoading}
              autoComplete="off"
              spellCheck={false}
              placeholder="e.g., RELIANCE, TCS, HDFC Bank, BAJAJ-AUTO"
              aria-invalid={Boolean(validationError)}
              aria-describedby={validationError ? 'search-validation-error' : 'search-helper-text'}
              className={`w-full min-h-[46px] pl-10 pr-10 py-2.5 bg-[#121721] text-slate-100 placeholder:text-slate-500 rounded-lg border text-base sm:text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 disabled:opacity-60 ${
                validationError
                  ? 'border-rose-500/80'
                  : 'border-slate-800 hover:border-slate-700 focus:border-slate-600'
              }`}
            />
            {query.length > 0 && !isLoading && (
              <button
                type="button"
                onClick={handleClear}
                aria-label="Clear search input"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-400 hover:text-slate-200 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="min-h-[46px] px-5 py-2.5 bg-[#E6EDF3] hover:bg-white text-[#0B0E14] font-medium text-sm rounded-lg inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            <span>{isLoading ? 'Researching...' : 'Research Stock'}</span>
            {!isLoading && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
          </button>
        </div>

        {validationError ? (
          <p
            id="search-validation-error"
            role="alert"
            className="mt-2 text-xs text-rose-400 font-medium"
          >
            {validationError}
          </p>
        ) : (
          <p id="search-helper-text" className="mt-2 text-xs text-slate-400">
            Grounded in live Google Search across 1M &amp; 1Y NSE price trends, fundamentals, and filings.
          </p>
        )}
      </form>

      <div className="mt-4 flex flex-wrap items-center gap-1.5" aria-label="Popular NSE symbols">
        <span className="text-xs text-slate-500 mr-1">Try NSE:</span>
        {QUICK_TICKERS.map((item) => (
          <button
            key={item.symbol}
            type="button"
            disabled={isLoading}
            onClick={() => handleQuickPick(item.symbol)}
            aria-label={`Research ${item.name} (${item.symbol})`}
            className="min-h-[32px] px-2.5 py-1 text-xs font-mono tabular-nums text-slate-300 bg-[#121721] hover:bg-[#19202E] hover:text-white border border-slate-800/90 rounded-md transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 disabled:opacity-50 cursor-pointer"
          >
            {item.symbol}
          </button>
        ))}
      </div>
    </section>
  );
}
