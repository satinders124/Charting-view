'use client';

import { useEffect, useState } from 'react';
import type { AssetClass, Quote } from './types';
import { classifySymbol } from './symbols';
import { polygonFetch } from './polygonFetch';
import { getRateLimits } from './rateBudget';
import { classForAsset, isUnlimited, type RateLimits } from './rateLimits';
import { fromDate, toDate } from './timeframes';

type Outcome = 'ok' | 'skip' | 'limited' | 'unavailable';

const QUOTE_CACHE_KEY = 'pv:quotes:v1';
const QUOTE_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60_000;

function readQuoteCache(symbols?: string[]): Record<string, Quote> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(QUOTE_CACHE_KEY);
    if (!raw) return {};
    const saved = JSON.parse(raw) as Record<string, Quote>;
    const allowed = symbols ? new Set(symbols) : null;
    const out: Record<string, Quote> = {};
    for (const [symbol, quote] of Object.entries(saved)) {
      if (allowed && !allowed.has(symbol)) continue;
      if (!quote || !Number.isFinite(quote.price) || !Number.isFinite(quote.updatedAt)) continue;
      if (Date.now() - quote.updatedAt > QUOTE_CACHE_MAX_AGE_MS) continue;
      out[symbol] = quote;
    }
    return out;
  } catch {
    return {};
  }
}

function persistQuote(symbol: string, quote: Quote): void {
  if (typeof window === 'undefined') return;
  try {
    const saved = readQuoteCache();
    saved[symbol] = quote;
    window.localStorage.setItem(QUOTE_CACHE_KEY, JSON.stringify(saved));
  } catch {
    // Storage can be disabled or full; live quotes still work for this session.
  }
}

/** Markets whose single-ticker snapshot endpoint prices a symbol in real time (paid plans only). */
const SNAPSHOT_MARKETS: readonly AssetClass[] = ['crypto', 'forex'];
const SNAPSHOT_RECHECK_MS = 10 * 60_000;
/** When the plan turned out not to include snapshots (HTTP 403), don't re-probe for a while. */
const snapshotUnavailableUntil: Partial<Record<AssetClass, number>> = {};

/** Per-ticker fields of /v2/snapshot/locale/global/markets/{crypto|forex}/tickers. */
interface SnapshotFields {
  lastTrade?: { p?: number } | null;
  lastQuote?: { a?: number; b?: number } | null;
  day?: { c?: number } | null;
  prevDay?: { c?: number } | null;
  todaysChange?: number | null;
  todaysChangePerc?: number | null;
}

/**
 * The single-ticker endpoint wraps the fields as `{ status, ticker: {...} }`; entries of the
 * all-tickers list are flat. `unwrap` accepts both.
 */
interface SnapshotResponse extends SnapshotFields {
  status?: string;
  ticker?: string | SnapshotFields | null;
}

interface AggsResponse {
  results?: { c: number }[];
}

function unwrap(res: SnapshotResponse | undefined): SnapshotFields | null {
  if (!res) return null;
  const inner = res.ticker;
  if (inner && typeof inner === 'object') return inner;
  return res.ticker ? res : null;
}

function quoteFromSnapshot(t: SnapshotFields | null): Quote | null {
  if (!t) return null;
  const quote = t.lastQuote;
  const mid = quote && quote.a && quote.b ? (quote.a + quote.b) / 2 : null;
  const price = t.lastTrade?.p ?? mid ?? t.day?.c ?? t.prevDay?.c ?? null;
  if (price == null) return null;
  const prevClose = t.prevDay?.c ?? null;
  const change = typeof t.todaysChange === 'number' ? t.todaysChange : prevClose != null ? price - prevClose : null;
  const changePct =
    typeof t.todaysChangePerc === 'number'
      ? t.todaysChangePerc
      : prevClose && change != null
        ? (change / prevClose) * 100
        : null;
  return { price, change, changePct, updatedAt: Date.now() };
}

function quoteFromAggs(rows: { c: number }[] | undefined): Quote | null {
  const last = rows?.[rows.length - 1];
  const prev = rows?.[rows.length - 2];
  if (!last) return null;
  return {
    price: last.c,
    change: prev ? last.c - prev.c : null,
    changePct: prev && prev.c ? (last.c / prev.c - 1) * 100 : null,
    updatedAt: Date.now(),
  };
}

/** Polling interval for a group: fast when the class is unlimited, frugal on the free tier. */
function intervalFor(count: number, limit: number, limited: boolean): number {
  const base = isUnlimited(limit) ? Math.max(10_000, count * 1_000) : Math.max(60_000, count * 24_000);
  return limited ? base * 2 : base;
}

/**
 * Last price + daily change for the watchlist.
 *
 * Symbols are grouped by asset class and each group polls on its own schedule, because Polygon
 * meters classes separately: unlimited crypto/forex quotes (single-ticker snapshots, real-time)
 * never wait behind the free-tier stocks budget, which prices rows from daily aggregates one at a
 * time with background priority so chart loads win. When snapshots are not entitled (403) the
 * group falls back to aggregates for the next while.
 */
export function useQuotes(symbols: string[]): Record<string, Quote> {
  // Keep the server and first client render identical; the cache hydrates in the effect below.
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const key = symbols.join(',');

  useEffect(() => {
    const list = key ? key.split(',') : [];
    if (!list.length) {
      setQuotes({});
      return;
    }
    // Show the last successful quote immediately; failed/queued refreshes must not blank the row.
    setQuotes((current) => ({ ...current, ...readQuoteCache(list) }));

    let cancelled = false;
    const timers = new Set<ReturnType<typeof setTimeout>>();

    const groups = new Map<AssetClass, string[]>();
    const groupCursors = new Map<AssetClass, number>();
    for (const symbol of list) {
      const ac = classifySymbol(symbol);
      const group = groups.get(ac);
      if (group) group.push(symbol);
      else groups.set(ac, [symbol]);
    }

    const apply = (symbol: string, quote: Quote | null) => {
      if (!quote || cancelled) return;
      setQuotes((prev) => ({ ...prev, [symbol]: quote }));
      persistQuote(symbol, quote);
    };

    const aggsUrl = (symbol: string) =>
      `/api/polygon/v2/aggs/ticker/${encodeURIComponent(symbol)}` +
      `/range/1/day/${fromDate(10)}/${toDate()}?sort=asc&limit=10&_ttl=45`;

    const fetchAggs = async (symbol: string, background: boolean): Promise<Outcome> => {
      try {
        const res = await polygonFetch(aggsUrl(symbol), { background });
        if (res.status === 429) return 'limited';
        if (!res.ok) return 'skip';
        const data = (await res.json()) as AggsResponse;
        apply(symbol, quoteFromAggs(data.results));
        return 'ok';
      } catch {
        return 'skip';
      }
    };

    const fetchSnapshot = async (ac: AssetClass, symbol: string, background: boolean): Promise<Outcome> => {
      const until = snapshotUnavailableUntil[ac] ?? 0;
      if (Date.now() < until) return 'unavailable';
      const market = ac === 'crypto' ? 'crypto' : 'forex';
      try {
        const res = await polygonFetch(
          `/api/polygon/v2/snapshot/locale/global/markets/${market}/tickers/${encodeURIComponent(symbol)}?_ttl=10`,
          { background },
        );
        if (res.status === 403 || res.status === 404) {
          snapshotUnavailableUntil[ac] = Date.now() + SNAPSHOT_RECHECK_MS;
          return 'unavailable';
        }
        if (res.status === 429) return 'limited';
        if (!res.ok) return 'skip';
        const data = (await res.json()) as SnapshotResponse;
        if (data.status && data.status !== 'OK') return 'skip';
        apply(symbol, quoteFromSnapshot(unwrap(data)));
        return 'ok';
      } catch {
        return 'skip';
      }
    };

    const schedule = (ac: AssetClass, syms: string[], limits: RateLimits, ms: number) => {
      if (cancelled) return;
      const handle = setTimeout(() => {
        timers.delete(handle);
        void runGroup(ac, syms, limits);
      }, ms);
      timers.add(handle);
    };

    const runGroup = async (ac: AssetClass, syms: string[], limits: RateLimits) => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        schedule(ac, syms, limits, 30_000);
        return;
      }
      const cls = classForAsset(ac);
      const limit = limits[cls];
      // Watchlist quotes are background work on every plan. Priority is a *client channel*
      // decision, not an upstream-meter one: `polygonFetch` reserves slots for foreground work
      // (charts, search) and lets background work occupy only BACKGROUND_SLOTS. Deriving this
      // from the asset class meter meant an unlimited (paid) crypto/forex class was queued as
      // foreground, so quote polling competed 1:1 with chart loads and symbol search.
      const background = true;
      // Never enqueue more requests in one pass than the plan permits per minute. Rotate the batch
      // so a long watchlist gets serviced fairly instead of repeatedly timing out at the tail.
      const batchSize = isUnlimited(limit) ? syms.length : Math.max(1, Math.min(syms.length, Math.floor(limit)));
      const cursor = groupCursors.get(ac) ?? 0;
      const batch = Array.from({ length: Math.min(batchSize, syms.length) }, (_, i) => syms[(cursor + i) % syms.length]);
      groupCursors.set(ac, (cursor + batch.length) % syms.length);
      let limited = false;
      let useSnapshot = SNAPSHOT_MARKETS.includes(ac);
      for (const symbol of batch) {
        if (cancelled) return;
        let outcome: Outcome;
        if (useSnapshot) {
          outcome = await fetchSnapshot(ac, symbol, background);
          if (outcome === 'unavailable') {
            useSnapshot = false;
            outcome = await fetchAggs(symbol, background);
          }
        } else {
          outcome = await fetchAggs(symbol, background);
        }
        if (outcome === 'limited') limited = true;
      }
      // If a long watchlist was split to fit the budget, continue the next small batch soon; the
      // server governor will wait for the next legal slot. Only the final batch takes the full poll pause.
      const morePending = batch.length < syms.length;
      schedule(ac, syms, limits, morePending ? 5_000 : intervalFor(batch.length, limit, limited));
    };

    void (async () => {
      const limits = await getRateLimits();
      if (cancelled) return;
      for (const [ac, syms] of groups) void runGroup(ac, syms, limits);
    })();

    return () => {
      cancelled = true;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    };
  }, [key]);

  return quotes;
}
