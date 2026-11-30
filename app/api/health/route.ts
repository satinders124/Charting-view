import { parseRateLimits } from '@/lib/rateLimits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function parseRate(value: string | undefined): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return 5;
  return Math.min(n, 1_000_000);
}

const limits = parseRateLimits(process.env.POLYGON_RATE_LIMITS, parseRate(process.env.POLYGON_RATE_LIMIT_PER_MIN));

export async function GET() {
  return Response.json({
    ok: true,
    hasPolygonKey: Boolean(process.env.POLYGON_API_KEY),
    /** Upstream requests per minute the proxy allows per asset class (0 = unlimited); mirrors the Polygon plan. */
    limits,
    /** Backwards-compatible single number: the stocks budget. */
    rateLimitPerMinute: limits.stocks,
    time: new Date().toISOString(),
  });
}
