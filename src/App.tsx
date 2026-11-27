/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, RotateCcw } from 'lucide-react';
import { TopBar } from './components/TopBar';
import { SearchForm } from './components/SearchForm';
import { LoadingSkeleton } from './components/LoadingSkeleton';
import { ResearchResultCard } from './components/ResearchResultCard';
import { MethodologySection } from './components/MethodologySection';
import { MANDATORY_DISCLAIMER, validateStockQuery } from './utils/reliability';
import type { StockResearchResponse } from './types/research';

export default function App() {
  const [query, setQuery] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [result, setResult] = useState<StockResearchResponse | null>(null);
  const [history, setHistory] = useState<StockResearchResponse[]>([]);

  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const runResearch = useCallback(async (rawInput: string) => {
    const check = validateStockQuery(rawInput);
    if (!check.valid) {
      setValidationError(check.error ?? 'Enter a valid NSE stock name or symbol.');
      return;
    }

    setValidationError(null);
    setApiError(null);
    setActiveQuery(check.normalized);
    setIsLoading(true);

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const response = await fetch('/api/research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: check.normalized }),
        signal: controller.signal,
      });

      let payload: Record<string, unknown> | null = null;
      try {
        payload = (await response.json()) as Record<string, unknown>;
      } catch {
        payload = null;
      }

      if (!response.ok) {
        const errMessage =
          typeof payload?.error === 'string'
            ? payload.error
            : `Request failed with status ${response.status}. Please try again.`;
        throw new Error(errMessage);
      }

      const data = payload as unknown as StockResearchResponse;
      setResult(data);
      setHistory((prev) => {
        const filtered = prev.filter(
          (item) => item.symbol.toUpperCase() !== data.symbol.toUpperCase(),
        );
        return [data, ...filtered].slice(0, 6);
      });
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to fetch grounded NSE research right now. Please try again.';
      setApiError(message);
    } finally {
      if (abortControllerRef.current === controller) {
        setIsLoading(false);
      }
    }
  }, []);

  const handleNewSearch = () => {
    abortControllerRef.current?.abort();
    setIsLoading(false);
    setValidationError(null);
    setApiError(null);
    setResult(null);
    setQuery('');
    const input = document.getElementById('nse-stock-input');
    if (input instanceof HTMLInputElement) {
      input.focus();
    }
  };

  const handleSelectHistory = (saved: StockResearchResponse) => {
    abortControllerRef.current?.abort();
    setIsLoading(false);
    setValidationError(null);
    setApiError(null);
    setQuery(saved.symbol);
    setResult(saved);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0E14] text-[#E6EDF3]">
      <TopBar onNewSearch={handleNewSearch} hasRecent={history.length > 0} />

      <main id="workspace" className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
        {/* Hero / Workspace Intro */}
        <div className="max-w-2xl mb-8">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mb-3">
            <span>National Stock Exchange of India (NSE)</span>
            <span aria-hidden="true">·</span>
            <span>Evidence-Gated Retail Research</span>
          </div>
          <h1 className="text-2xl sm:text-4xl font-bold text-slate-50 tracking-tight leading-tight text-balance">
            Honest stock research that tells you when the data isn&apos;t enough.
          </h1>
          <p className="mt-3 text-sm sm:text-base text-slate-400 leading-relaxed">
            Look up any NSE stock symbol or company name to review 1-month and 1-year price trends,
            core fundamentals, key risks, and an audited reliability score.
          </p>
        </div>

        {/* Search Box & Quick NSE Tickers */}
        <div className="mb-8">
          <SearchForm
            query={query}
            onQueryChange={setQuery}
            onSubmitSearch={runResearch}
            isLoading={isLoading}
            validationError={validationError}
            onClearValidation={() => setValidationError(null)}
          />
        </div>

        {/* Persistent Mandatory Disclaimer Strip */}
        <div className="mb-8 flex flex-wrap items-center justify-between gap-2 py-2.5 px-3.5 rounded-lg bg-[#111620] border border-slate-800/80 text-xs text-slate-300">
          <span className="font-medium">{MANDATORY_DISCLAIMER}</span>
          <span className="text-slate-500">
            Live web-grounded data · Verify figures with official NSE / SEBI filings
          </span>
        </div>

        {/* Dynamic Workspace Result Area: Loading -> Error -> Result -> Empty Guidance */}
        <div className="space-y-8">
          {isLoading && <LoadingSkeleton query={activeQuery || query} />}

          {!isLoading && apiError && (
            <div
              role="alert"
              className="w-full rounded-xl border border-rose-500/40 bg-rose-950/20 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
            >
              <div className="flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-semibold text-rose-200">Research lookup failed</h2>
                  <p className="mt-1 text-sm text-rose-200/85 leading-relaxed">{apiError}</p>
                </div>
              </div>
              {validateStockQuery(activeQuery || query).valid && (
                <button
                  type="button"
                  onClick={() => runResearch(activeQuery || query)}
                  className="min-h-[40px] px-4 py-2 bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-100 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 self-start sm:self-auto whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Retry Lookup</span>
                </button>
              )}
            </div>
          )}

          {!isLoading && result && <ResearchResultCard data={result} />}

          {/* Session History for Fast Switching */}
          {history.length > 0 && (
            <section
              id="recent-lookups"
              aria-labelledby="recent-lookups-heading"
              className="pt-4"
            >
              <div className="flex items-center justify-between mb-3">
                <h2 id="recent-lookups-heading" className="text-xs font-medium text-slate-400">
                  Recent lookups in this session
                </h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {history.map((item) => {
                  const isCurrent =
                    !isLoading &&
                    result?.symbol.toUpperCase() === item.symbol.toUpperCase();
                  return (
                    <button
                      key={`${item.symbol}-${item.asOfIso}`}
                      type="button"
                      onClick={() => handleSelectHistory(item)}
                      className={`min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-mono tabular-nums inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isCurrent
                          ? 'bg-[#192231] border-slate-600 text-slate-100'
                          : 'bg-[#111620] border-slate-800/90 text-slate-300 hover:border-slate-700 hover:text-white'
                      }`}
                    >
                      <span className="font-semibold">{item.symbol}</span>
                      <span aria-hidden="true" className="text-slate-600">
                        ·
                      </span>
                      <span className="text-slate-400">
                        {item.reliability.hasReliableSignal && item.reliability.verdict
                          ? `${item.reliability.verdict} (${item.reliability.confidence.toFixed(2)})`
                          : `No reliable signal (${item.reliability.confidence.toFixed(2)})`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Methodology & Honesty Standard */}
          <MethodologySection />
        </div>
      </main>

      <footer
        id="disclaimer-note"
        className="w-full border-t border-slate-800/80 bg-[#0B0E14] mt-12"
      >
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-slate-400">
          <p className="font-medium text-slate-300">{MANDATORY_DISCLAIMER}</p>
          <p className="text-slate-500">
            NOKE Markets synthesizes publicly searchable NSE market data and news; it is not a
            SEBI-registered investment adviser.
          </p>
        </div>
      </footer>
    </div>
  );
}
