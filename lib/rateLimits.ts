import type { AssetClass } from './types';

/**
 * Polygon (now Massive) meters API calls per asset class: a key can be on the free Stocks
 * tier (5 req/min) while simultaneously having unlimited, real-time Forex + Crypto.
 * Both the server proxy (one rate governor per class) and the client (polling intervals,
 * snapshot vs aggregates quotes) share the classification and config parsing below.
 */

export type BudgetClass = 'stocks' | 'crypto' | 'forex' | 'indices' | 'reference';
export type RateLimits = Record<BudgetClass, number>;

export const BUDGET_CLASSES: readonly BudgetClass[] = ['stocks', 'crypto', 'forex', 'indices', 'reference'];

/** What a fresh clone without configuration gets: the free tier, 5 calls/min. */
export const FALLBACK_RATE_LIMIT = 5;

/** Limits the client assumes until /api/health answers. */
export const CLIENT_DEFAULT_LIMITS: RateLimits = defaultRateLimits(FALLBACK_RATE_LIMIT);

/** Requests per minute per class. 0 = unlimited (reference endpoints are not metered by Polygon). */
export function defaultRateLimits(fallbackPerMin: number): RateLimits {
  return { stocks: fallbackPerMin, crypto: fallbackPerMin, forex: fallbackPerMin, indices: fallbackPerMin, reference: 0 };
}

export function isUnlimited(limit: number): boolean {
  return !Number.isFinite(limit) || limit <= 0 || limit >= 1000;
}

/**
 * Parses `POLYGON_RATE_LIMITS` — comma separated `class:rate`, e.g. `forex:0,crypto:0`.
 * Unlisted classes keep `fallbackPerMin`. Accepts 0 / "unlimited" / "inf" for no throttle.
 */
export function parseRateLimits(raw: string | undefined, fallbackPerMin: number): RateLimits {
  const out = defaultRateLimits(fallbackPerMin);
  for (const part of (raw ?? '').split(',')) {
    const idx = part.indexOf(':');
    if (idx < 0) continue;
    const cls = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (!(BUDGET_CLASSES as readonly string[]).includes(cls)) continue;
    const n = /unlimited|inf/i.test(val) ? 0 : Number(val);
    if (!Number.isFinite(n) || n < 0) continue;
    out[cls as BudgetClass] = Math.min(n, 1_000_000);
  }
  return out;
}

export function classForAsset(ac: AssetClass): BudgetClass {
  switch (ac) {
    case 'stock':
      return 'stocks';
    case 'crypto':
      return 'crypto';
    case 'forex':
      return 'forex';
    case 'index':
      return 'indices';
  }
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Which Polygon budget a proxied path counts against. Tickers carry their class as a prefix
 * (`X:` crypto, `C:` forex, `I:` indices, bare = stocks); snapshot/grouped endpoints spell the
 * market out in the path (`/markets/crypto/`). Anything unrecognised is treated as stocks —
 * the conservative choice on a free key.
 */
export function classifyPath(path: string): BudgetClass {
  if (path.startsWith('v3/reference')) return 'reference';

  const market = path.match(/\/markets\/(crypto|forex|indices|stocks)\//);
  if (market) return market[1] as BudgetClass;
  if (/\/market\/(crypto|forex|currencies)\b/.test(path)) {
    return /forex|currencies/.test(path) ? 'forex' : 'crypto';
  }

  const tickerMatch = path.match(/^v[12]\/(?:aggs\/ticker|last|open-close|meta)\/([^/?]+)/);
  const ticker = tickerMatch ? safeDecode(tickerMatch[1]) : '';
  if (/^X:/i.test(ticker)) return 'crypto';
  if (/^C:/i.test(ticker)) return 'forex';
  if (/^I:/i.test(ticker)) return 'indices';
  return 'stocks';
}

/**
 * How much to slow polling relative to an unlimited plan: 100+ req/min → 1×, 5 req/min → 6×.
 */
export function throttleFactor(limit: number): number {
  if (isUnlimited(limit)) return 1;
  return Math.max(1, Math.min(6, 100 / Math.max(1, limit)));
}

export function describeLimit(limit: number): string {
  return isUnlimited(limit) ? 'unlimited' : `${limit}/min`;
}
