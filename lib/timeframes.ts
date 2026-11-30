import type { AssetClass, Timeframe } from './types';

export interface TimeframeDef {
  id: Timeframe;
  label: string;
  multiplier: number;
  timespan: 'minute' | 'hour' | 'day' | 'week' | 'month';
  /** How far back to request from Polygon for this timeframe. */
  lookbackDays: number;
}

export const TIMEFRAMES: TimeframeDef[] = [
  { id: '1m', label: '1m', multiplier: 1, timespan: 'minute', lookbackDays: 5 },
  { id: '5m', label: '5m', multiplier: 5, timespan: 'minute', lookbackDays: 20 },
  { id: '15m', label: '15m', multiplier: 15, timespan: 'minute', lookbackDays: 40 },
  { id: '30m', label: '30m', multiplier: 30, timespan: 'minute', lookbackDays: 60 },
  { id: '1h', label: '1h', multiplier: 1, timespan: 'hour', lookbackDays: 180 },
  { id: '4h', label: '4h', multiplier: 4, timespan: 'hour', lookbackDays: 500 },
  { id: '1D', label: '1D', multiplier: 1, timespan: 'day', lookbackDays: 730 },
  { id: '1W', label: '1W', multiplier: 1, timespan: 'week', lookbackDays: 3650 },
  { id: '1M', label: '1M', multiplier: 1, timespan: 'month', lookbackDays: 8000 },
];

export const DEFAULT_TIMEFRAME: Timeframe = '1D';

export function getTimeframe(id: Timeframe): TimeframeDef {
  return TIMEFRAMES.find((t) => t.id === id) ?? TIMEFRAMES[6];
}

export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function fromDate(lookbackDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - lookbackDays);
  return isoDate(d);
}

export function toDate(): string {
  return isoDate(new Date());
}

/** How often to poll for new bars, taking market hours into account. */
export function refreshIntervalMs(tf: Timeframe, assetClass: AssetClass): number {
  const base =
    tf === '1m' ? 20_000 : tf === '5m' || tf === '15m' || tf === '30m' ? 45_000 : 60_000;
  const slow = 5 * 60_000;
  switch (assetClass) {
    case 'crypto':
      return base;
    case 'stock':
    case 'index':
      return isUsMarketOpen() ? base : slow;
    case 'forex':
      return isForexOpen() ? base : slow;
    default:
      return base;
  }
}

function newYorkParts(d = new Date()): { weekday: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  return { weekday: get('weekday'), minutes: hour * 60 + minute };
}

/** US equities regular session: Mon–Fri 09:30–16:00 America/New_York (holidays not handled). */
export function isUsMarketOpen(d = new Date()): boolean {
  const { weekday, minutes } = newYorkParts(d);
  if (weekday === 'Sat' || weekday === 'Sun') return false;
  return minutes >= 9 * 60 + 30 && minutes < 16 * 60;
}

/** Spot FX: opens Sunday 17:00 New York, closes Friday 17:00 New York. */
export function isForexOpen(d = new Date()): boolean {
  const { weekday, minutes } = newYorkParts(d);
  if (weekday === 'Sat') return false;
  if (weekday === 'Sun') return minutes >= 17 * 60;
  if (weekday === 'Fri') return minutes < 17 * 60;
  return true;
}

export function marketStatus(assetClass: AssetClass, d = new Date()): 'open' | 'closed' {
  switch (assetClass) {
    case 'crypto':
      return 'open';
    case 'forex':
      return isForexOpen(d) ? 'open' : 'closed';
    default:
      return isUsMarketOpen(d) ? 'open' : 'closed';
  }
}

// ---- bar countdown -------------------------------------------------------------------------

const DAY = 86_400;

/** Length of one bar in seconds (1M is approximate; month boundaries are computed separately). */
export function tfSeconds(tf: Timeframe): number {
  switch (tf) {
    case '1m':
      return 60;
    case '5m':
      return 300;
    case '15m':
      return 900;
    case '30m':
      return 1_800;
    case '1h':
      return 3_600;
    case '4h':
      return 14_400;
    case '1D':
      return DAY;
    case '1W':
      return 7 * DAY;
    case '1M':
      return 30 * DAY;
  }
}

/** Start of the bar that contains `timeSec` for UTC-aligned intraday bars; null for 1D+. */
export function intradayBucketStart(timeSec: number, tf: Timeframe): number | null {
  const sec = tfSeconds(tf);
  if (sec >= DAY) return null;
  return Math.floor(timeSec / sec) * sec;
}

/**
 * XAUUSD 4h bars requested in Brisbane session time: 09:00, 13:00, 17:00, 21:00,
 * 01:00 and 05:00 Brisbane. Brisbane is UTC+10 year-round, so the 09:00 anchor is 23:00 UTC.
 */
export function brisbaneGold4hBucketStart(timeSec: number): number {
  const fourHours = 4 * 60 * 60;
  const anchorUtc = 23 * 60 * 60;
  return Math.floor((timeSec - anchorUtc) / fourHours) * fourHours + anchorUtc;
}

/** First instant of the month after the month containing `timeSec` (UTC). */
export function nextMonthStart(timeSec: number): number {
  const d = new Date(timeSec * 1000);
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000);
}

/** Milliseconds until the next `hour:minute` America/New_York from `now` (1..1440 min). */
function msUntilNewYork(now: Date, hour: number, minute: number, weekday?: number): number {
  const tz = 'America/New_York';
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false });
  const parts = fmt.formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0';
  const dayIdx = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  const minutesNow = (Number(get('hour')) % 24) * 60 + Number(get('minute')) + Number(get('second')) / 60;
  let dayDelta = weekday == null ? 0 : (weekday - dayIdx + 7) % 7;
  let deltaMin = dayDelta * 1440 + hour * 60 + minute - minutesNow;
  if (deltaMin <= 0) deltaMin += weekday == null ? 1440 : 7 * 1440;
  return Math.round(deltaMin * 60_000);
}

/**
 * When the current bar closes, as a Unix-ms timestamp, given the last bar's start (seconds).
 * Intraday bars are UTC-aligned. Daily/weekly/monthly bars follow the market's session:
 * crypto rolls at 00:00 UTC (weeks on Monday), US stocks at 16:00 New York (weeks close Friday),
 * spot FX at 17:00 New York (weeks close Friday).
 */
export function barCloseTime(
  tf: Timeframe,
  assetClass: AssetClass,
  lastBarSec: number,
  nowMs: number,
  brisbaneGold4h = false,
): number | null {
  const sec = tfSeconds(tf);
  if (sec < DAY) {
    // Intraday bars are fixed-length buckets: count down from the bucket that contains *now*, so the
    // label keeps running across the boundary even before the first tick of the new bar arrives.
    const nowSec = Math.floor(nowMs / 1000);
    if (tf === '4h' && brisbaneGold4h) {
      const bucket = Math.max(brisbaneGold4hBucketStart(lastBarSec), brisbaneGold4hBucketStart(nowSec));
      return (bucket + sec) * 1000;
    }
    const bucket = Math.max(Math.floor(lastBarSec / sec), Math.floor(nowSec / sec));
    return (bucket * sec + sec) * 1000;
  }
  const now = new Date(nowMs);
  const utcDayStart = Math.floor(nowMs / 1000 / DAY) * DAY * 1000;
  if (assetClass === 'crypto') {
    if (tf === '1D') return utcDayStart + DAY * 1000;
    if (tf === '1W') {
      const dow = new Date(utcDayStart).getUTCDay(); // 0 Sun … 1 Mon
      const daysToMonday = (8 - dow) % 7 || 7;
      return utcDayStart + daysToMonday * DAY * 1000;
    }
  }
  const closeHour = assetClass === 'forex' ? 17 : 16;
  if (assetClass !== 'crypto') {
    if (tf === '1D') return nowMs + msUntilNewYork(now, closeHour, 0);
    if (tf === '1W') return nowMs + msUntilNewYork(now, closeHour, 0, 5);
  }
  // Monthly bars: countdown to the first instant (UTC) of the next month.
  return nextMonthStart(Math.floor(nowMs / 1000)) * 1000;
}

/** TradingView-style countdown text: HH:MM:SS under a day, otherwise "1d 03h 22m". */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (days > 0) return `${days}d ${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m`;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${String(hours).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
}
