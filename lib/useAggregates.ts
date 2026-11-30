'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { UTCTimestamp } from 'lightweight-charts';
import type { AssetClass, Candle, Timeframe } from './types';
import { polygonFetch } from './polygonFetch';
import { useRateLimits } from './rateBudget';
import { isUnlimited } from './rateLimits';
import { assetClassLabel } from './symbols';
import { marketStatus } from './timeframes';
import { brisbaneGold4hBucketStart, fromDate, getTimeframe, isoDate, nextMonthStart, refreshIntervalMs, tfSeconds, toDate } from './timeframes';
import { useLiveStream, type LiveTick, type StreamStatus } from './useLiveStream';

export type AggStatus = 'idle' | 'loading' | 'refreshing' | 'ready' | 'error';

export interface AggState {
  key: string;
  candles: Candle[];
  status: AggStatus;
  error: string | null;
  updatedAt: number | null;
}

interface PolygonAgg {
  t: number | null;
  o: number | null;
  h: number | null;
  l: number | null;
  c: number | null;
  v?: number | null;
}

interface PolygonAggsResponse {
  status?: string;
  results?: PolygonAgg[];
  resultsCount?: number;
  error?: string;
  message?: string;
}

const EMPTY: AggState = { key: '', candles: [], status: 'idle', error: null, updatedAt: null };

/** How many charts are currently polling — lets each one budget its share of the rate limit. */
let liveCharts = 0;
function registerChart() {
  liveCharts += 1;
  return () => {
    liveCharts = Math.max(0, liveCharts - 1);
  };
}

/**
 * Polling interval for a chart: market-aware base, stretched on plans with a small rate budget.
 * While a live stream is connected, polling only reconciles the bars, so it relaxes to ≥ 60 s.
 */
export function chartRefreshMs(timeframe: Timeframe, assetClass: AssetClass, budgetFactor: number, streaming = false): number {
  const base = refreshIntervalMs(timeframe, assetClass);
  if (streaming) return Math.max(base, 60_000);
  return Math.round(base * budgetFactor);
}

const DAY = 86_400;

/**
 * Folds a streamed trade into the candle list: updates the current bar's high/low/close (and volume
 * for stream-created bars) or appends a new bar. Intraday bars are UTC-aligned like Polygon's; daily+
 * bars are kept on the REST bars' own alignment (the next regular refresh replaces everything with
 * authoritative data).
 */
function mergeTick(candles: Candle[], tick: LiveTick, timeframe: Timeframe, brisbaneGold4h = false): Candle[] | null {
  if (!candles.length) return null;
  const last = candles[candles.length - 1];
  const lastT = last.time as number;
  const sec = tfSeconds(timeframe);
  let barTime: number;
  let isNew = false;
  if (sec < DAY) {
    barTime = timeframe === '4h' && brisbaneGold4h
      ? brisbaneGold4hBucketStart(tick.time)
      : Math.floor(tick.time / sec) * sec;
    if (barTime > lastT) isNew = true;
    else if (barTime < lastT) return null;
  } else {
    const span = timeframe === '1M' ? nextMonthStart(lastT) - lastT : sec;
    if (tick.time >= lastT && tick.time < lastT + span) barTime = lastT;
    else if (tick.time >= lastT + span) {
      barTime = lastT + span;
      isNew = true;
    } else return null;
  }
  const high = Math.max(tick.open, tick.high, tick.price);
  const low = Math.min(tick.open, tick.low, tick.price);
  if (!isNew) {
    const next = candles.slice();
    const i = next.length - 1;
    const l = next[i];
    // Volume of a REST-sourced bar is already complete for that bar; only stream-created bars add up.
    const volume = l.streamed ? (l.volume ?? 0) + tick.volume : l.volume;
    next[i] = { ...l, high: Math.max(l.high, high), low: Math.min(l.low, low), close: tick.price, volume };
    return next;
  }
  return [
    ...candles,
    { time: barTime as UTCTimestamp, open: tick.open, high, low, close: tick.price, volume: tick.volume, streamed: true },
  ];
}

/** Rebuild XAUUSD 4h OHLCV from 1h bars so boundaries follow Brisbane's 09:00 market reopen. */
function aggregateBrisbaneGold4h(hourly: Candle[]): Candle[] {
  const buckets = new Map<number, Candle>();
  for (const candle of hourly) {
    const start = brisbaneGold4hBucketStart(candle.time as number);
    const current = buckets.get(start);
    if (!current) {
      buckets.set(start, { ...candle, time: start as UTCTimestamp, streamed: undefined });
      continue;
    }
    buckets.set(start, {
      ...current,
      high: Math.max(current.high, candle.high),
      low: Math.min(current.low, candle.low),
      close: candle.close,
      volume: current.volume == null && candle.volume == null ? undefined : (current.volume ?? 0) + (candle.volume ?? 0),
    });
  }
  return [...buckets.values()].sort((a, b) => (a.time as number) - (b.time as number));
}

function aggsUrlForRange(symbol: string, timeframe: Timeframe, from: string, to: string): string {
  const tf = getTimeframe(timeframe);
  return (
    `/api/polygon/v2/aggs/ticker/${encodeURIComponent(symbol)}` +
    `/range/${tf.multiplier}/${tf.timespan}/${from}/${to}?adjusted=true&sort=asc&limit=50000`
  );
}

export function buildAggsUrl(symbol: string, timeframe: Timeframe): string {
  const tf = getTimeframe(timeframe);
  return aggsUrlForRange(symbol, timeframe, fromDate(tf.lookbackDays), toDate());
}

/**
 * Polygon's `limit` on aggregates caps the *base* minute aggregates scanned, not just returned bars.
 * For 1h/4h candles, a 500-day request silently returns only the oldest ~200 results. Split hour
 * history into safe 28-day windows (under 50k base minutes) so unlimited FX/crypto charts get the full
 * lookback instead of a few weeks of bars.
 */
export function buildAggsUrls(symbol: string, timeframe: Timeframe, chunkHours = false, lookbackDays = getTimeframe(timeframe).lookbackDays): string[] {
  const tf = getTimeframe(timeframe);
  if (!chunkHours || tf.timespan !== 'hour') return [aggsUrlForRange(symbol, timeframe, fromDate(lookbackDays), toDate())];

  const endDate = toDate();
  const end = new Date(`${endDate}T00:00:00Z`);
  let cursor = new Date(`${fromDate(lookbackDays)}T00:00:00Z`);
  const urls: string[] = [];
  while (cursor <= end) {
    const chunkEnd = new Date(cursor);
    chunkEnd.setUTCDate(chunkEnd.getUTCDate() + 27);
    if (chunkEnd > end) chunkEnd.setTime(end.getTime());
    const from = cursor.toISOString().slice(0, 10);
    const to = chunkEnd.toISOString().slice(0, 10);
    urls.push(aggsUrlForRange(symbol, timeframe, from, to));
    cursor = new Date(chunkEnd);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return urls;
}

/**
 * Live-refresh request: the last few seconds of 1-second aggregates. Polygon publishes these in
 * near real time (~2–3 s), while minute bars only appear *after* the minute closes — so the
 * forming candle on any timeframe is built from these second-bars instead of waiting for the bar.
 * `_ttl=5` asks the proxy for its shortest cache (its floor), enough to dedupe bursts.
 */
export function buildLiveUrl(symbol: string, windowSec = 30): string {
  const to = Math.floor(Date.now() / 1000);
  return (
    `/api/polygon/v2/aggs/ticker/${encodeURIComponent(symbol)}` +
    `/range/1/second/${to - windowSec - 5}/${to}?adjusted=true&sort=asc&limit=64&_ttl=5`
  );
}

/** How often the active chart pulls the latest bars when it can afford to (unlimited plan, open market). */
const LIVE_REFRESH_MS = 4_000;

function describeError(status: number, data: PolygonAggsResponse | null, assetClass: AssetClass): string {
  if (status === 429) return 'Polygon rate limit reached — the chart keeps retrying automatically.';
  if (status === 403) {
    const msg = data?.message ?? data?.error ?? '';
    if (/entitled|upgrade/i.test(msg)) {
      return `Your Polygon plan does not include ${assetClassLabel(assetClass)} data for this symbol.`;
    }
    return `Polygon rejected the request${msg ? `: ${msg}` : '.'}`;
  }
  if (status === 404) return 'Polygon has no data for this symbol.';
  if (status >= 500) return 'Polygon is having problems right now — try again shortly.';
  return data?.error ?? data?.message ?? `Polygon request failed (HTTP ${status}).`;
}

function toCandles(results: PolygonAgg[] | undefined): Candle[] {
  const out: Candle[] = [];
  const seen = new Set<number>();
  for (const r of results ?? []) {
    if (r.t == null || r.o == null || r.h == null || r.l == null || r.c == null) continue;
    const t = Math.floor(r.t / 1000);
    if (seen.has(t)) continue;
    seen.add(t);
    out.push({ time: t as UTCTimestamp, open: r.o, high: r.h, low: r.l, close: r.c, volume: r.v ?? undefined });
  }
  out.sort((a, b) => (a.time as number) - (b.time as number));
  return out;
}

/**
 * Loads OHLCV aggregates for a symbol/timeframe through the server proxy and
 * keeps them fresh with market-aware polling.
 */
export function useAggregates(symbol: string, timeframe: Timeframe, assetClass: AssetClass) {
  const key = `${symbol}:${timeframe}`;
  const brisbaneGold4h = symbol === 'C:XAUUSD' && timeframe === '4h';
  const [state, setState] = useState<AggState>(EMPTY);
  const [attempt, setAttempt] = useState(0);
  const [streaming, setStreaming] = useState<StreamStatus>('off');
  const reqId = useRef(0);
  /** Newest second-bar (Unix sec) already folded in by the live refresh, per chart key. */
  const liveCursor = useRef<{ key: string; sec: number } | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  // Each chart slows its polling by the budget of *its* asset class (crypto/forex may be unlimited).
  const { factorFor, limitFor } = useRateLimits();
  const budgetFactor = factorFor(assetClass);
  const assetBudgetLimit = limitFor(assetClass);
  // Unlimited plans are entitled to Polygon's WebSocket stream → tick-level candle updates.
  const liveEnabled = isUnlimited(assetBudgetLimit);

  useLiveStream(symbol, assetClass, liveEnabled, {
    onStatus: setStreaming,
    onTick: (tick) =>
      setState((s) => {
        if (s.key !== key || !s.candles.length || s.status === 'error') return s;
        const candles = mergeTick(s.candles, tick, timeframe, brisbaneGold4h);
        return candles ? { ...s, candles, status: 'ready', updatedAt: Date.now() } : s;
      }),
  });

  // Register this chart as a poller for budgeting purposes.
  useEffect(() => registerChart(), []);

  const load = useCallback(
    async (mode: 'initial' | 'refresh') => {
      const id = ++reqId.current;
      if (mode === 'initial') {
        setState({ key, candles: [], status: 'loading', error: null, updatedAt: null });
      } else {
        setState((s) => (s.key === key && s.status === 'ready' ? { ...s, status: 'refreshing' } : s));
      }

      try {
        const chunkHours = isUnlimited(assetBudgetLimit) && (assetClass === 'forex' || assetClass === 'crypto');
        const sourceTimeframe: Timeframe = brisbaneGold4h ? '1h' : timeframe;
        const urls = brisbaneGold4h
          ? buildAggsUrls(symbol, sourceTimeframe, chunkHours, getTimeframe('4h').lookbackDays)
          : buildAggsUrls(symbol, sourceTimeframe, chunkHours);
        const parts = await Promise.all(
          urls.map(async (url) => {
            try {
              const res = await polygonFetch(url);
              const data: PolygonAggsResponse | null = await res.json().catch(() => null);
              return { res, data };
            } catch {
              return { res: null, data: null };
            }
          }),
        );
        if (id !== reqId.current) return;

        const valid = parts.filter(({ res, data }) => {
          const badStatus = data?.status && data.status !== 'OK' && data.status !== 'DELAYED';
          return !!res?.ok && !badStatus;
        });
        if (!valid.length) {
          const failed = parts.find(({ res, data }) => {
            const badStatus = data?.status && data.status !== 'OK' && data.status !== 'DELAYED';
            return !res?.ok || !!badStatus;
          });
          const status = failed?.res?.status ?? 502;
          const data = failed?.data ?? null;
          // A rate-limited background refresh keeps the bars we already have; the next poll recovers.
          if (status === 429 && mode === 'refresh' && stateRef.current.key === key && stateRef.current.candles.length) {
            setState((s) => (s.key === key ? { ...s, status: 'ready' } : s));
            return;
          }
          setState((s) => ({
            key,
            candles: s.key === key ? s.candles : [],
            status: 'error',
            error: describeError(status, data, assetClass),
            updatedAt: s.key === key ? s.updatedAt : null,
          }));
          return;
        }

        const fetched = toCandles(valid.flatMap(({ data }) => data?.results ?? []));
        const fresh = brisbaneGold4h ? aggregateBrisbaneGold4h(fetched) : fetched;
        setState((s) => {
          // Keep the live-built forming bars that REST (which lags by a whole bar) doesn't know yet,
          // so a background reconcile never makes the chart visibly snap backwards.
          const base = fresh.length ? (fresh[fresh.length - 1].time as number) : -1;
          const extra = s.key === key ? s.candles.filter((c) => c.streamed && (c.time as number) > base) : [];
          return {
            key,
            candles: extra.length ? [...fresh, ...extra] : fresh,
            status: 'ready',
            error: null,
            updatedAt: Date.now(),
          };
        });
      } catch (err) {
        if (id !== reqId.current) return;
        setState((s) => ({
          key,
          candles: s.key === key ? s.candles : [],
          status: 'error',
          error: err instanceof Error ? err.message : 'Network error while contacting the Polygon proxy.',
          updatedAt: null,
        }));
      }
    },
    [symbol, timeframe, assetClass, key, assetBudgetLimit],
  );

  // Initial load (and manual retries).
  useEffect(() => {
    load('initial');
  }, [load, attempt]);

  // Fast live refresh: when the plan allows unlimited requests for this asset class and the market
  // is open, pull just the newest bars every few seconds so the current candle moves like a live
  // chart (Polygon WebSocket trades are folded in on top whenever the stream is connected).
  const liveFast = liveEnabled && marketStatus(assetClass) === 'open';
  const loadLive = useCallback(async () => {
    const s = stateRef.current;
    if (s.key !== key || !s.candles.length || s.status === 'error') return;
    try {
      const res = await polygonFetch(buildLiveUrl(symbol));
      if (!res.ok) return;
      const data: PolygonAggsResponse | null = await res.json().catch(() => null);
      if (!data || (data.status && data.status !== 'OK' && data.status !== 'DELAYED')) return;
      const ticks = toCandles(data.results);
      if (!ticks.length) return;
      setState((cur) => {
        if (cur.key !== key || !cur.candles.length || cur.status === 'error') return cur;
        // Fold only second-bars newer than the last one already applied (each poll overlaps the last).
        const cursorSec = liveCursor.current?.key === key ? liveCursor.current.sec : -1;
        let candles = cur.candles;
        let newest = cursorSec;
        for (const t of ticks) {
          const sec = t.time as number;
          if (sec <= cursorSec) continue;
          const next = mergeTick(candles, { time: sec, open: t.open, high: t.high, low: t.low, price: t.close, volume: t.volume ?? 0 }, timeframe, brisbaneGold4h);
          if (next) candles = next;
          if (sec > newest) newest = sec;
        }
        if (candles === cur.candles && newest === cursorSec) return cur;
        liveCursor.current = { key, sec: newest };
        return { ...cur, candles, status: 'ready', updatedAt: Date.now() };
      });
    } catch {
      /* transient; next cycle retries */
    }
  }, [key, symbol, timeframe]);

  useEffect(() => {
    if (!liveFast) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void loadLive();
      timer = setTimeout(tick, LIVE_REFRESH_MS);
    };
    timer = setTimeout(tick, LIVE_REFRESH_MS);
    return () => clearTimeout(timer);
  }, [liveFast, loadLive]);

  // Market-aware polling that reconciles the whole history, scaled by the Polygon plan's rate budget.
  // The interval is re-evaluated after every cycle so a chart opened before the bell speeds up once
  // the market opens; while a fast live refresh (REST or stream) is running it only needs to run
  // occasionally to repair any drift.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        if (typeof document !== 'undefined' && document.visibilityState !== 'hidden') void load('refresh');
        schedule();
      }, chartRefreshMs(timeframe, assetClass, budgetFactor, streaming === 'live' || liveFast));
    };
    schedule();
    return () => clearTimeout(timer);
  }, [load, timeframe, assetClass, budgetFactor, streaming === 'live', liveFast]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);

  // Never show the previous symbol's bars under the new symbol while loading.
  if (state.key !== key) {
    return { ...EMPTY, key, status: 'loading' as AggStatus, retry, streaming };
  }
  return { ...state, retry, streaming };
}
