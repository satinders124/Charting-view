import { NextRequest, NextResponse } from 'next/server';
import { serveDemoQuery } from '@/lib/demo/provider';
import {
  classifyPath,
  isUnlimited,
  parseRateLimits,
  type BudgetClass,
  type RateLimits,
} from '@/lib/rateLimits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Server-side proxy for api.polygon.io.
 *
 *   /api/polygon/v2/aggs/ticker/AAPL/range/1/day/2024-01-01/2024-12-31?adjusted=true
 *     → https://api.polygon.io/v2/aggs/ticker/AAPL/range/1/day/...?adjusted=true&apiKey=<secret>
 *
 * - Injects POLYGON_API_KEY on the server so it never reaches the browser.
 * - Strips any client-supplied apiKey.
 * - Caches responses in memory (TTL depends on the endpoint). Clients may override
 *   a TTL with `?_ttl=<seconds>`.
 * - De-duplicates identical in-flight requests.
 * - Rate governor, one per Polygon asset class (stocks / crypto / forex / indices / reference):
 *   Polygon meters each class separately, so a key can be free for stocks (5 req/min) and
 *   unlimited for forex + crypto at the same time. Requests beyond a class's budget are queued
 *   (priority first) instead of failing with 429. Budgets come from POLYGON_RATE_LIMITS
 *   (`forex:0,crypto:0`, 0 = unlimited) with POLYGON_RATE_LIMIT_PER_MIN as the default.
 *   Clients mark background work (watchlist quotes) with `?_prio=low` so chart loads win.
 */

const UPSTREAM = 'https://api.polygon.io';
const MAX_CACHE_ENTRIES = 500;
const UPSTREAM_TIMEOUT_MS = 20_000;
const MAX_QUEUE_WAIT_MS = 60_000;

function parseRate(value: string | undefined): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return 5;
  return Math.min(n, 1_000_000);
}

const LIMITS: RateLimits = parseRateLimits(process.env.POLYGON_RATE_LIMITS, parseRate(process.env.POLYGON_RATE_LIMIT_PER_MIN));

interface CacheEntry {
  expires: number;
  status: number;
  body: string;
  contentType: string;
  retryAfter?: string;
}

class ThrottledError extends Error {
  constructor() {
    super('Polygon request queue is saturated');
    this.name = 'ThrottledError';
  }
}

// ---- cache + in-flight de-duplication --------------------------------------------------------

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<CacheEntry>>();

function ttlSeconds(path: string, search: URLSearchParams): number {
  const override = Number(search.get('_ttl'));
  if (Number.isFinite(override) && override >= 5) return Math.min(override, 86_400);

  if (path.startsWith('v3/reference')) return 6 * 3600;
  if (path.startsWith('v1/last')) return 15;
  if (path.startsWith('v2/snapshot')) return 15;
  if (path.startsWith('v2/aggs')) {
    const range = path.match(/^v2\/aggs\/ticker\/[^/]+\/range\/\d+\/(minute|hour|day|week|month)\//);
    if (range) {
      switch (range[1]) {
        case 'minute':
          return 20;
        case 'hour':
          return 45;
        default:
          return 120;
      }
    }
    return 60;
  }
  return 60;
}

function evictIfNeeded() {
  if (cache.size <= MAX_CACHE_ENTRIES) return;
  const entries = [...cache.entries()].sort((a, b) => a[1].expires - b[1].expires);
  const excess = entries.length - MAX_CACHE_ENTRIES + 50;
  for (let i = 0; i < excess; i++) cache.delete(entries[i][0]);
}

async function fetchUpstream(path: string, qs: string): Promise<CacheEntry> {
  const search = new URLSearchParams(qs);
  search.delete('_ttl');
  search.delete('_prio');
  const key = process.env.POLYGON_API_KEY ?? '';
  const qsText = search.toString();
  const url = `${UPSTREAM}/${path}?${qsText}${qsText ? '&' : ''}apiKey=${encodeURIComponent(key)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      cache: 'no-store',
      headers: { accept: 'application/json' },
    });
    const body = await res.text();
    let ttl = ttlSeconds(path, search);
    if (res.status === 429) ttl = 15;
    else if (res.status >= 500) ttl = 5;
    else if (res.status === 403) ttl = 600;
    return {
      expires: Date.now() + ttl * 1000,
      status: res.status,
      body,
      contentType: res.headers.get('content-type') ?? 'application/json; charset=utf-8',
      retryAfter: res.headers.get('retry-after') ?? undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}

// ---- rate governors: sliding window + priority queue, one per asset class ---------------------

interface Job {
  priority: 0 | 1; // 0 = foreground (charts, search), 1 = background (quotes)
  enqueuedAt: number;
  run: () => void;
  reject: (err: Error) => void;
}

const WINDOW_MS = 60_000;

class Governor {
  private readonly throttled: boolean;
  /** Spread the budget evenly: at least this long between consecutive upstream calls. */
  private readonly minGapMs: number;
  private readonly sentAt: number[] = [];
  private lastSentAt = 0;
  private readonly queue: Job[] = [];
  private drainTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(readonly rate: number) {
    this.throttled = !isUnlimited(rate);
    this.minGapMs = this.throttled ? WINDOW_MS / rate - 1 : 0;
  }

  /** Seconds a client should wait after being turned away; also used in the Retry-After header. */
  retryAfterSeconds(): number {
    return Math.max(1, Math.ceil(WINDOW_MS / Math.max(1, this.rate) / 1000));
  }

  /** Milliseconds until the next upstream call may go out (0 = now). Never exceeds the per-minute budget. */
  private nextSlotDelay(): number {
    const now = Date.now();
    while (this.sentAt.length && now - this.sentAt[0] >= WINDOW_MS) this.sentAt.shift();
    if (this.sentAt.length >= this.rate) return Math.max(1, this.sentAt[0] + WINDOW_MS - now);
    return Math.max(0, this.lastSentAt + this.minGapMs - now);
  }

  private scheduleDrain(delay: number) {
    if (this.drainTimer) return;
    this.drainTimer = setTimeout(() => {
      this.drainTimer = null;
      this.drain();
    }, Math.max(5, delay));
  }

  private drain() {
    const now = Date.now();

    // Drop requests that waited too long so clients can back off instead of hanging.
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (now - this.queue[i].enqueuedAt > MAX_QUEUE_WAIT_MS) {
        const [job] = this.queue.splice(i, 1);
        job.reject(new ThrottledError());
      }
    }

    while (this.queue.length) {
      const delay = this.nextSlotDelay();
      if (delay > 0) {
        this.scheduleDrain(delay);
        break;
      }
      // Foreground work first; FIFO within a priority level.
      let best = 0;
      for (let i = 1; i < this.queue.length; i++) {
        if (this.queue[i].priority < this.queue[best].priority) best = i;
      }
      const [job] = this.queue.splice(best, 1);
      const stamp = Date.now();
      this.sentAt.push(stamp);
      this.lastSentAt = stamp;
      job.run();
    }
  }

  /** Run `work` when the class's rate budget allows (immediately when unlimited). Cache hits never reach this. */
  schedule(priority: 0 | 1, work: () => Promise<CacheEntry>): Promise<CacheEntry> {
    if (!this.throttled) return work();
    return new Promise<CacheEntry>((resolve, reject) => {
      const job: Job = {
        priority,
        enqueuedAt: Date.now(),
        reject,
        run: () => {
          work().then(resolve, reject);
        },
      };
      this.queue.push(job);
      // Short batching window so simultaneous arrivals get sorted by priority.
      this.scheduleDrain(20);
    });
  }
}

const governors = new Map<BudgetClass, Governor>();
function governorFor(cls: BudgetClass): Governor {
  let governor = governors.get(cls);
  if (!governor) {
    governor = new Governor(LIMITS[cls]);
    governors.set(cls, governor);
  }
  return governor;
}

// ---- HTTP -----------------------------------------------------------------------------------

function respond(entry: CacheEntry, extraHeaders?: Record<string, string>) {
  const headers: Record<string, string> = {
    'content-type': entry.contentType,
    'cache-control': 'no-store',
    ...(extraHeaders ?? {}),
  };
  if (entry.retryAfter) headers['retry-after'] = entry.retryAfter;
  return new NextResponse(entry.body, { status: entry.status, headers });
}

function errorResponse(status: number, message: string, extraHeaders?: Record<string, string>) {
  return NextResponse.json(
    { status: 'ERROR', error: message, resultsCount: 0, results: [] },
    { status, headers: extraHeaders },
  );
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path: segments } = await ctx.params;
  const path = (segments ?? []).map(encodeURIComponent).join('/');

  if (!path || !/^v[123]\//.test(path)) return errorResponse(404, 'Unknown Polygon endpoint.');

  const url = new URL(req.url);
  const search = url.searchParams;
  search.delete('apiKey');

  // No key → serve the built-in simulator rather than failing the whole terminal.
  if (!process.env.POLYGON_API_KEY) {
    const demo = serveDemoQuery(path, search);
    if (demo) {
      return new NextResponse(demo.body, {
        status: demo.status,
        headers: {
          'content-type': demo.contentType,
          'cache-control': 'no-store',
          'x-data-source': 'demo',
        },
      });
    }
    return errorResponse(
      501,
      'This endpoint has no demo data. Add POLYGON_API_KEY to .env.local (see .env.example) and restart to use live Polygon data.',
      { 'x-data-source': 'demo' },
    );
  }

  const priority: 0 | 1 = search.get('_prio') === 'low' ? 1 : 0;
  const qs = search.toString();
  const cacheKey = `${path}?${qs.replace(/(^|&)_prio=low/, '')}`;

  const budgetClass = classifyPath(path);
  const budgetHeaders = {
    'x-polygon-budget-class': budgetClass,
    'x-polygon-budget-limit': String(LIMITS[budgetClass]),
  };

  const hit = cache.get(cacheKey);
  if (hit && hit.expires > Date.now()) return respond(hit, budgetHeaders);

  let pending = inFlight.get(cacheKey);
  if (!pending) {
    pending = governorFor(budgetClass)
      .schedule(priority, async () => {
        const entry = await fetchUpstream(path, qs);
        cache.set(cacheKey, entry);
        evictIfNeeded();
        return entry;
      })
      .finally(() => {
        inFlight.delete(cacheKey);
      });
    inFlight.set(cacheKey, pending);
  }

  try {
    return respond(await pending, budgetHeaders);
  } catch (err) {
    if (err instanceof ThrottledError) {
      const retryAfter = String(governorFor(budgetClass).retryAfterSeconds());
      return errorResponse(429, 'Polygon rate budget is busy — the client will retry shortly.', {
        'retry-after': retryAfter,
        ...budgetHeaders,
      });
    }
    const message = err instanceof Error ? err.message : 'Upstream request failed';
    return errorResponse(502, `Could not reach Polygon: ${message}`, budgetHeaders);
  }
}
