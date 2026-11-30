import type { Candle, IndicatorId } from './types';

/** A series aligned with the candles array; null where the indicator is not yet defined. */
export type Series = (number | null)[];

export interface IndicatorDef {
  id: IndicatorId;
  name: string;
  short: string;
  color: string;
  /** `main` overlays on the price pane; `sub` gets its own pane. */
  pane: 'main' | 'sub';
  /** Fraction of the chart height used when rendered in a sub-pane. */
  height?: number;
}

export const INDICATORS: IndicatorDef[] = [
  { id: 'sma20', name: 'Simple Moving Average (20)', short: 'SMA 20', color: '#ffb74d', pane: 'main' },
  { id: 'ema50', name: 'Exponential Moving Average (50)', short: 'EMA 50', color: '#ba68c8', pane: 'main' },
  { id: 'ema200', name: 'Exponential Moving Average (200)', short: 'EMA 200', color: '#4fc3f7', pane: 'main' },
  { id: 'bbands', name: 'Bollinger Bands (20, 2)', short: 'BB 20 2', color: '#90a4ae', pane: 'main' },
  { id: 'vwap', name: 'VWAP (session anchored)', short: 'VWAP', color: '#00acc1', pane: 'main' },
  { id: 'volume', name: 'Volume', short: 'Vol', color: '#787b86', pane: 'main' },
  { id: 'rsi', name: 'Relative Strength Index (14)', short: 'RSI 14', color: '#ab47bc', pane: 'sub', height: 0.22 },
  { id: 'macd', name: 'MACD (12, 26, 9)', short: 'MACD', color: '#2962ff', pane: 'sub', height: 0.24 },
  { id: 'atr', name: 'Average True Range (14)', short: 'ATR 14', color: '#e57373', pane: 'sub', height: 0.18 },
];

export function indicatorDef(id: IndicatorId): IndicatorDef {
  return INDICATORS.find((i) => i.id === id) ?? INDICATORS[0];
}

export function sma(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let prev = 0;
  for (let i = 0; i < period; i++) prev += values[i];
  prev /= period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function rsi(closes: number[], period = 14): Series {
  const out: Series = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(d, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function trueRange(c: Candle[], i: number): number {
  if (i === 0) return c[0].high - c[0].low;
  const prevClose = c[i - 1].close;
  return Math.max(c[i].high - c[i].low, Math.abs(c[i].high - prevClose), Math.abs(c[i].low - prevClose));
}

export function atr(candles: Candle[], period = 14): Series {
  const out: Series = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += trueRange(candles, i);
  let prev = sum / period;
  out[period] = prev;
  for (let i = period + 1; i < candles.length; i++) {
    prev = (prev * (period - 1) + trueRange(candles, i)) / period;
    out[i] = prev;
  }
  return out;
}

export interface MacdResult {
  macd: Series;
  signal: Series;
  hist: Series;
}

export function macd(closes: number[], fast = 12, slow = 26, signalPeriod = 9): MacdResult {
  const fastEma = ema(closes, fast);
  const slowEma = ema(closes, slow);
  const macdLine: Series = closes.map((_, i) => {
    const f = fastEma[i];
    const s = slowEma[i];
    return f != null && s != null ? f - s : null;
  });
  const start = macdLine.findIndex((v) => v != null);
  const signal: Series = new Array(closes.length).fill(null);
  if (start >= 0) {
    const compact = macdLine.slice(start).map((v) => v as number);
    const sig = ema(compact, signalPeriod);
    for (let i = 0; i < sig.length; i++) signal[start + i] = sig[i];
  }
  const hist: Series = macdLine.map((v, i) => {
    const s = signal[i];
    return v != null && s != null ? v - s : null;
  });
  return { macd: macdLine, signal, hist };
}

export interface BollingerResult {
  upper: Series;
  middle: Series;
  lower: Series;
}

export function bollinger(closes: number[], period = 20, mult = 2): BollingerResult {
  const middle = sma(closes, period);
  const upper: Series = new Array(closes.length).fill(null);
  const lower: Series = new Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    const m = middle[i];
    if (m == null) continue;
    let acc = 0;
    for (let j = i - period + 1; j <= i; j++) acc += (closes[j] - m) ** 2;
    const sd = Math.sqrt(acc / period);
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
  }
  return { upper, middle, lower };
}

/** Session-anchored VWAP: accumulates from the first bar of each UTC day. */
export function vwap(candles: Candle[]): Series {
  let day = '';
  let cumPV = 0;
  let cumV = 0;
  return candles.map((c) => {
    const d = new Date(c.time * 1000).toISOString().slice(0, 10);
    if (d !== day) {
      day = d;
      cumPV = 0;
      cumV = 0;
    }
    const v = c.volume ?? 0;
    const typical = (c.high + c.low + c.close) / 3;
    cumPV += typical * v;
    cumV += v;
    return cumV > 0 ? cumPV / cumV : null;
  });
}
