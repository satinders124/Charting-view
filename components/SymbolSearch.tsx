'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Star, X } from 'lucide-react';
import { useTerminal } from './terminal-store';
import { polygonFetch } from '@/lib/polygonFetch';
import {
  ASSET_CLASS_COLORS,
  ASSET_CLASS_HEX,
  POPULAR,
  assetClassLabel,
  displaySymbol,
  searchBuiltin,
} from '@/lib/symbols';
import type { AssetClass, SymbolInfo } from '@/lib/types';

interface PolygonTicker {
  ticker: string;
  name: string;
  market?: string;
  primary_exchange?: string;
  type?: string;
}

const TYPE_LABELS: Record<string, string> = {
  CS: 'Stock',
  ETF: 'ETF',
  ETN: 'ETN',
  ETP: 'ETP',
  ADRC: 'ADR',
  ADRU: 'ADR',
  PFD: 'Preferred',
};

const EXCHANGES: Record<string, string> = {
  XNAS: 'NASDAQ',
  XNYS: 'NYSE',
  XASE: 'NYSE American',
  ARCX: 'NYSE Arca',
  XNGS: 'NASDAQ',
  BATS: 'Cboe BZX',
  IEX: 'IEX',
  'otc': 'OTC',
  OTC: 'OTC',
};

const ALLOWED_TYPES = new Set(['CS', 'ETF', 'ETN', 'ETP', 'ADRC', 'ADRU', 'PFD']);

/** Per-session cache of reference searches — each query costs a Polygon request. */
const searchCache = new Map<string, PolygonTicker[]>();

const BADGE: Record<AssetClass, string> = { stock: 'STK', crypto: 'CRY', forex: 'FX', index: 'IDX' };

function rank(tickers: PolygonTicker[], q: string): PolygonTicker[] {
  const ql = q.toLowerCase();
  const score = (t: PolygonTicker) => {
    const tk = t.ticker.toLowerCase();
    if (tk === ql) return 0;
    if (tk.startsWith(ql)) return 1;
    if (t.name.toLowerCase().startsWith(ql)) return 2;
    return 3;
  };
  return [...tickers]
    .filter((t) => ALLOWED_TYPES.has(t.type ?? '') || t.market === 'stocks')
    .sort((a, b) => score(a) - score(b) || a.ticker.localeCompare(b.ticker))
    .slice(0, 30);
}

export default function SymbolSearch() {
  const { search, closeSearch, setSymbolForPane, watchlist, toggleWatchlist, activePane } = useTerminal();
  const [query, setQuery] = useState('');
  const [stockResults, setStockResults] = useState<PolygonTicker[]>([]);
  const [loading, setLoading] = useState(false);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Debounced Polygon reference search for US stocks / ETFs (one Polygon call per keystroke burst).
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setStockResults([]);
      setLoading(false);
      return;
    }
    const cached = searchCache.get(q);
    if (cached) {
      setStockResults(cached);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const handle = setTimeout(async () => {
      try {
        const res = await polygonFetch(
          `/api/polygon/v3/reference/tickers?search=${encodeURIComponent(q)}&active=true&limit=40&order=asc`,
        );
        const data = res.ok ? ((await res.json()) as { results?: PolygonTicker[] }) : {};
        const results = data.results ?? [];
        if (!cancelled) {
          searchCache.set(q, results);
          setStockResults(results);
        }
      } catch {
        if (!cancelled) setStockResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [query]);

  const items = useMemo<SymbolInfo[]>(() => {
    const q = query.trim();
    if (!q) return [];
    const builtin = searchBuiltin(q);
    const stocks: SymbolInfo[] = rank(stockResults, q).map((t) => ({
      symbol: t.ticker,
      name: t.name,
      assetClass: 'stock',
      exchange: EXCHANGES[t.primary_exchange ?? ''] ?? t.primary_exchange,
      type: TYPE_LABELS[t.type ?? ''] ?? t.type,
    }));
    return [...builtin, ...stocks];
  }, [query, stockResults]);

  useEffect(() => setCursor(0), [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${cursor}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const choose = (info: SymbolInfo) => {
    setSymbolForPane(search.paneId ?? activePane.id, info);
    closeSearch();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!items.length) return;
      setCursor((c) => {
        const next = e.key === 'ArrowDown' ? c + 1 : c - 1;
        return (next + items.length) % items.length;
      });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = items[Math.min(cursor, items.length - 1)];
      if (item) choose(item);
    }
  };

  const renderRow = (info: SymbolInfo, index: number | null) => {
    const hex = ASSET_CLASS_HEX[info.assetClass];
    const inList = watchlist.includes(info.symbol);
    const selected = index !== null && index === cursor;
    const meta = [info.exchange, info.type].filter(Boolean).join(' · ');
    return (
      <div
        key={info.symbol}
        data-index={index ?? undefined}
        role="button"
        tabIndex={-1}
        onClick={() => choose(info)}
        onMouseEnter={() => index !== null && setCursor(index)}
        className={`flex w-full items-center gap-3 px-4 py-2 text-left text-[13px] ${selected ? 'bg-tv-panel-2' : ''}`}
      >
        <span
          className="flex h-5 w-9 shrink-0 items-center justify-center rounded-sm text-[10px] font-bold tracking-wide"
          style={{ background: `${hex}26`, color: hex }}
        >
          {BADGE[info.assetClass]}
        </span>
        <span className={`w-24 shrink-0 truncate font-semibold ${ASSET_CLASS_COLORS[info.assetClass]}`}>
          {displaySymbol(info.symbol)}
        </span>
        <span className="min-w-0 flex-1 truncate text-tv-muted">{info.name || '—'}</span>
        {meta && <span className="hidden shrink-0 text-[11px] text-tv-muted sm:inline">{meta}</span>}
        <button
          type="button"
          title={inList ? 'Remove from watchlist' : 'Add to watchlist'}
          onClick={(e) => {
            e.stopPropagation();
            toggleWatchlist(info.symbol);
          }}
          className={`shrink-0 rounded p-1 hover:bg-tv-border ${inList ? 'text-tv-crypto' : 'text-tv-muted hover:text-tv-text'}`}
        >
          <Star size={14} fill={inList ? 'currentColor' : 'none'} />
        </button>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center bg-black/55 px-4 pt-[7vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeSearch();
      }}
    >
      <div className="flex max-h-[80vh] w-[680px] max-w-full flex-col overflow-hidden rounded-lg border border-tv-border bg-tv-panel shadow-[0_24px_64px_rgba(0,0,0,0.55)]">
        <div className="flex items-center gap-2 border-b border-tv-border px-3">
          <Search size={16} className="shrink-0 text-tv-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search symbols — AAPL, BTCUSD, EURUSD, SPY…"
            spellCheck={false}
            autoComplete="off"
            className="h-12 flex-1 bg-transparent text-[15px] text-tv-text placeholder:text-tv-muted focus:outline-none"
          />
          {loading && <span className="text-[11px] text-tv-muted">searching…</span>}
          {query && (
            <button type="button" onClick={() => setQuery('')} className="rounded p-1 text-tv-muted hover:text-tv-text" title="Clear">
              <X size={15} />
            </button>
          )}
          <button type="button" onClick={closeSearch} className="rounded p-1 text-tv-muted hover:text-tv-text" title="Close (Esc)">
            <span className="rounded border border-tv-border px-1.5 text-[10px]">ESC</span>
          </button>
        </div>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto py-1">
          {!query.trim() ? (
            (Object.keys(POPULAR) as AssetClass[]).map((ac) => (
              <div key={ac} className="px-4 pb-2 pt-3">
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-tv-muted">
                  {assetClassLabel(ac)}
                  {ac === 'index' && <span className="ml-1.5 font-normal normal-case">· requires the Polygon Indices add-on</span>}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {POPULAR[ac].map((s) => (
                    <button
                      key={s.symbol}
                      type="button"
                      onClick={() => choose(s)}
                      className={`rounded-sm border border-tv-border bg-tv-bg px-2 py-1 text-[12px] font-medium hover:bg-tv-panel-2 hover:border-tv-muted ${ASSET_CLASS_COLORS[ac]}`}
                      title={s.name}
                    >
                      {displaySymbol(s.symbol)}
                    </button>
                  ))}
                </div>
              </div>
            ))
          ) : items.length ? (
            items.map((info, i) => renderRow(info, i))
          ) : (
            <div className="px-4 py-8 text-center text-[13px] text-tv-muted">
              {loading ? 'Searching Polygon…' : `No symbols match “${query.trim()}”.`}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-tv-border px-4 py-2 text-[11px] text-tv-muted">
          <span>↑↓ navigate · Enter open · Esc close</span>
          <span>Opens on {displaySymbol(activePane.symbol)} chart</span>
        </div>
      </div>
    </div>
  );
}
