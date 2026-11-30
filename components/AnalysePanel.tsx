'use client';

import { useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Loader2, Sparkles, TriangleAlert, X } from 'lucide-react';
import { displaySymbol } from '@/lib/symbols';

interface Trade {
  symbol: string;
  timeframe: string;
  direction: 'long' | 'short';
  setup: string;
  reasons: string[];
  entry: number;
  stop: number;
  takeProfit: number;
  invalidation: number;
  rewardRisk: number;
  confidence: number;
  regime: string;
  notes: string[];
  positionSize: number;
  riskAmount: number;
  potentialProfit: number;
  context: {
    price: number;
    atrPct: number;
    rsi: number;
    trend: string;
    rangeHigh: number;
    rangeLow: number;
    distanceToBreakoutPct: number;
  };
}

interface Result {
  session: string;
  scanned: number;
  trade: Trade | null;
  runnerUp: { symbol: string; direction: string; setup: string; confidence: number } | null;
  skipped: { symbol: string; reason: string }[];
  message?: string;
}

const fmt = (n: number) =>
  n >= 100 ? n.toFixed(2) : n >= 10 ? n.toFixed(3) : n >= 1 ? n.toFixed(4) : n.toFixed(5);

export function AnalysePanel({
  symbols,
  timeframe,
  onClose,
}: {
  symbols: string[];
  timeframe: string;
  onClose: () => void;
}) {
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [accountSize, setAccountSize] = useState(10_000);
  const [riskPct, setRiskPct] = useState(1);

  const run = async () => {
    setState('loading');
    setError('');
    try {
      const res = await fetch('/api/analyse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbols, timeframe, accountSize, riskPct }),
      });
      if (!res.ok) throw new Error(`Analyser returned ${res.status}`);
      setResult((await res.json()) as Result);
      setState('done');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed');
      setState('error');
    }
  };

  const t = result?.trade;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-16" onClick={onClose}>
      <div
        className="max-h-[80vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-tv-border bg-tv-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* header */}
        <div className="flex items-center justify-between border-b border-tv-border px-4 py-3">
          <div className="flex items-center gap-2">
            <Sparkles size={17} className="text-tv-accent" />
            <span className="text-[15px] font-semibold">Analyse the market</span>
          </div>
          <button onClick={onClose} className="rounded p-1 text-tv-muted hover:bg-tv-panel-2 hover:text-white">
            <X size={16} />
          </button>
        </div>

        {/* inputs */}
        <div className="flex flex-wrap items-center gap-4 border-b border-tv-border px-4 py-3 text-[13px]">
          <label className="flex items-center gap-2 text-tv-muted">
            Account
            <input
              type="number"
              value={accountSize}
              onChange={(e) => setAccountSize(Number(e.target.value))}
              className="w-24 rounded border border-tv-border bg-tv-bg px-2 py-1 text-right text-white outline-none focus:border-tv-accent"
            />
          </label>
          <label className="flex items-center gap-2 text-tv-muted">
            Risk
            <input
              type="number"
              value={riskPct}
              step={0.25}
              onChange={(e) => setRiskPct(Number(e.target.value))}
              className="w-16 rounded border border-tv-border bg-tv-bg px-2 py-1 text-right text-white outline-none focus:border-tv-accent"
            />
            %
          </label>
          <span className="text-tv-muted">
            {symbols.length} symbols · {timeframe}
          </span>
          <button
            onClick={run}
            disabled={state === 'loading'}
            className="ml-auto flex items-center gap-2 rounded bg-tv-accent px-4 py-1.5 font-medium text-white hover:brightness-110 disabled:opacity-60"
          >
            {state === 'loading' ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
            {state === 'loading' ? 'Analysing…' : 'Run analysis'}
          </button>
        </div>

        {/* body */}
        <div className="px-4 py-4">
          {state === 'idle' && (
            <p className="text-[13px] text-tv-muted">
              Scans every symbol in your watchlist on the current timeframe and returns a single
              trade with entry, stop loss and take profit — plus what would invalidate it.
            </p>
          )}

          {state === 'error' && (
            <p className="flex items-center gap-2 text-[13px] text-red-400">
              <TriangleAlert size={15} /> {error}
            </p>
          )}

          {state === 'done' && !t && (
            <div className="space-y-3">
              <p className="flex items-center gap-2 text-[13px] font-medium text-amber-400">
                <TriangleAlert size={15} /> No trade.
              </p>
              <p className="text-[13px] text-tv-muted">{result?.message}</p>
              <p className="text-[12px] text-tv-muted">
                Session: {result?.session} · scanned {result?.scanned} symbols
              </p>
            </div>
          )}

          {state === 'done' && t && (
            <div className="space-y-4">
              {/* direction banner */}
              <div
                className={`flex items-center justify-between rounded-lg border px-4 py-3 ${
                  t.direction === 'long'
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-red-500/40 bg-red-500/10'
                }`}
              >
                <div className="flex items-center gap-3">
                  {t.direction === 'long' ? (
                    <ArrowUpRight size={26} className="text-emerald-400" />
                  ) : (
                    <ArrowDownRight size={26} className="text-red-400" />
                  )}
                  <div>
                    <div className="text-[17px] font-semibold">
                      {t.direction === 'long' ? 'BUY' : 'SELL'} {displaySymbol(t.symbol)}
                    </div>
                    <div className="text-[12px] text-tv-muted">
                      {t.setup} · {t.regime} · {t.timeframe}
                    </div>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-tv-muted">Confidence</div>
                  <div className="text-[17px] font-semibold">{t.confidence}%</div>
                </div>
              </div>

              {/* the three prices */}
              <div className="grid grid-cols-3 gap-2">
                {[
                  { label: 'Entry', value: t.entry, tone: 'text-white' },
                  { label: 'Stop loss', value: t.stop, tone: 'text-red-400' },
                  { label: 'Take profit', value: t.takeProfit, tone: 'text-emerald-400' },
                ].map((x) => (
                  <div key={x.label} className="rounded border border-tv-border bg-tv-bg px-3 py-2">
                    <div className="text-[11px] uppercase tracking-wide text-tv-muted">{x.label}</div>
                    <div className={`text-[16px] font-semibold ${x.tone}`}>{fmt(x.value)}</div>
                  </div>
                ))}
              </div>

              {/* sizing */}
              <div className="grid grid-cols-3 gap-2 text-[13px]">
                <div className="rounded border border-tv-border px-3 py-2">
                  <div className="text-[11px] text-tv-muted">Position size</div>
                  <div className="font-medium">{t.positionSize.toFixed(2)} units</div>
                </div>
                <div className="rounded border border-tv-border px-3 py-2">
                  <div className="text-[11px] text-tv-muted">Risk</div>
                  <div className="font-medium text-red-400">{t.riskAmount.toFixed(2)}</div>
                </div>
                <div className="rounded border border-tv-border px-3 py-2">
                  <div className="text-[11px] text-tv-muted">Target profit ({t.rewardRisk}R)</div>
                  <div className="font-medium text-emerald-400">{t.potentialProfit.toFixed(2)}</div>
                </div>
              </div>

              {/* reasoning */}
              <div>
                <div className="mb-1 text-[12px] font-medium uppercase tracking-wide text-tv-muted">Why</div>
                <ul className="space-y-1 text-[13px]">
                  {t.reasons.map((line, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="text-tv-accent">·</span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* notes / caveats */}
              {t.notes.length > 0 && (
                <div className="rounded border border-amber-500/30 bg-amber-500/5 px-3 py-2">
                  <div className="mb-1 flex items-center gap-1 text-[12px] font-medium text-amber-400">
                    <TriangleAlert size={13} /> Caveats
                  </div>
                  <ul className="space-y-1 text-[12px] text-tv-muted">
                    {t.notes.map((n, i) => (
                      <li key={i}>· {n}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* market context */}
              <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-tv-border pt-3 text-[12px] text-tv-muted">
                <span>Session: {result?.session}</span>
                <span>Scanned: {result?.scanned}</span>
                <span>RSI: {t.context.rsi.toFixed(1)}</span>
                <span>ATR: {t.context.atrPct.toFixed(2)}%</span>
                <span>Trend: {t.context.trend}</span>
                <span>
                  Range: {fmt(t.context.rangeLow)}–{fmt(t.context.rangeHigh)}
                </span>
              </div>

              {result?.runnerUp && (
                <div className="text-[12px] text-tv-muted">
                  Next best: {displaySymbol(result.runnerUp.symbol)} {result.runnerUp.direction} ({result.runnerUp.confidence}%)
                </div>
              )}

              <p className="border-t border-tv-border pt-3 text-[11px] leading-relaxed text-tv-muted/80">
                Generated by a rules-based engine, not a prediction. The setup this comes from won
                about 43% of its trades in testing — most signals lose money, and the winners pay for
                them. Position size is what keeps you in the game.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
