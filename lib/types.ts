import type { UTCTimestamp } from 'lightweight-charts';

export type AssetClass = 'stock' | 'crypto' | 'forex' | 'index';

export type Timeframe =
  | '1m'
  | '5m'
  | '15m'
  | '30m'
  | '1h'
  | '4h'
  | '1D'
  | '1W'
  | '1M';

export type ChartType = 'candles' | 'bars' | 'line' | 'area';

export type IndicatorId =
  | 'sma20'
  | 'ema50'
  | 'ema200'
  | 'bbands'
  | 'vwap'
  | 'volume'
  | 'rsi'
  | 'macd'
  | 'atr';

export type LayoutId = '1' | '2h' | '2v' | '3' | '4';
export type ChartTimeZone = 'local' | 'UTC' | 'America/New_York' | 'Australia/Brisbane';
export type TradingSession = 'all' | 'regular';

export type DrawingTool = 'cursor' | 'trendline' | 'ray' | 'hline' | 'rect' | 'fib';
export type DrawingKind = Exclude<DrawingTool, 'cursor'>;

export interface Candle {
  time: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  /** Internal: this bar was created by the live stream (its volume is accumulated from trades). */
  streamed?: true;
}

/** A drawing anchor, stored in time/price space so it survives zoom, scroll and resize. */
export interface DrawingPoint {
  /** Bar time in Unix seconds. */
  time: number;
  price: number;
}

/**
 * Per-drawing appearance, mirroring the parts of TradingView's drawing settings
 * dialog that actually change what you see. Everything is optional so drawings
 * saved before this existed still load and render with the defaults.
 */
export type LineStyleName = 'solid' | 'dashed' | 'dotted';
export type ExtendMode = 'none' | 'left' | 'right' | 'both';
export type TextAlign = 'left' | 'center' | 'right';

export interface DrawingStyle {
  color?: string;
  /** Stroke width in px. */
  width?: number;
  lineStyle?: LineStyleName;
  /** Horizontal lines and rectangles can stretch past their anchors. */
  extend?: ExtendMode;
  /** Used by the rectangle's middle line. */
  middleLine?: { show?: boolean; color?: string; style?: LineStyleName };
  background?: { show?: boolean; color?: string; opacity?: number };
  text?: {
    show?: boolean;
    content?: string;
    color?: string;
    size?: number;
    align?: TextAlign;
  };
  /** Show the price scale label for horizontal lines and rect edges. */
  priceLabel?: boolean;
}

export interface Drawing {
  id: string;
  kind: DrawingKind;
  points: DrawingPoint[];
  color: string;
  style?: DrawingStyle;
}

export interface PaneState {
  id: string;
  symbol: string;
  name: string;
  assetClass: AssetClass;
  timeframe: Timeframe;
  chartType: ChartType;
  indicators: IndicatorId[];
  drawings: Drawing[];
  undoStack: Drawing[][];
  timeZone: ChartTimeZone;
  sessionBreaks: boolean;
  session: TradingSession;
}

export interface SymbolInfo {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  exchange?: string;
  type?: string;
}

export interface Quote {
  price: number | null;
  change: number | null;
  changePct: number | null;
  updatedAt: number;
}
