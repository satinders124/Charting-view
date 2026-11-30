'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { useTerminal } from './terminal-store';
import { useQuotes } from '@/lib/useQuotes';
import { ASSET_CLASS_HEX, classifySymbol, displaySymbol, infoFor, pricePrecisionFor } from '@/lib/symbols';
import { formatPct, formatPrice } from '@/lib/format';

function IconBtn({ title, onClick, children }: { title: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="rounded p-1 text-tv-muted hover:bg-tv-panel-2 hover:text-tv-text"
    >
      {children}
    </button>
  );
}

export default function Watchlist() {
  const { watchlist, removeFromWatchlist, openSearch, setSymbolForPane, activePaneId, activePane } = useTerminal();
  // A 240px panel on a 390px phone leaves no room for the chart, so start collapsed there.
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    if (mq.matches) setCollapsed(true);
    const onChange = (e: MediaQueryListEvent) => setCollapsed(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const [hovered, setHovered] = useState<string | null>(null);
  const quotes = useQuotes(watchlist);

  if (collapsed) {
    return (
      <aside className="flex w-9 shrink-0 flex-col items-center border-r border-tv-border bg-tv-panel py-2">
        <IconBtn title="Show watchlist" onClick={() => setCollapsed(false)}>
          <ChevronRight size={16} />
        </IconBtn>
      </aside>
    );
  }

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-tv-border bg-tv-panel max-lg:hidden">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-tv-border pl-3 pr-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-tv-muted">Watchlist</span>
        <div className="flex items-center">
          <IconBtn title="Add symbol (Ctrl+K)" onClick={() => openSearch()}>
            <Plus size={15} />
          </IconBtn>
          <IconBtn title="Collapse watchlist" onClick={() => setCollapsed(true)}>
            <ChevronLeft size={15} />
          </IconBtn>
        </div>
      </div>

      <div className="grid shrink-0 grid-cols-[1fr_auto_3.75rem] items-center gap-x-3 border-b border-tv-border/60 px-3 py-1 text-[11px] text-tv-muted">
        <span>Symbol</span>
        <span className="text-right">Last</span>
        <span className="text-right">Chg%</span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-0.5">
        {watchlist.length === 0 && (
          <div className="px-3 py-8 text-center text-[12px] text-tv-muted">
            Your watchlist is empty.
            <br />
            <button type="button" onClick={() => openSearch()} className="mt-2 text-tv-accent hover:underline">
              Add a symbol →
            </button>
          </div>
        )}

        {watchlist.map((symbol) => {
          const ac = classifySymbol(symbol);
          const quote = quotes[symbol];
          const price = quote?.price ?? null;
          const precision = price != null ? pricePrecisionFor(price, ac) : 2;
          const quoteAgeMs = quote ? Math.max(0, Date.now() - quote.updatedAt) : null;
          const quoteStale = quoteAgeMs != null && quoteAgeMs > 5 * 60_000;
          const quoteTitle = quote
            ? `Last quote fetched ${new Date(quote.updatedAt).toLocaleTimeString()}${quoteStale ? ' · showing cached value while refresh retries' : ''}`
            : 'Waiting for first quote; it may take a little while when the plan request budget is busy.';
          const up = (quote?.changePct ?? 0) >= 0;
          const current = activePane.symbol === symbol;
          return (
            <div
              key={symbol}
              role="button"
              tabIndex={0}
              title={`Open ${displaySymbol(symbol)} on the active chart`}
              onClick={() => setSymbolForPane(activePaneId, infoFor(symbol))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') setSymbolForPane(activePaneId, infoFor(symbol));
              }}
              onMouseEnter={() => setHovered(symbol)}
              onMouseLeave={() => setHovered(null)}
              className={`grid cursor-pointer grid-cols-[1fr_auto_3.75rem] items-center gap-x-3 px-3 py-1.5 text-[12.5px] hover:bg-tv-panel-2 ${
                current ? 'bg-tv-panel-2/60' : ''
              }`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: ASSET_CLASS_HEX[ac] }} />
                <span className="truncate font-medium">{displaySymbol(symbol)}</span>
              </span>
              <span title={quoteTitle} className={`text-right tabular-nums ${quoteStale ? 'text-tv-muted' : ''}`}>
                {formatPrice(price, precision)}
              </span>
              <span className={`flex items-center justify-end gap-1 text-right tabular-nums ${up ? 'text-tv-up' : 'text-tv-down'}`}>
                {formatPct(quote?.changePct)}
                {hovered === symbol ? (
                  <button
                    type="button"
                    title="Remove from watchlist"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeFromWatchlist(symbol);
                    }}
                    className="text-tv-muted hover:text-tv-down"
                  >
                    <X size={13} />
                  </button>
                ) : (
                  <span className="w-[13px]" />
                )}
              </span>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => openSearch()}
        className="flex shrink-0 items-center gap-2 border-t border-tv-border px-3 py-2 text-[12px] text-tv-muted hover:bg-tv-panel-2 hover:text-tv-text"
      >
        <Plus size={14} /> Add symbol
      </button>
    </aside>
  );
}
