/**
 * Demo market-data engine.
 *
 * Serves the subset of the Polygon REST API that PolyView actually calls, with **simulated**
 * prices, so the terminal runs with zero configuration and no API key:
 *
 *   GET /v2/aggs/ticker/:ticker/range/:mult/:timespan/:from/:to   OHLCV bars (second → month)
 *   GET /v3/reference/tickers                                     symbol search
 *   GET /v3/reference/tickers/:ticker                             company / instrument profile
 *   GET /v2/snapshot/locale/global/markets/:market/tickers/:ticker  last price + daily change
 *
 * Design notes
 * - Deterministic: every value is derived from a seeded PRNG keyed by the ticker, so reloading the
 *   page, switching timeframes or opening a second pane always shows the *same* market.
 * - Self-consistent: intraday bars are generated from the daily bar of that session (open, high,
 *   low, close are respected), so a 5m chart aggregates exactly into the daily candle you see.
 * - Cheap: bars are generated directly at the requested resolution (never by expanding a whole
 *   session into minutes), so a 500-day 1h request costs the same as a 5-day 1m request.
 * - "Live": second-resolution prices follow a smooth deterministic function of wall-clock time, so
 *   overlapping poll windows agree with each other and the forming candle actually moves.
 */

import type { AssetClass } from '../types';

const DAY = 86_400;
const MAX_HISTORY_DAYS = 8_200; // ≈ 22 years: enough for the 1M (8000-day) lookback
const SOURCE = 'demo';

// ---------------------------------------------------------------------------------------------
// Deterministic randomness
// ---------------------------------------------------------------------------------------------

function hash32(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal from a seed (sum of uniforms, Box–Muller-free and plenty for chart noise). */
function gauss(seed: number): number {
  const r = rng(seed);
  let sum = 0;
  for (let i = 0; i < 6; i++) sum += r();
  return (sum - 3) / 0.7071;
}

// ---------------------------------------------------------------------------------------------
// Instrument profiles
// ---------------------------------------------------------------------------------------------

interface Profile {
  price: number;
  /** Annualised volatility. */
  vol: number;
  /** Annualised drift (kept modest so charts look like markets, not memes). */
  drift: number;
  /** Typical session volume (0 = the class has no volume, e.g. spot FX on Polygon). */
  volume: number;
}

const CLASS_DEFAULTS: Record<AssetClass, Profile> = {
  stock: { price: 120, vol: 0.34, drift: 0.09, volume: 12e6 },
  index: { price: 4_500, vol: 0.17, drift: 0.08, volume: 0 },
  crypto: { price: 250, vol: 0.72, drift: 0.22, volume: 4e5 },
  forex: { price: 1.1, vol: 0.085, drift: 0, volume: 0 },
};

/** Real-ish anchors for the bundled universe; anything else is derived from its ticker hash. */
const ANCHORS: Record<string, [price: number, vol?: number, volume?: number]> = {
  AAPL: [358, 0.28, 48e6],
  MSFT: [492, 0.25, 21e6],
  NVDA: [151, 0.5, 190e6],
  TSLA: [401, 0.55, 78e6],
  AMZN: [241, 0.3, 42e6],
  GOOGL: [329, 0.29, 27e6],
  META: [702, 0.32, 12e6],
  AMD: [209, 0.48, 55e6],
  NFLX: [1_102, 0.36, 3.1e6],
  SPY: [641, 0.14, 61e6],
  QQQ: [588, 0.19, 42e6],
  IWM: [252, 0.22, 29e6],
  'I:SPX': [6_812, 0.13, 0],
  'I:NDX': [25_140, 0.18, 0],
  'I:DJI': [48_320, 0.12, 0],
  'I:RUT': [2_512, 0.2, 0],
  'I:VIX': [16.4, 0.85, 0],
  'X:BTCUSD': [94_800, 0.62, 2.4e4],
  'X:ETHUSD': [3_180, 0.75, 2.1e5],
  'X:SOLUSD': [181, 0.95, 6.9e5],
  'X:XRPUSD': [2.12, 0.9, 4.1e7],
  'X:DOGEUSD': [0.224, 1.1, 9.2e8],
  'X:ADAUSD': [0.883, 0.95, 5.4e7],
  'X:AVAXUSD': [39.6, 1.0, 1.2e6],
  'X:LINKUSD': [21.9, 0.92, 1.8e6],
  'X:DOTUSD': [7.12, 0.98, 4.4e6],
  'X:LTCUSD': [118, 0.8, 2.6e5],
  'C:XAUUSD': [2_648, 0.17, 0],
  'C:EURUSD': [1.0914, 0.075, 0],
  'C:GBPUSD': [1.2712, 0.08, 0],
  'C:USDJPY': [155.73, 0.09, 0],
  'C:AUDUSD': [0.6612, 0.09, 0],
  'C:USDCAD': [1.3812, 0.065, 0],
  'C:USDCHF': [0.8821, 0.07, 0],
  'C:NZDUSD': [0.5912, 0.1, 0],
  'C:EURGBP': [0.8412, 0.055, 0],
  'C:EURJPY': [168.02, 0.085, 0],
  'C:GBPJPY': [196.88, 0.095, 0],
};

function assetClassOf(ticker: string): AssetClass {
  if (ticker.startsWith('X:')) return 'crypto';
  if (ticker.startsWith('C:')) return 'forex';
  if (ticker.startsWith('I:')) return 'index';
  return 'stock';
}

function profileFor(ticker: string): Profile {
  const ac = assetClassOf(ticker);
  const base = CLASS_DEFAULTS[ac];
  const anchor = ANCHORS[ticker.toUpperCase()];
  const seed = hash32(`${ticker}|profile`);
  const r = rng(seed);
  const price = anchor?.[0] ?? base.price * (0.4 + r() * 4);
  return {
    price,
    vol: anchor?.[1] ?? base.vol * (0.75 + r() * 0.6),
    drift: base.drift * (0.2 + r() * 1.6) - (ac === 'crypto' ? 0 : 0.02),
    volume: anchor?.[2] ?? (base.volume ? base.volume * (0.3 + r() * 2.4) : 0),
  };
}

// ---------------------------------------------------------------------------------------------
// Trading calendars (all boundaries in UTC seconds)
// ---------------------------------------------------------------------------------------------

interface Session {
  /** Session open (UTC seconds). */
  start: number;
  /** Session length in minutes. */
  minutes: number;
}

/** US cash equities / indices: Mon–Fri, 13:30–20:00 UTC (≈ 09:30–16:00 New York). */
function equitySession(dayStart: number): Session | null {
  const dow = new Date(dayStart * 1000).getUTCDay();
  if (dow === 0 || dow === 6) return null;
  return { start: dayStart + 13.5 * 3600, minutes: 390 };
}

/** Spot FX: closed Saturday, reopens Sunday 22:00 UTC, closes Friday 21:00 UTC. */
function forexSession(dayStart: number): Session | null {
  const dow = new Date(dayStart * 1000).getUTCDay();
  if (dow === 6) return null;
  if (dow === 0) return { start: dayStart + 22 * 3600, minutes: 120 };
  if (dow === 5) return { start: dayStart, minutes: 21 * 3600 / 60 };
  return { start: dayStart, minutes: 1_440 };
}

function sessionFor(ac: AssetClass, dayStart: number): Session | null {
  switch (ac) {
    case 'crypto':
      return { start: dayStart, minutes: 1_440 };
    case 'forex':
      return forexSession(dayStart);
    default:
      return equitySession(dayStart);
  }
}

// ---------------------------------------------------------------------------------------------
// Daily series
// ---------------------------------------------------------------------------------------------

export interface DemoBar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v?: number;
}

interface DailyCache {
  builtForDay: number;
  firstDay: number;
  bars: DemoBar[];
  /** Candle used for the still-forming session (rebuilt on demand). */
  profile: Profile;
  ac: AssetClass;
}

const dailyCache = new Map<string, DailyCache>();

function buildDaily(ticker: string): DailyCache {
  const profile = profileFor(ticker);
  const ac = assetClassOf(ticker);
  const todayStart = Math.floor(Date.now() / 1000 / DAY) * DAY;
  const firstDay = todayStart - MAX_HISTORY_DAYS * DAY;
  const seed = hash32(`${ticker}|daily|${SOURCE}`);
  const r = rng(seed);

  // Which days actually trade for this asset class.
  const days: number[] = [];
  for (let day = firstDay; day <= todayStart; day += DAY) {
    if (sessionFor(ac, day)) days.push(day);
  }
  if (!days.length) days.push(todayStart);

  // 1) Random walk of log-returns, then shift the whole path so *today* closes on the anchor price.
  //    Shifting (rather than compounding a drift from a guessed start) is what keeps a 22-year
  //    history realistic: BTC ends near its anchor instead of drifting to $400k.
  const yearFrac = ac === 'crypto' ? 365 : 252;
  const dailyVol = profile.vol / Math.sqrt(yearFrac);
  const cumulative: number[] = [0];
  for (let i = 0; i < days.length; i++) {
    cumulative.push(cumulative[i] + dailyVol * gauss(hash32(`${seed}|${days[i]}`)));
  }
  const last = cumulative.length - 1;
  // Brownian bridge: subtract the straight line between the two ends so the walk starts *and*
  // finishes at the anchor instead of drifting off to absurd prices over a 22-year history.
  // DAMP keeps long-run wander in check while leaving day-to-day volatility realistic.
  const DAMP = 0.85;
  const bridge = cumulative.map((c, i) => (c - (i / last) * cumulative[last]) * DAMP);
  // Mild trend across the whole history so charts trend rather than only wander.
  const tilt = Math.max(-0.7, Math.min(1.1, profile.drift * 3));
  const logEnd = Math.log(profile.price);

  const bars: DemoBar[] = [];
  let prevClose = Math.exp(logEnd + bridge[0] - tilt);

  for (let i = 0; i < days.length; i++) {
    const day = days[i];
    const walk = bridge[i];
    const close = Math.exp(logEnd + walk + tilt * (i / last - 1));
    const shock = Math.abs(walk - (bridge[i - 1] ?? walk));

    // Open: equities gap a little at the bell, 24h markets open where they closed.
    const gapScale = ac === 'stock' ? dailyVol * 0.22 : dailyVol * 0.03;
    const open = prevClose * (1 + gapScale * gauss(hash32(`${seed}|gap|${day}`)));

    const body = Math.abs(close - open);
    const wickScale = Math.max(body, close * dailyVol * 0.45);
    const high = Math.max(open, close) + wickScale * r() * 0.6;
    const low = Math.min(open, close) - wickScale * r() * 0.6;

    const volume = profile.volume
      ? Math.round(profile.volume * (0.45 + r() * 1.6) * (1 + Math.min(2.5, shock) * 0.6))
      : undefined;

    bars.push({
      t: day,
      o: round(open, profile.price),
      h: round(high, profile.price),
      l: round(Math.max(low, 1e-9), profile.price),
      c: round(close, profile.price),
      v: volume,
    });
    prevClose = close;
  }

  return { builtForDay: todayStart, firstDay, bars, profile, ac };
}

function dailySeries(ticker: string): DailyCache {
  const todayStart = Math.floor(Date.now() / 1000 / DAY) * DAY;
  const cached = dailyCache.get(ticker);
  if (cached && cached.builtForDay === todayStart) return cached;
  const built = buildDaily(ticker);
  dailyCache.set(ticker, built);
  if (dailyCache.size > 64) {
    const oldest = dailyCache.keys().next().value;
    if (oldest) dailyCache.delete(oldest);
  }
  return built;
}

function round(value: number, anchor: number): number {
  // Quote precision per price level: stocks 2dp, FX 5dp (pips), sub-cent crypto 6–8dp.
  const digits = anchor >= 100 ? 2 : anchor >= 10 ? 3 : anchor >= 1 ? 5 : anchor >= 0.01 ? 6 : 8;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

// ---------------------------------------------------------------------------------------------
// Intraday bars, constrained to the day's OHLC
// ---------------------------------------------------------------------------------------------

const intradayCache = new Map<string, DemoBar[]>();
const INTRADAY_CACHE_MAX = 6_000;

/**
 * Builds `count` bars of `barSec` seconds inside one session, on a random path that starts at the
 * session open and ends at the session close while touching the session high and low. Deterministic
 * per (ticker, day, barSec) so every timeframe agrees with every other one.
 */
function sessionBars(ticker: string, day: DemoBar, ac: AssetClass, barSec: number): DemoBar[] {
  const key = `${ticker}|${day.t}|${barSec}`;
  const hit = intradayCache.get(key);
  if (hit) return hit;

  const session = sessionFor(ac, day.t);
  if (!session) return [];
  const count = Math.max(1, Math.floor((session.minutes * 60) / barSec));
  const seed = hash32(`${ticker}|intraday|${day.t}|${barSec}`);
  const r = rng(seed);

  // Volatility of ONE bar: the daily sigma spread over the number of bars in the session, so the sum
  // of intraday moves matches the daily candle instead of dwarfing it.
  const dailySigma = (dailySeries(ticker).profile.vol / Math.sqrt(ac === 'crypto' ? 365 : 252)) * day.c;
  const barSigma = dailySigma / Math.sqrt(count);

  // 1) Brownian bridge on increments (endpoints pinned to the session open/close by construction).
  const z: number[] = new Array(count + 1).fill(0);
  let sum = 0;
  for (let i = 1; i <= count; i++) {
    const at = session.start + i * barSec;
    // Stocks are quiet outside 09:30–16:00 New York; that damping is what makes overnight gaps.
    const quiet = ac === 'stock' && (at < day.t + 13.5 * 3600 || at > day.t + 20 * 3600);
    z[i] = sum += gauss(hash32(`${seed}|${i}`)) * (quiet ? 0.1 : 1);
  }
  const bridge: number[] = [];
  for (let i = 0; i <= count; i++) bridge.push((z[i] - (i / count) * z[count]) * barSigma);

  // 2) Stretch the deviations around the straight open→close line so the path reaches the day's
  //    high and low, then clamp to them. Without this a short session could never hit its wicks.
  const linear = (i: number) => day.o + ((day.c - day.o) * i) / count;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i <= count; i++) {
    const p = linear(i) + bridge[i];
    if (p < lo) lo = p;
    if (p > hi) hi = p;
  }
  const target = Math.max(day.h - day.l, day.c * 1e-6);
  const span = hi - lo;
  const k = span > 0 ? Math.min(6, Math.max(0.5, target / span)) : 1;

  const path: number[] = [];
  for (let i = 0; i <= count; i++) {
    const p = linear(i) + bridge[i] * k;
    path.push(Math.min(day.h, Math.max(day.l, p)));
  }
  path[0] = day.o;
  path[count] = day.c;

  // 3) Per-bar OHLC + volume (U-shaped intraday profile like a real session).
  const out: DemoBar[] = [];
  for (let i = 0; i < count; i++) {
    const o = path[i];
    const c = path[i + 1];
    const wick = Math.abs(c - o) * (0.25 + r() * 0.5) + barSigma * 0.15 * r();
    const h = Math.min(Math.max(day.h, Math.max(o, c)), Math.max(o, c) + wick);
    const l = Math.max(Math.min(day.l, Math.min(o, c)), Math.min(o, c) - wick);
    const progress = i / Math.max(1, count - 1);
    const uShape = 0.55 + 1.5 * (Math.abs(progress - 0.5) * 2) ** 2;
    const volume = day.v ? Math.max(1, Math.round((day.v / count) * uShape * (0.5 + r()))) : undefined;
    out.push({
      t: session.start + i * barSec,
      o: round(o, day.c),
      h: round(Math.max(h, o, c), day.c),
      l: round(Math.min(l, o, c), day.c),
      c: round(c, day.c),
      v: volume,
    });
  }

  if (intradayCache.size > INTRADAY_CACHE_MAX) intradayCache.clear();
  intradayCache.set(key, out);
  return out;
}

// ---------------------------------------------------------------------------------------------
// "Live" tape: a smooth deterministic function of wall-clock time
// ---------------------------------------------------------------------------------------------

function latestClose(ticker: string): number {
  const series = dailySeries(ticker);
  const bars = series.bars;
  return bars.length ? bars[bars.length - 1].c : series.profile.price;
}

/**
 * Price at an instant. Two incommensurate sine waves give a lively but continuous tick, and because
 * it is a pure function of `sec` the 4-second live polls chain together without jumping.
 */
export function demoPriceAt(ticker: string, sec: number): number {
  const { profile, ac } = dailySeries(ticker);
  const base = latestClose(ticker);
  const amp = (ac === 'stock' || ac === 'index' ? 0.0022 : ac === 'forex' ? 0.0009 : 0.0045) * (profile.vol / CLASS_DEFAULTS[ac].vol);
  const w = 2 * Math.sin(sec / 37) + 1.4 * Math.sin(sec / 11.3) + 0.6 * Math.sin(sec / 3.1);
  return round(base * (1 + amp * w), base);
}

function secondBars(ticker: string, from: number, to: number): DemoBar[] {
  const out: DemoBar[] = [];
  const start = Math.max(from, Math.floor(Date.now() / 1000) - 3_600);
  for (let t = start; t <= to; t++) {
    const p = demoPriceAt(ticker, t);
    const next = demoPriceAt(ticker, t + 1);
    const spread = Math.abs(next - p);
    // demoPriceAt rounds, but the +/- half-spread wick reintroduces float noise
    // (348.17499999999995). Quote every price at the instrument's precision.
    const anchor = latestClose(ticker);
    out.push({
      t,
      o: p,
      h: round(Math.max(p, next) + spread * 0.5, anchor),
      l: round(Math.min(p, next) - spread * 0.5, anchor),
      c: next,
      v: 0,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Aggregation helpers
// ---------------------------------------------------------------------------------------------

function bucketStart(sec: number, size: number): number {
  return Math.floor(sec / size) * size;
}

function aggregate(bars: DemoBar[], size: number): DemoBar[] {
  const out: DemoBar[] = [];
  let current: DemoBar | null = null;
  for (const bar of bars) {
    const t = bucketStart(bar.t, size);
    if (!current || current.t !== t) {
      if (current) out.push(current);
      current = { t, o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: bar.v };
      continue;
    }
    current.h = Math.max(current.h, bar.h);
    current.l = Math.min(current.l, bar.l);
    current.c = bar.c;
    if (bar.v != null) current.v = (current.v ?? 0) + bar.v;
  }
  if (current) out.push(current);
  return out;
}

function parseInstant(raw: string): number | null {
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return Number(raw);
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

const TIMESPAN_SECONDS: Record<string, number> = {
  second: 1,
  minute: 60,
  hour: 3_600,
  day: DAY,
  week: 7 * DAY,
  month: 30 * DAY, // monthly bars are bucketed by calendar month below
};

// ---------------------------------------------------------------------------------------------
// Public API — mirrors Polygon's response shapes
// ---------------------------------------------------------------------------------------------

export interface DemoAggsResponse {
  ticker: string;
  queryCount: number;
  resultsCount: number;
  adjusted: true;
  results: DemoBar[];
  status: 'OK';
  request_id: string;
}

export function demoAggregates(
  ticker: string,
  multiplier: number,
  timespan: string,
  fromRaw: string,
  toRaw: string,
  limit = 50_000,
): DemoAggsResponse | null {
  const from = parseInstant(fromRaw) ?? 0;
  const to = parseInstant(toRaw) ?? Math.floor(Date.now() / 1000);
  // Never scan more history than the caller will receive: '.../1/day/1970/now?limit=5' used to
  // build 22 years of sessions before throwing almost all of them away.
  const wanted = Number.isFinite(limit) && limit > 0 ? Math.min(limit, 50_000) : 50_000;
  // Unknown timespan: Polygon rejects it, so don't quietly answer with 1-minute bars.
  if (!(timespan in TIMESPAN_SECONDS)) return null;
  const unit = TIMESPAN_SECONDS[timespan];
  const series = dailySeries(ticker);
  const ac = series.ac;

  let bars: DemoBar[] = [];

  if (unit >= DAY) {
    // Day / week / month bars come straight from the daily series.
    const daily = series.bars.filter((b) => b.t >= bucketStart(from, DAY) - 8 * DAY && b.t <= to);
    if (timespan === 'day') {
      bars = daily.map((b) => ({ ...b }));
      if (multiplier > 1) bars = groupByCount(bars, multiplier);
    } else if (timespan === 'week') {
      bars = groupByCalendar(daily, 'week', multiplier);
    } else {
      bars = groupByCalendar(daily, 'month', multiplier);
    }
  } else if (timespan === 'second') {
    bars = secondBars(ticker, from, to);
  } else {
    // Intraday: generate the requested resolution inside each session of the range.
    const barSec = unit * Math.max(1, multiplier);
    // Scan only the sessions that can contribute to the (limit-capped) result: sessions are
    // generated newest-first off the tail, so a small limit never touches old history.
    const perSession = Math.max(1, Math.ceil((24 * 3_600) / barSec));
    const maxSessions = Math.min(series.bars.length, Math.ceil(wanted / perSession) + 2);
    const days = series.bars
      .filter((b) => b.t + DAY > from && b.t <= to)
      .slice(-maxSessions);
    const collected: DemoBar[] = [];
    for (const day of days) {
      const prev = sessionFor(ac, day.t);
      if (!prev) continue;
      const sessionEnd = prev.start + prev.minutes * 60;
      // Only include bars that fall inside the requested window (Polygon trims partial sessions).
      const inWindow = sessionBars(ticker, day, ac, barSec).filter((b) => b.t >= from - barSec && b.t <= Math.min(to, sessionEnd));
      collected.push(...inWindow);
    }
    // Non-divisor multipliers (e.g. 3m, 10m) are rebuilt from the base unit.
    bars = multiplier === 1 ? collected : aggregate(rebase(collected, unit), unit * multiplier);
  }

  // Weekly/monthly grouping needs a run-up, but the *response* must not leak it: a 365-day request
  // used to return 373 daily bars because the generation slack (8 days) was never trimmed.
  bars = bars.filter((b) => b.t >= from - (unit >= DAY ? 0 : unit) && b.t <= to);
  bars.sort((a, b) => a.t - b.t);

  const capped = bars.length > wanted ? bars.slice(bars.length - wanted) : bars;
  return {
    ticker,
    queryCount: capped.length,
    resultsCount: capped.length,
    adjusted: true,
    // Polygon reports aggregate timestamps in MILLISECONDS; everything inside this module works in
    // seconds, so convert once at the boundary (the client divides by 1000 again).
    results: capped.map((bar) => ({ ...bar, t: bar.t * 1000 })),
    status: 'OK',
    request_id: `${SOURCE}-${Date.now().toString(36)}`,
  };
}

/** Re-expands aggregated bars is impossible; instead snap each bar to its own base-unit start. */
function rebase(bars: DemoBar[], unit: number): DemoBar[] {
  if (unit === 60) return bars;
  return bars.map((b) => ({ ...b, t: b.t - (b.t % unit) }));
}

function groupByCount(bars: DemoBar[], n: number): DemoBar[] {
  if (n <= 1) return bars;
  const out: DemoBar[] = [];
  for (let i = 0; i < bars.length; i += n) {
    const slice = bars.slice(i, i + n);
    out.push({
      t: slice[0].t,
      o: slice[0].o,
      h: Math.max(...slice.map((b) => b.h)),
      l: Math.min(...slice.map((b) => b.l)),
      c: slice[slice.length - 1].c,
      v: slice.some((b) => b.v != null) ? slice.reduce((sum, b) => sum + (b.v ?? 0), 0) : undefined,
    });
  }
  return out;
}

function groupByCalendar(bars: DemoBar[], unit: 'week' | 'month', n: number): DemoBar[] {
  const keyOf = (sec: number): number => {
    const d = new Date(sec * 1000);
    if (unit === 'month') return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000);
    // Monday-aligned ISO week.
    const dayStart = Math.floor(sec / DAY) * DAY;
    const dow = (d.getUTCDay() + 6) % 7;
    return dayStart - dow * DAY;
  };
  const groups = new Map<number, DemoBar[]>();
  for (const bar of bars) {
    const k = keyOf(bar.t);
    const list = groups.get(k);
    if (list) list.push(bar);
    else groups.set(k, [bar]);
  }
  const keys = [...groups.keys()].sort((a, b) => a - b);
  let merged = keys.map((k) => mergeBars(groups.get(k)!, k));
  if (n > 1) {
    const chunked: DemoBar[] = [];
    for (let i = 0; i < merged.length; i += n) {
      chunked.push(mergeBars(merged.slice(i, i + n), merged[i].t));
    }
    merged = chunked;
  }
  return merged;
}

function mergeBars(bars: DemoBar[], bucketTime: number): DemoBar {
  return {
    t: bucketTime,
    o: bars[0].o,
    h: Math.max(...bars.map((b) => b.h)),
    l: Math.min(...bars.map((b) => b.l)),
    c: bars[bars.length - 1].c,
    v: bars.some((b) => b.v != null) ? bars.reduce((sum, b) => sum + (b.v ?? 0), 0) : undefined,
  };
}

// ---- reference + snapshot ---------------------------------------------------------------------

interface UniverseEntry {
  ticker: string;
  name: string;
  exchange: string;
  type: string;
}

const UNIVERSE: UniverseEntry[] = [
  { ticker: 'AAPL', name: 'Apple Inc.', exchange: 'XNAS', type: 'CS' },
  { ticker: 'MSFT', name: 'Microsoft Corporation', exchange: 'XNAS', type: 'CS' },
  { ticker: 'NVDA', name: 'NVIDIA Corporation', exchange: 'XNAS', type: 'CS' },
  { ticker: 'TSLA', name: 'Tesla, Inc.', exchange: 'XNAS', type: 'CS' },
  { ticker: 'AMZN', name: 'Amazon.com, Inc.', exchange: 'XNAS', type: 'CS' },
  { ticker: 'GOOGL', name: 'Alphabet Inc. Class A', exchange: 'XNAS', type: 'CS' },
  { ticker: 'GOOG', name: 'Alphabet Inc. Class C', exchange: 'XNAS', type: 'CS' },
  { ticker: 'META', name: 'Meta Platforms, Inc.', exchange: 'XNAS', type: 'CS' },
  { ticker: 'AMD', name: 'Advanced Micro Devices, Inc.', exchange: 'XNAS', type: 'CS' },
  { ticker: 'NFLX', name: 'Netflix, Inc.', exchange: 'XNAS', type: 'CS' },
  { ticker: 'SPY', name: 'SPDR S&P 500 ETF Trust', exchange: 'ARCX', type: 'ETF' },
  { ticker: 'QQQ', name: 'Invesco QQQ Trust', exchange: 'XNAS', type: 'ETF' },
  { ticker: 'IWM', name: 'iShares Russell 2000 ETF', exchange: 'ARCX', type: 'ETF' },
  { ticker: 'DIA', name: 'SPDR Dow Jones Industrial Average ETF', exchange: 'ARCX', type: 'ETF' },
  { ticker: 'AAPL240119C00200000', name: 'Apple Jan-24 200 Call', exchange: 'OPRA', type: 'CS' },
  { ticker: 'BRK.B', name: 'Berkshire Hathaway Inc. Class B', exchange: 'XNYS', type: 'CS' },
  { ticker: 'JPM', name: 'JPMorgan Chase & Co.', exchange: 'XNYS', type: 'CS' },
  { ticker: 'V', name: 'Visa Inc.', exchange: 'XNYS', type: 'CS' },
  { ticker: 'UNH', name: 'UnitedHealth Group Incorporated', exchange: 'XNYS', type: 'CS' },
  { ticker: 'XOM', name: 'Exxon Mobil Corporation', exchange: 'XNYS', type: 'CS' },
  { ticker: 'KO', name: 'The Coca-Cola Company', exchange: 'XNYS', type: 'CS' },
  { ticker: 'DIS', name: 'The Walt Disney Company', exchange: 'XNYS', type: 'CS' },
  { ticker: 'BA', name: 'The Boeing Company', exchange: 'XNYS', type: 'CS' },
  { ticker: 'INTC', name: 'Intel Corporation', exchange: 'XNAS', type: 'CS' },
  { ticker: 'PLTR', name: 'Palantir Technologies Inc.', exchange: 'XNAS', type: 'CS' },
  { ticker: 'COIN', name: 'Coinbase Global, Inc.', exchange: 'XNAS', type: 'CS' },
  { ticker: 'SHOP', name: 'Shopify Inc.', exchange: 'XNYS', type: 'CS' },
  { ticker: 'UBER', name: 'Uber Technologies, Inc.', exchange: 'XNYS', type: 'CS' },
  { ticker: 'AIR', name: 'AAR Corp.', exchange: 'XNYS', type: 'CS' },
  { ticker: 'MS', name: 'Morgan Stanley', exchange: 'XNYS', type: 'CS' },
  { ticker: 'GS', name: 'The Goldman Sachs Group, Inc.', exchange: 'XNYS', type: 'CS' },
  { ticker: 'WMT', name: 'Walmart Inc.', exchange: 'XNYS', type: 'CS' },
  { ticker: 'PG', name: 'The Procter & Gamble Company', exchange: 'XNYS', type: 'CS' },
  { ticker: 'JNJ', name: 'Johnson & Johnson', exchange: 'XNYS', type: 'CS' },
  { ticker: 'CVX', name: 'Chevron Corporation', exchange: 'XNYS', type: 'CS' },
];

export function demoReferenceSearch(query: string, limit = 40): { count: number; results: unknown[] } {
  const q = query.trim().toUpperCase();
  const rows = UNIVERSE.filter((u) => !q || u.ticker.includes(q) || u.name.toUpperCase().includes(q))
    .sort((a, b) => {
      const aStarts = a.ticker.startsWith(q) ? 0 : 1;
      const bStarts = b.ticker.startsWith(q) ? 0 : 1;
      return aStarts - bStarts || a.ticker.localeCompare(b.ticker);
    })
    .slice(0, limit)
    .map((u) => ({
      active: true,
      cik: null,
      composite_figi: null,
      currency_name: 'usd',
      last_updated_utc: new Date().toISOString(),
      locale: 'us',
      market: 'stocks',
      name: u.name,
      primary_exchange: u.exchange,
      share_class_figi: null,
      ticker: u.ticker,
      type: u.type,
    }));
  return { count: rows.length, results: rows };
}

export function demoReferenceTicker(ticker: string): { count: number; results: unknown[] } | null {
  const known = UNIVERSE.find((u) => u.ticker.toUpperCase() === ticker.toUpperCase());
  const ac = assetClassOf(ticker);
  if (!known && ac !== 'stock') return null;
  const name =
    known?.name ??
    `${ticker.toUpperCase()} — simulated instrument`;
  return {
    count: 1,
    results: [
      {
        ticker: ticker.toUpperCase(),
        name,
        market: ac === 'stock' ? 'stocks' : ac,
        locale: ac === 'stock' ? 'us' : 'global',
        primary_exchange: known?.exchange ?? 'XNAS',
        type: known?.type ?? 'CS',
        active: true,
        currency_name: ac === 'stock' ? 'usd' : 'usd',
      },
    ],
  };
}

export function demoSnapshot(market: string, ticker: string): unknown {
  const dayBars = dailySeries(ticker).bars;
  const last = dayBars[dayBars.length - 1];
  const prev = dayBars[dayBars.length - 2];
  const price = demoPriceAt(ticker, Math.floor(Date.now() / 1000));
  const prevClose = prev?.c ?? last?.c ?? 0;
  return {
    status: 'OK',
    request_id: `${SOURCE}-${Date.now().toString(36)}`,
    ticker: {
      ticker,
      day: { o: last?.o, h: last?.h, l: last?.l, c: last?.c, v: last?.v, vw: price },
      prevDay: { o: prev?.o, h: prev?.h, l: prev?.l, c: prevClose, v: prev?.v },
      lastTrade: { p: price, s: 1, t: Date.now() * 1_000_000 },
      lastQuote: { a: price, b: price, t: Date.now() * 1_000_000 },
      todaysChange: price - prevClose,
      todaysChangePerc: prevClose ? ((price - prevClose) / prevClose) * 100 : 0,
      updated: Date.now() * 1_000_000,
      market,
    },
  };
}

/** Any well-formed ticker is servable — the demo fabricates plausible data for unknown symbols. */
export function demoSupportsTicker(ticker: string): boolean {
  return /^([XCI]:)?[A-Z0-9][A-Z0-9.\-]{0,11}$/i.test(ticker);
}
