export function MethodologySection() {
  const pillars = [
    {
      index: '01.',
      title: 'Live NSE Grounding',
      body: 'Every lookup queries Google Search for current National Stock Exchange (NSE) share prices, 1-month and 1-year return trends, recent quarterly filings, and material corporate news.',
    },
    {
      index: '02.',
      title: 'Plain-Language Synthesis',
      body: 'Price action, Fundamentals, Risks, and Outlook are distilled into 2–3 direct sentences each—stripping promotional hype and dense brokerage jargon.',
    },
    {
      index: '03.',
      title: '0.60 Reliability Gate',
      body: 'When gathered evidence scores below 0.60 confidence, lacks grounded sources, or points in conflicting directions, NOKE Markets withholds any bullish or bearish call and flags "No reliable signal".',
    },
  ];

  return (
    <section
      id="methodology"
      aria-labelledby="methodology-heading"
      className="pt-10 border-t border-slate-800/80"
    >
      <div className="max-w-2xl mb-6">
        <h2 id="methodology-heading" className="text-lg font-semibold text-slate-100">
          How NOKE Markets evaluates evidence
        </h2>
        <p className="mt-1.5 text-sm text-slate-400 leading-relaxed">
          Built for Indian retail investors who prefer honest uncertainty over forced predictions.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
        {pillars.map((item) => (
          <div key={item.index}>
            <h3 className="text-sm font-semibold text-slate-200 mb-1.5">
              <span className="font-mono text-slate-500 mr-1.5">{item.index}</span>{' '}
              {item.title}
            </h3>
            <p className="text-sm text-slate-400 leading-relaxed">{item.body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
