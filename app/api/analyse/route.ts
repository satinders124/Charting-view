/**
 * POST /api/analyse — scan the market and return one concrete trade.
 *
 * The engine (lib/marketAnalysis.ts) decides. This route only gathers candles and picks
 * the single best candidate, so the answer is "here is the trade" rather than "here are
 * twelve things you might do".
 *
 * Request  { symbols: string[], timeframe?: string }
 * Response { session, scanned, trade | null, runnerUp | null, skipped: [...] }
 */
import { NextResponse } from 'next/server';
import { classifySymbol } from '@/lib/symbols';
import { analyseMarket, type Candle, type TradePlan } from '@/lib/marketAnalysis';
import { toDate, fromDate } from '@/lib/timeframes';

export const dynamic = 'force-dynamic';

/** Which trading window it is right now, in UTC terms. */
function sessionNow(now = new Date()): string {
  const h = now.getUTCHours();
  const dow = now.getUTCDay();
  if (dow === 0 || dow === 6) return h >= 22 ? 'FX reopens (Sunday)' : 'weekend';
  if (h >= 7 && h < 12) return 'London';
  if (h >= 12 && h < 16) return 'London / New York overlap';
  if (h >= 16 && h < 21) return 'New York';
  if (h >= 21 || h < 7) return 'Asian';
  return 'closed';
}

export async function POST(request: Request) {
  let body: { symbols?: string[]; timeframe?: string } = {};
  try {
    body = await request.json();
  } catch {
    /* empty body is fine, defaults below */
  }

  // Scan universe: each asset class contributes instruments its own validated strategy covers.
  // Gold is included explicitly (best measured profit factor in the app), plus the liquid
  // crypto majors and the major FX pairs.
  const DEFAULT_UNIVERSE = [
    'C:XAUUSD',
    'X:BTCUSD', 'X:ETHUSD', 'X:SOLUSD', 'X:XRPUSD', 'X:ADAUSD', 'X:DOGEUSD',
    'X:LINKUSD', 'X:LTCUSD', 'X:AVAXUSD', 'X:DOTUSD', 'X:BCHUSD', 'X:MATICUSD',
    'C:EURUSD', 'C:GBPUSD', 'C:USDJPY', 'C:AUDUSD', 'C:USDCAD', 'C:USDCHF',
    'C:NZDUSD', 'C:EURGBP', 'C:EURJPY', 'C:GBPJPY',
  ];
  const supplied = (body.symbols ?? []).filter((s) => typeof s === 'string' && s.length < 24);
  const symbols = [...new Set([...supplied, ...DEFAULT_UNIVERSE])].slice(0, 60);
  const timeframe = body.timeframe ?? '1h';

  if (!symbols.length) {
    return NextResponse.json({ error: 'No symbols supplied.' }, { status: 400 });
  }

  const origin = new URL(request.url).origin;
  const skipped: { symbol: string; reason: string }[] = [];
  const candidates: { plan: TradePlan; name: string }[] = [];

  // Deep enough for a 200-period trend plus a 20-bar range on any timeframe.
  // Calendar span must be widened for markets that only trade part of the day:
  // an equity session is ~6.5h, so 260 hourly bars need ~40 weekdays.
  const needs = 380;
  const sessionFactor = 4;
  const spanSec = timeframeSpanSec(timeframe) * needs * sessionFactor;

  await Promise.all(
    symbols.map(async (symbol) => {
      try {
        const url =
          `${origin}/api/polygon/v2/aggs/ticker/${encodeURIComponent(symbol)}` +
          `/range/${rangeParts(timeframe)}/${fromDate(Math.ceil(spanSec / 86_400))}/${toDate()}?sort=asc&limit=50000`;
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) {
          skipped.push({ symbol, reason: `data unavailable (${res.status})` });
          return;
        }
        const data = (await res.json()) as { results?: { t: number; o: number; h: number; l: number; c: number; v: number }[] };
        const candles: Candle[] = (data.results ?? []).map((b) => ({
          time: Math.floor(b.t / 1000),
          open: b.o,
          high: b.h,
          low: b.l,
          close: b.c,
          volume: b.v,
        }));
        if (candles.length < 210) {
          skipped.push({ symbol, reason: `only ${candles.length} bars of history` });
          return;
        }
        const plan = analyseMarket(symbol, timeframe, candles);
        if (plan.direction === 'none') {
          skipped.push({ symbol, reason: plan.regime });
          return;
        }
        candidates.push({ plan, name: classifySymbol(symbol) });
      } catch (err) {
        skipped.push({ symbol, reason: err instanceof Error ? err.message.slice(0, 60) : 'failed' });
      }
    }),
  );

  // Rank by measured per-trade expectancy of the strategy that fired, then by confidence.
  // This is why gold wins when it fires: its strategy made 1.55%/trade at a 1.88 profit
  // factor, against crypto's 4.57%/trade at 1.43 — and FX's thin +0.25% at 1.12.
  const edgeOf = (p: TradePlan) => {
    if (!p.trackRecord) return 0;
    return p.trackRecord.perTradePct * p.trackRecord.profitFactor;
  };
  candidates.sort((a, b) => edgeOf(b.plan) - edgeOf(a.plan) || b.plan.confidence - a.plan.confidence);

  const MIN_CONFIDENCE = 55;
  const viable = candidates.filter((c) => c.plan.confidence >= MIN_CONFIDENCE);
  const best = viable[0];
  const runnerUp = viable[1];
  const rejected = candidates.length - viable.length;

  if (!best) {
    return NextResponse.json({
      session: sessionNow(),
      scanned: symbols.length,
      trade: null,
      runnerUp: null,
      skipped,
      rejected,
      minConfidence: MIN_CONFIDENCE,
      message:
        'No setup qualified on these symbols. That is a valid answer — the engine will not force a trade.',
      rejectedDetail: candidates.map((c) => ({
        symbol: c.plan.symbol,
        setup: c.plan.setup,
        confidence: c.plan.confidence,
      })),
    });
  }

  // Sizing is the trader's business. The card reports the trade in price terms and R so it
  // is useful without asking anyone for their account balance.
  const stopPct = Math.abs(best.plan.entry! - best.plan.stop!) / best.plan.entry! * 100;
  const targetPct = Math.abs(best.plan.takeProfit! - best.plan.entry!) / best.plan.entry! * 100;
  const sized = { ...best.plan, stopPct, targetPct };

  return NextResponse.json({
    session: sessionNow(),
    scanned: symbols.length,
    trade: sized,
    runnerUp: runnerUp ? { symbol: runnerUp.plan.symbol, direction: runnerUp.plan.direction, setup: runnerUp.plan.setup, confidence: runnerUp.plan.confidence } : null,
    skipped,
    rejected,
    alternatives: viable.slice(1, 4).map((c) => ({ symbol: c.plan.symbol, direction: c.plan.direction, confidence: c.plan.confidence })),
  });
}

function rangeParts(timeframe: string): string {
  const map: Record<string, string> = {
    '1m': '1/minute', '5m': '5/minute', '15m': '15/minute', '30m': '30/minute',
    '1h': '1/hour', '4h': '4/hour', '1D': '1/day', '1W': '1/week', '1M': '1/month',
  };
  return map[timeframe] ?? '1/hour';
}

function timeframeSpanSec(timeframe: string): number {
  const map: Record<string, number> = {
    '1m': 60, '5m': 300, '15m': 900, '30m': 1800,
    '1h': 3600, '4h': 14400, '1D': 86400, '1W': 604800, '1M': 2592000,
  };
  return map[timeframe] ?? 3600;
}
