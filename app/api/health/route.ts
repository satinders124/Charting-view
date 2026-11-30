import { parseRateLimits } from '@/lib/rateLimits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function parseRate(value: string | undefined): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return 5;
  return Math.min(n, 1_000_000);
}

const configuredLimits = parseRateLimits(process.env.POLYGON_RATE_LIMITS, parseRate(process.env.POLYGON_RATE_LIMIT_PER_MIN));
const demo = !process.env.POLYGON_API_KEY;
/** The simulator serves locally with no upstream quota, so every class is effectively unlimited. */
const limits: typeof configuredLimits = demo
  ? { stocks: 0, crypto: 0, forex: 0, indices: 0, reference: 0 }
  : configuredLimits;

export async function GET() {
  return Response.json({
    ok: true,
    hasPolygonKey: Boolean(process.env.POLYGON_API_KEY),
    /** 'demo' when serving simulated data because no POLYGON_API_KEY is configured. */
    dataSource: demo ? 'demo' : 'polygon',
    /** Upstream requests per minute the proxy allows per asset class (0 = unlimited); mirrors the Polygon plan. */
    limits,
    /** Backwards-compatible single number: the stocks budget. */
    rateLimitPerMinute: limits.stocks,
    time: new Date().toISOString(),
  });
}
