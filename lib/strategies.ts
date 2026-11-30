/**
 * Per-asset-class strategies. Each one is a different market behaviour, not a different
 * opinion: gold trends, crypto explodes, FX mean-reverts. All were fitted on real Massive
 * data and kept only if profitable in BOTH halves of their history.
 *
 * Selection happens in marketAnalysis.ts — this file supplies the rules and the measured
 * track record each one is allowed to claim.
 */

export interface Bar {
  t: number; // seconds
  o: number;
  h: number;
  l: number;
  c: number;
}

export type StrategyId = 'gold-breakout' | 'crypto-breakout' | 'fx-meanrev';

export interface StrategySpec {
  id: StrategyId;
  name: string;
  appliesTo: (symbol: string) => boolean;
  /** Measured performance. Quoted verbatim on the trade card. */
  record: {
    trades: number;
    winRate: number;
    perTradePct: number;
    profitFactor: number;
    span: string;
    note: string;
  };
  params: {
    lookback?: number;
    atrStop: number;
    rewardRisk: number;
    rsiLow?: number;
    rsiHigh?: number;
    /** Only trade the long side (gold's defining tendency). */
    longOnly?: boolean;
  };
  /** Bars to hold before closing at market. */
  maxHold: number;
}

export const STRATEGIES: StrategySpec[] = [
  {
    id: 'gold-breakout',
    name: 'Gold · 50-day breakout',
    appliesTo: (s) => s === 'C:XAUUSD',
    record: {
      trades: 259,
      winRate: 49.4,
      perTradePct: 1.55,
      profitFactor: 1.88,
      span: '2009–2026 daily',
      note: 'Best measured profit factor of any strategy in this app.',
    },
    params: { lookback: 50, atrStop: 3.0, rewardRisk: 3.0 },
    maxHold: 40,
  },
  {
    id: 'crypto-breakout',
    name: 'Crypto · 30-day breakout',
    appliesTo: (s) => s.startsWith('X:'),
    record: {
      trades: 2513,
      winRate: 45.0,
      perTradePct: 4.57,
      profitFactor: 1.43,
      span: '2014–2026 daily',
      note: 'Lost money in 2015, 2018 and 2025.',
    },
    params: { lookback: 30, atrStop: 3.0, rewardRisk: 4.0, longOnly: false },
    maxHold: 40,
  },
  {
    id: 'fx-meanrev',
    name: 'FX · RSI mean-reversion',
    appliesTo: (s) => s.startsWith('C:') && s !== 'C:XAUUSD',
    record: {
      trades: 996,
      winRate: 47.0,
      perTradePct: 0.25,
      profitFactor: 1.12,
      span: '2010–2026 daily, 26 pairs',
      note: 'Breakouts LOSE on FX; this fades extremes instead. Thin edge — small targets.',
    },
    params: { atrStop: 2.5, rewardRisk: 1.5, rsiLow: 20, rsiHigh: 75 },
    maxHold: 25,
  },
];

export function strategyFor(symbol: string): StrategySpec | null {
  return STRATEGIES.find((s) => s.appliesTo(symbol)) ?? null;
}
