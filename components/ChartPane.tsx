'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from 'react';
import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type BarData,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type LineSeriesPartialOptions,
  type LineWidth,
  type MouseEventParams,
  type PriceFormatBuiltIn,
  type Time,
  type UTCTimestamp,
  TickMarkType,
} from 'lightweight-charts';
import { Check, ChevronRight, LoaderCircle, RefreshCw, RotateCcw, Settings2, Trash, TriangleExclamationPoint, X } from 'lucide-react';
import { useAggregates } from '@/lib/useAggregates';
import { useDrawingInput, type DrawingInputHandlers } from '@/lib/useDrawingInput';
import DrawingSettings from './DrawingSettings';
import { polygonFetch } from '@/lib/polygonFetch';
import { ASSET_CLASS_COLORS, displaySymbol, pricePrecisionFor } from '@/lib/symbols';
import { formatChange, formatPct, formatPrice, formatVolume } from '@/lib/format';
import { drawingToolDef } from '@/lib/drawings';
import { barCloseTime, brisbaneGold4hBucketStart, formatCountdown, marketStatus, tfSeconds } from '@/lib/timeframes';
import { atr, bollinger, ema, indicatorDef, macd, rsi, sma, vwap, type Series } from '@/lib/indicators';
import type { Candle, ChartTimeZone, ChartType, IndicatorId, PaneState, Timeframe } from '@/lib/types';
import { saveDrawings, useTerminal } from './terminal-store';
import { DrawingsPrimitive } from './chart/DrawingsPrimitive';

type MainSeries = ISeriesApi<'Candlestick'> | ISeriesApi<'Bar'> | ISeriesApi<'Line'> | ISeriesApi<'Area'>;
type IndicatorSeries = ISeriesApi<'Line'> | ISeriesApi<'Histogram'>;

const FONT = '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, "Segoe UI", sans-serif';

const THEME = {
  bg: '#131722',
  text: '#d1d4dc',
  muted: '#787b86',
  up: '#26a69a',
  down: '#ef5350',
  grid: 'rgba(42, 46, 57, 0.5)',
  border: '#2a2e39',
  crosshair: '#758696',
  labelBg: '#363a45',
  accent: '#2962ff',
};

const INTRADAY: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h'];

interface HoverInfo {
  time: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number | null;
  prevClose: number | null;
  ind: Record<string, string>;
}

function priceFormat(precision: number): PriceFormatBuiltIn {
  return { type: 'price', precision, minMove: 10 ** -precision };
}

function toLineData(times: Time[], values: Series): LineData<Time>[] {
  const out: LineData<Time>[] = [];
  for (let i = 0; i < times.length; i++) {
    const v = values[i];
    if (v != null) out.push({ time: times[i], value: v });
  }
  return out;
}

function valueMap(times: Time[], values: Series, precision: number): Map<number, string> {
  const map = new Map<number, string>();
  for (let i = 0; i < times.length; i++) {
    const v = values[i];
    if (v != null) map.set(times[i] as number, formatPrice(v, precision));
  }
  return map;
}

function histColor(hist: Series, i: number): string {
  const v = hist[i] ?? 0;
  const prev = i > 0 ? hist[i - 1] ?? 0 : 0;
  if (v >= 0) return v >= prev ? THEME.up : 'rgba(38, 166, 154, 0.5)';
  return v <= prev ? THEME.down : 'rgba(239, 83, 80, 0.5)';
}

function sameValues(a: Record<string, string>, b: Record<string, string>): boolean {
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  for (const k of ak) if (a[k] !== b[k]) return false;
  return true;
}

function sameIds(a: IndicatorId[], b: IndicatorId[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

function createMainSeries(chart: IChartApi, type: ChartType, precision: number): MainSeries {
  const pf = priceFormat(precision);
  switch (type) {
    case 'candles':
      return chart.addSeries(CandlestickSeries, {
        upColor: THEME.up,
        downColor: THEME.down,
        borderVisible: false,
        wickUpColor: THEME.up,
        wickDownColor: THEME.down,
        priceFormat: pf,
      });
    case 'bars':
      return chart.addSeries(BarSeries, { upColor: THEME.up, downColor: THEME.down, thinBars: false, priceFormat: pf });
    case 'line':
      return chart.addSeries(LineSeries, { color: THEME.accent, lineWidth: 2, priceFormat: pf });
    case 'area':
      return chart.addSeries(AreaSeries, {
        lineColor: THEME.accent,
        topColor: 'rgba(41, 98, 255, 0.28)',
        bottomColor: 'rgba(41, 98, 255, 0.02)',
        lineWidth: 2,
        priceFormat: pf,
      });
  }
}

function setMainData(series: MainSeries, type: ChartType, candles: Candle[]): void {
  switch (type) {
    case 'candles': {
      const data: CandlestickData<Time>[] = candles.map(({ time, open, high, low, close }) => ({ time, open, high, low, close }));
      (series as ISeriesApi<'Candlestick'>).setData(data);
      return;
    }
    case 'bars': {
      const data: BarData<Time>[] = candles.map(({ time, open, high, low, close }) => ({ time, open, high, low, close }));
      (series as ISeriesApi<'Bar'>).setData(data);
      return;
    }
    case 'line': {
      const data: LineData<Time>[] = candles.map(({ time, close }) => ({ time, value: close }));
      (series as ISeriesApi<'Line'>).setData(data);
      return;
    }
    case 'area': {
      const data: LineData<Time>[] = candles.map(({ time, close }) => ({ time, value: close }));
      (series as ISeriesApi<'Area'>).setData(data);
    }
  }
}

/** Streams a single (last or newly appended) bar into the series without repainting everything. */
function updateMainBar(series: MainSeries, type: ChartType, c: Candle): void {
  switch (type) {
    case 'candles':
      (series as ISeriesApi<'Candlestick'>).update({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close });
      return;
    case 'bars':
      (series as ISeriesApi<'Bar'>).update({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close });
      return;
    case 'line':
      (series as ISeriesApi<'Line'>).update({ time: c.time, value: c.close });
      return;
    case 'area':
      (series as ISeriesApi<'Area'>).update({ time: c.time, value: c.close });
  }
}

/** True when the first `count` bars of both lists are identical objects (the streamed-update case). */
function samePrefix(a: Candle[], b: Candle[], count: number): boolean {
  for (let i = 0; i < count; i++) if (a[i] !== b[i] || (a[i].time as number) !== (b[i].time as number)) return false;
  return true;
}

function dateFromChartTime(time: Time): Date {
  if (typeof time === 'number') return new Date(time * 1000);
  if (typeof time === 'string') return new Date(`${time}T00:00:00Z`);
  return new Date(Date.UTC(time.year, time.month - 1, time.day));
}

function timeZoneOptions(zone: ChartTimeZone): Intl.DateTimeFormatOptions {
  return zone === 'local' ? {} : { timeZone: zone };
}

function formatAxisTick(time: Time, mark: TickMarkType, locale: string, zone: ChartTimeZone): string {
  const date = dateFromChartTime(time);
  const parts: Intl.DateTimeFormatOptions =
    mark === TickMarkType.Year
      ? { year: 'numeric' }
      : mark === TickMarkType.Month
        ? { month: 'short', year: '2-digit' }
        : mark === TickMarkType.DayOfMonth
          ? { month: 'short', day: '2-digit' }
          : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  return new Intl.DateTimeFormat(locale, { ...parts, ...timeZoneOptions(zone) }).format(date);
}

function formatCrosshairTime(time: Time, zone: ChartTimeZone): string {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short', day: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23', ...timeZoneOptions(zone),
  }).format(dateFromChartTime(time));
}

function regularSessionCandles(candles: Candle[], timeframe: Timeframe, assetClass: PaneState['assetClass'], session: PaneState['session']): Candle[] {
  if (session !== 'regular' || (assetClass !== 'stock' && assetClass !== 'index') || tfSeconds(timeframe) > 1800) return candles;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  return candles.filter((c) => {
    const fields = parts.formatToParts(new Date((c.time as number) * 1000));
    const hour = Number(fields.find((p) => p.type === 'hour')?.value ?? 0);
    const minute = Number(fields.find((p) => p.type === 'minute')?.value ?? 0);
    const at = hour * 60 + minute;
    return at >= 9 * 60 + 30 && at < 16 * 60;
  });
}

interface SessionBoundary {
  before: Time;
  after: Time;
}

function sessionBoundaries(candles: Candle[], timeframe: Timeframe, enabled: boolean, symbol: string): SessionBoundary[] {
  const step = tfSeconds(timeframe);
  if (!enabled || step >= 86_400 || candles.length < 2) return [];
  const boundaries: SessionBoundary[] = [];
  if (symbol === 'C:XAUUSD' && timeframe === '4h') {
    // A 09:00 Brisbane open is 23:00 UTC. Draw the line at the boundary immediately before that bar.
    for (let i = 1; i < candles.length && boundaries.length < 1_000; i++) {
      const before = candles[i - 1].time as number;
      const after = candles[i].time as number;
      if (brisbaneGold4hBucketStart(after) === after && ((after % 86_400) + 86_400) % 86_400 === 23 * 3_600) {
        boundaries.push({ before: before as UTCTimestamp, after: after as UTCTimestamp });
      }
    }
    return boundaries;
  }
  const maxGap = 4 * 86_400;
  for (let i = 1; i < candles.length && boundaries.length < 1_000; i++) {
    const before = candles[i - 1].time as number;
    const after = candles[i].time as number;
    const span = after - before;
    if (span > step * 1.5 && span <= maxGap) {
      boundaries.push({ before: before as UTCTimestamp, after: after as UTCTimestamp });
    }
  }
  return boundaries;
}

// ---- indicator computation ------------------------------------------------------------------

interface LineSpec {
  type: 'line';
  values: Series;
  color: string;
  lineWidth: LineWidth;
  lineStyle?: LineStyle;
  pane: number;
  overlayScale?: string;
  margins?: { top: number; bottom: number };
  guideLines?: number[];
}

interface HistSpec {
  type: 'hist';
  data: HistogramData<Time>[];
  priceFormat: PriceFormatBuiltIn;
  pane: number;
  overlayScale?: string;
  margins?: { top: number; bottom: number };
}

type IndicatorSpec = LineSpec | HistSpec;

interface Computed {
  specs: IndicatorSpec[];
  /** Legend values per indicator: bar time → formatted value. */
  legend: Map<IndicatorId, Map<number, string>>;
  /** Number of dedicated sub-panes (RSI, MACD, ATR). */
  subPanes: number;
}

function computeIndicators(ids: IndicatorId[], candles: Candle[], precision: number): Computed {
  const specs: IndicatorSpec[] = [];
  const legend = new Map<IndicatorId, Map<number, string>>();
  const times: Time[] = candles.map((c) => c.time);
  const closes = candles.map((c) => c.close);
  const pf = priceFormat(precision);
  let sub = 0;

  const line = (values: Series, spec: Omit<LineSpec, 'type' | 'values'>) => specs.push({ type: 'line', values, ...spec });

  for (const id of ids) {
    const color = indicatorDef(id).color;
    switch (id) {
      case 'sma20': {
        const v = sma(closes, 20);
        line(v, { color, lineWidth: 1, pane: 0, overlayScale: id });
        legend.set(id, valueMap(times, v, precision));
        break;
      }
      case 'ema50': {
        const v = ema(closes, 50);
        line(v, { color, lineWidth: 1, pane: 0, overlayScale: id });
        legend.set(id, valueMap(times, v, precision));
        break;
      }
      case 'ema200': {
        const v = ema(closes, 200);
        line(v, { color, lineWidth: 1, pane: 0, overlayScale: id });
        legend.set(id, valueMap(times, v, precision));
        break;
      }
      case 'vwap': {
        const v = vwap(candles);
        line(v, { color, lineWidth: 2, pane: 0, overlayScale: id });
        legend.set(id, valueMap(times, v, precision));
        break;
      }
      case 'bbands': {
        const b = bollinger(closes, 20, 2);
        line(b.upper, { color, lineWidth: 1, lineStyle: LineStyle.Dashed, pane: 0, overlayScale: id });
        line(b.middle, { color, lineWidth: 1, pane: 0, overlayScale: id });
        line(b.lower, { color, lineWidth: 1, lineStyle: LineStyle.Dashed, pane: 0, overlayScale: id });
        legend.set(id, valueMap(times, b.middle, precision));
        break;
      }
      case 'volume': {
        const data: HistogramData<Time>[] = candles.map((c) => ({
          time: c.time,
          value: c.volume ?? 0,
          color: c.close >= c.open ? 'rgba(38, 166, 154, 0.45)' : 'rgba(239, 83, 80, 0.45)',
        }));
        specs.push({ type: 'hist', data, priceFormat: { type: 'volume', precision: 0, minMove: 1 }, pane: 0, overlayScale: 'volume', margins: { top: 0.82, bottom: 0 } });
        legend.set(
          id,
          new Map(candles.map((c) => [c.time as number, formatVolume(c.volume ?? 0)])),
        );
        break;
      }
      case 'rsi': {
        sub += 1;
        const v = rsi(closes, 14);
        line(v, { color, lineWidth: 1, pane: sub, margins: { top: 0.15, bottom: 0.15 }, guideLines: [70, 30] });
        legend.set(id, valueMap(times, v, 2));
        break;
      }
      case 'macd': {
        sub += 1;
        const m = macd(closes);
        specs.push({
          type: 'hist',
          data: times.map((t, i) => ({ time: t, value: m.hist[i] ?? 0, color: histColor(m.hist, i) })),
          priceFormat: pf,
          pane: sub,
        });
        line(m.macd, { color: THEME.accent, lineWidth: 1, pane: sub });
        line(m.signal, { color: '#ff9800', lineWidth: 1, pane: sub });
        legend.set(id, valueMap(times, m.macd, precision));
        break;
      }
      case 'atr': {
        sub += 1;
        const v = atr(candles, 14);
        line(v, { color, lineWidth: 1, pane: sub });
        legend.set(id, valueMap(times, v, precision));
        break;
      }
    }
  }
  return { specs, legend, subPanes: sub };
}

/**
 * Keeps the indicator series (and their sub-panes) in sync with the selected indicator set.
 * When the set is unchanged, existing series are updated in place — no pane churn on live refresh.
 */
class IndicatorManager {
  private series: IndicatorSeries[] = [];
  private outputs = new Map<IndicatorId, Map<number, string>>();
  private ids: IndicatorId[] = [];
  private subPanes = 0;

  constructor(private readonly chart: IChartApi) {}

  get(id: IndicatorId): Map<number, string> | undefined {
    return this.outputs.get(id);
  }

  private clear() {
    for (const s of this.series) {
      try {
        this.chart.removeSeries(s);
      } catch {
        /* already removed */
      }
    }
    this.series = [];
    this.outputs.clear();
    const panes = this.chart.panes();
    for (let i = panes.length - 1; i >= 1; i--) {
      try {
        this.chart.removePane(i);
      } catch {
        /* already removed */
      }
    }
  }

  build(ids: IndicatorId[], candles: Candle[], precision: number): boolean {
    if (!candles.length) {
      this.clear();
      this.ids = [];
      this.subPanes = 0;
      return true;
    }
    const computed = computeIndicators(ids, candles, precision);

    if (sameIds(ids, this.ids) && this.series.length === computed.specs.length) {
      // Same indicator set: refresh data in place.
      this.outputs = computed.legend;
      computed.specs.forEach((spec, i) => {
        const s = this.series[i];
        if (spec.type === 'hist') (s as ISeriesApi<'Histogram'>).setData(spec.data);
        else (s as ISeriesApi<'Line'>).setData(toLineData(candles.map((c) => c.time), spec.values));
      });
      return false;
    }

    // NB: clear() empties the *current* outputs map, so install the new one only afterwards.
    this.clear();
    this.outputs = computed.legend;
    this.ids = [...ids];
    this.subPanes = computed.subPanes;
    const pf = priceFormat(precision);
    for (const spec of computed.specs) {
      if (spec.type === 'hist') {
        const s = this.chart.addSeries(
          HistogramSeries,
          {
            priceFormat: spec.priceFormat,
            priceScaleId: spec.overlayScale ?? 'right',
            priceLineVisible: false,
            lastValueVisible: false,
          },
          spec.pane,
        );
        s.setData(spec.data);
        if (spec.margins) s.priceScale().applyOptions({ scaleMargins: spec.margins });
        this.series.push(s);
      } else {
        const s = this.chart.addSeries(
          LineSeries,
          {
            color: spec.color,
            lineWidth: spec.lineWidth,
            lineStyle: spec.lineStyle,
            priceLineVisible: false,
            lastValueVisible: spec.pane > 0,
            crosshairMarkerVisible: false,
            priceFormat: pf,
            priceScaleId: spec.overlayScale ?? 'right',
          },
          spec.pane,
        );
        s.setData(toLineData(candles.map((c) => c.time), spec.values));
        if (spec.margins) s.priceScale().applyOptions({ scaleMargins: spec.margins });
        for (const level of spec.guideLines ?? []) {
          s.createPriceLine({ price: level, color: THEME.muted, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: '' });
        }
        this.series.push(s);
      }
    }
    return true;
  }

  /**
   * Size sub-panes proportional to the chart height; the main pane takes the rest.
   * Sets stretch factors for every pane directly — they are relative, so this is immune
   * to the stale heights a freshly created pane has until the chart's next layout pass.
   */
  relayout(containerHeight: number) {
    const subIds = this.ids.filter((id) => indicatorDef(id).pane === 'sub');
    const panes = this.chart.panes();
    if (!subIds.length || panes.length < 2 || !containerHeight) return;
    let remaining = containerHeight;
    let idx = 1;
    for (const id of subIds) {
      const pane = panes[idx++];
      if (!pane) continue;
      const fraction = indicatorDef(id).height ?? 0.2;
      const height = Math.max(60, Math.round(containerHeight * fraction));
      pane.setStretchFactor(height);
      remaining -= height;
    }
    panes[0].setStretchFactor(Math.max(60, remaining));
  }
}

function Overlay({ children }: { children: ReactNode }) {
  return <div className="absolute inset-0 z-20 flex items-center justify-center bg-tv-bg/55">{children}</div>;
}

interface CountdownProps {
  containerRef: RefObject<HTMLDivElement | null>;
  seriesRef: RefObject<MainSeries | null>;
  candles: Candle[];
  timeframe: Timeframe;
  assetClass: PaneState['assetClass'];
  symbol: string;
}

/**
 * TradingView-style countdown to the close of the current bar, drawn on the price axis directly
 * under the last-price label. Only shown while the market is open; ticks once a second.
 */
function BarCountdown({ containerRef, seriesRef, candles, timeframe, assetClass, symbol }: CountdownProps) {
  const lastRef = useRef<Candle | null>(null);
  lastRef.current = candles.length ? candles[candles.length - 1] : null;
  const [now, setNow] = useState(() => Date.now());
  const [y, setY] = useState<number | null>(null);

  // y of the latest close on the price axis; re-placed every second and whenever data/size changes.
  const place = useCallback(() => {
    const last = lastRef.current;
    setNow(Date.now());
    setY(last ? (seriesRef.current?.priceToCoordinate(last.close) ?? null) : null);
  }, [seriesRef]);

  useEffect(place, [place]);
  useEffect(() => {
    const handle = setInterval(place, 1000);
    const el = containerRef.current;
    const observer = el ? new ResizeObserver(place) : null;
    if (el && observer) observer.observe(el);
    return () => {
      clearInterval(handle);
      observer?.disconnect();
    };
  }, [place, containerRef]);
  // Reposition as soon as new bars/ticks arrive (the series scale may have changed).
  useEffect(() => {
    const id = requestAnimationFrame(place);
    return () => cancelAnimationFrame(id);
  }, [candles, place]);

  const last = lastRef.current;
  if (!last || y == null) return null;
  if (marketStatus(assetClass, new Date(now)) !== 'open') return null;
  const closeAt = barCloseTime(timeframe, assetClass, last.time as number, now, symbol === 'C:XAUUSD' && timeframe === '4h');
  if (closeAt == null) return null;
  const remaining = closeAt - now;
  if (remaining <= 0 || remaining > 400 * 86_400_000) return null;

  return (
    <div
      className="pointer-events-none absolute right-[5px] z-10 rounded-[3px] border border-tv-border bg-tv-panel-2 px-1.5 text-[11px] font-medium leading-[18px] tabular-nums text-tv-text shadow-sm"
      style={{ top: Math.round(y) + 13 }}
      title="Time until the current bar closes"
    >
      {formatCountdown(remaining)}
    </div>
  );
}

interface Props {
  pane: PaneState;
  active: boolean;
  registerController: (id: string, controller: DrawingsPrimitive) => void;
  unregisterController: (id: string) => void;
  registerResetHandler: (id: string, reset: () => void) => void;
  unregisterResetHandler: (id: string) => void;
}

export default function ChartPane({ pane, active, registerController, unregisterController, registerResetHandler, unregisterResetHandler }: Props) {
  const { updatePane, openSearch, setActivePane, tool, setTool } = useTerminal();

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<MainSeries | null>(null);
  const primRef = useRef<DrawingsPrimitive | null>(null);
  const mgrRef = useRef<IndicatorManager | null>(null);
  const candlesRef = useRef<Candle[]>([]);
  const rangeKeyRef = useRef('');
  const precisionRef = useRef(2);
  const legendRef = useRef<(index: number) => void>(() => undefined);

  const paneRef = useRef(pane);
  paneRef.current = pane;
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const updatePaneRef = useRef(updatePane);
  updatePaneRef.current = updatePane;
  const setToolRef = useRef(setTool);
  setToolRef.current = setTool;
  const registerRef = useRef(registerController);
  registerRef.current = registerController;
  const unregisterRef = useRef(unregisterController);
  unregisterRef.current = unregisterController;
  const registerResetRef = useRef(registerResetHandler);
  registerResetRef.current = registerResetHandler;
  const unregisterResetRef = useRef(unregisterResetHandler);
  unregisterResetRef.current = unregisterResetHandler;

  const resetView = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.timeScale().fitContent();
    seriesRef.current?.priceScale().setAutoScale(true);
  }, []);
  const resetTimeScale = useCallback(() => chartRef.current?.timeScale().fitContent(), []);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; kind: 'chart' | 'axis' } | null>(null);
  /** Which drawing is currently selected, so it can be deleted without a keyboard. */
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  /** The drawing whose settings dialog is open. */
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const [submenu, setSubmenu] = useState<'timezone' | 'session' | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const axisTouchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const axisTouchStartRef = useRef<{ x: number; y: number } | null>(null);
  const axisLongPressTriggeredRef = useRef(false);
  const suppressTouchClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { candles: rawCandles, status, error, retry, streaming } = useAggregates(pane.symbol, pane.timeframe, pane.assetClass);
  const candles = useMemo(
    () => regularSessionCandles(rawCandles, pane.timeframe, pane.assetClass, pane.session),
    [rawCandles, pane.timeframe, pane.assetClass, pane.session],
  );
  const breakBoundaries = useMemo(() => sessionBoundaries(candles, pane.timeframe, pane.sessionBreaks, pane.symbol), [candles, pane.timeframe, pane.sessionBreaks, pane.symbol]);
  const [sessionMarkers, setSessionMarkers] = useState<number[]>([]);
  const [precision, setPrecision] = useState(2);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  precisionRef.current = precision;

  // Derive display precision from the latest close.
  const lastClose = candles.length ? candles[candles.length - 1].close : null;
  useEffect(() => {
    if (lastClose == null) return;
    const next = pricePrecisionFor(lastClose, pane.assetClass);
    setPrecision((p) => (p === next ? p : next));
  }, [lastClose, pane.assetClass]);

  // Fill in a company name for plain stock tickers picked outside the search dialog.
  useEffect(() => {
    if (pane.name || pane.assetClass !== 'stock') return;
    let cancelled = false;
    polygonFetch(`/api/polygon/v3/reference/tickers/${encodeURIComponent(pane.symbol)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { results?: { name?: string } } | null) => {
        if (!cancelled && d?.results?.name) updatePaneRef.current(pane.id, { name: d.results.name });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [pane.symbol, pane.name, pane.assetClass, pane.id]);

  // 1) Create the chart, the drawing primitive and the indicator manager (once).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: THEME.bg },
        textColor: THEME.text,
        fontFamily: FONT,
        fontSize: 12,
      },
      grid: { vertLines: { color: THEME.grid }, horzLines: { color: THEME.grid } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: THEME.crosshair, labelBackgroundColor: THEME.labelBg },
        horzLine: { color: THEME.crosshair, labelBackgroundColor: THEME.labelBg },
      },
      rightPriceScale: { borderColor: THEME.border, scaleMargins: { top: 0.1, bottom: 0.08 } },
      timeScale: {
        borderColor: THEME.border,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        barSpacing: 7,
        minBarSpacing: 0.5,
      },
      localization: { locale: 'en-US' },
    });

    const primitive = new DrawingsPrimitive();
    primitive.handlers = {
      onCommit: (drawings) => {
        const p = paneRef.current;
        if (drawings === p.drawings) return;
        saveDrawings(p.symbol, drawings);
        updatePaneRef.current(p.id, { drawings, undoStack: [...p.undoStack.slice(-49), p.drawings] });
      },
      onSelect: (id) => setSelectedDrawingId(id),
      onToolFinished: () => setToolRef.current('cursor'),
    };

    const updateLegend = (index: number) => {
      const cs = candlesRef.current;
      if (!cs.length) return;
      const idx = Math.max(0, Math.min(cs.length - 1, index));
      const c = cs[idx];
      const prev = idx > 0 ? cs[idx - 1] : undefined;
      const ind: Record<string, string> = {};
      for (const id of paneRef.current.indicators) {
        const v = mgrRef.current?.get(id)?.get(c.time as number);
        if (v != null) ind[id] = v;
      }
      const next: HoverInfo = {
        time: c.time as number,
        o: c.open,
        h: c.high,
        l: c.low,
        c: c.close,
        v: c.volume ?? null,
        prevClose: prev?.close ?? null,
        ind,
      };
      setHover((h) =>
        h && h.time === next.time && h.c === next.c && h.v === next.v && h.prevClose === next.prevClose && sameValues(h.ind, next.ind)
          ? h
          : next,
      );
    };
    legendRef.current = updateLegend;

    const onCrosshair = (param: MouseEventParams<Time>) => {
      const cs = candlesRef.current;
      if (!cs.length) return;
      let idx = cs.length - 1;
      if (param.time != null) {
        const t = param.time as number;
        let lo = 0;
        let hi = cs.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if ((cs[mid].time as number) <= t) lo = mid;
          else hi = mid - 1;
        }
        idx = lo;
      }
      updateLegend(idx);
    };
    chart.subscribeCrosshairMove(onCrosshair);

    chartRef.current = chart;
    registerResetRef.current(pane.id, resetView);
    primRef.current = primitive;
    mgrRef.current = new IndicatorManager(chart);
    registerRef.current(pane.id, primitive);

    const observer = new ResizeObserver(() => mgrRef.current?.relayout(el.clientHeight));
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.unsubscribeCrosshairMove(onCrosshair);
      chart.remove();
      legendRef.current = () => undefined;
      unregisterResetRef.current(pane.id);
      chartRef.current = null;
      seriesRef.current = null;
      primRef.current = null;
      mgrRef.current = null;
      unregisterRef.current(pane.id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2) (Re)create the main series when the chart type changes.
  useEffect(() => {
    const chart = chartRef.current;
    const prim = primRef.current;
    if (!chart || !prim) return;
    const previous = seriesRef.current;
    if (previous) {
      try {
        previous.detachPrimitive(prim);
      } catch {
        /* ignore */
      }
      try {
        chart.removeSeries(previous);
      } catch {
        /* ignore */
      }
    }
    const series = createMainSeries(chart, pane.chartType, precisionRef.current);
    series.attachPrimitive(prim);
    seriesRef.current = series;
    prim.setTool(toolRef.current);
  }, [pane.chartType]);

  // Keep time-axis and crosshair labels in the selected time zone.
  useEffect(() => {
    chartRef.current?.applyOptions({
      timeScale: { tickMarkFormatter: (time: Time, mark: TickMarkType, locale: string) => formatAxisTick(time, mark, locale, pane.timeZone) },
      localization: { timeFormatter: (time: Time) => formatCrosshairTime(time, pane.timeZone) },
    });
  }, [pane.timeZone]);

  // Paint slim vertical markers at session reopens without injecting whitespace bars into the series.
  useEffect(() => {
    const chart = chartRef.current;
    const element = containerRef.current;
    if (!chart || !element) return;
    const timeScale = chart.timeScale();
    const updateMarkers = () => {
      const positions = breakBoundaries.flatMap(({ before, after }) => {
        const left = timeScale.timeToCoordinate(before);
        const right = timeScale.timeToCoordinate(after);
        if (left == null || right == null) return [];
        const x = (left + right) / 2;
        return x >= 0 && x <= element.clientWidth - 56 ? [x] : [];
      });
      setSessionMarkers(positions);
    };
    updateMarkers();
    timeScale.subscribeVisibleLogicalRangeChange(updateMarkers);
    const observer = new ResizeObserver(updateMarkers);
    observer.observe(element);
    return () => {
      timeScale.unsubscribeVisibleLogicalRangeChange(updateMarkers);
      observer.disconnect();
    };
  }, [breakBoundaries]);

  // 3) Push price precision into the series and drawings.
  useEffect(() => {
    seriesRef.current?.applyOptions({ priceFormat: priceFormat(precision) });
    if (primRef.current) primRef.current.pricePrecision = precision;
  }, [precision]);

  // 4) Paint data + indicators whenever inputs change; keep the user's scroll position.
  const paintRef = useRef<{ candles: Candle[]; indicators: IndicatorId[]; chartType: ChartType } | null>(null);
  const indicatorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    candlesRef.current = candles;
    const chart = chartRef.current;
    const series = seriesRef.current;
    const mgr = mgrRef.current;
    const prim = primRef.current;
    if (!chart || !series || !mgr || !prim) return;

    const key = `${pane.symbol}:${pane.timeframe}`;
    const firstLoad = candles.length > 0 && rangeKeyRef.current !== key;
    const prev = paintRef.current;

    // Fast path for streamed ticks: only the last bar changed (or one bar was appended) and nothing
    // else did → update that bar in place and refresh indicators at most once a second.
    if (
      !firstLoad &&
      prev &&
      prev.chartType === pane.chartType &&
      sameIds(prev.indicators, pane.indicators) &&
      candles.length >= prev.candles.length &&
      candles.length - prev.candles.length <= 2 &&
      prev.candles.length > 1 &&
      samePrefix(prev.candles, candles, prev.candles.length - 1)
    ) {
      const start = prev.candles.length - 1;
      for (let i = start; i < candles.length; i++) updateMainBar(series, pane.chartType, candles[i]);
      paintRef.current = { candles, indicators: pane.indicators, chartType: pane.chartType };
      legendRef.current(candles.length - 1);
      prim.invalidate();
      if (indicatorTimer.current) clearTimeout(indicatorTimer.current);
      indicatorTimer.current = setTimeout(() => {
        indicatorTimer.current = null;
        const m = mgrRef.current;
        if (!m) return;
        const cur = paintRef.current;
        if (!cur) return;
        if (m.build(cur.indicators, cur.candles, precision)) {
          requestAnimationFrame(() => m.relayout(containerRef.current?.clientHeight ?? 0));
        }
      }, 1000);
      return;
    }
    paintRef.current = { candles, indicators: pane.indicators, chartType: pane.chartType };

    let previousRange: { from: number; to: number } | null = null;
    if (!firstLoad) {
      try {
        previousRange = chart.timeScale().getVisibleLogicalRange();
      } catch {
        previousRange = null;
      }
    }

    prim.pricePrecision = precision;
    setMainData(series, pane.chartType, candles);
    const structureChanged = mgr.build(pane.indicators, candles, precision);
    if (structureChanged || firstLoad) {
      // Let the chart finish creating/layouting panes before we size them.
      requestAnimationFrame(() => mgr.relayout(containerRef.current?.clientHeight ?? 0));
    }

    if (firstLoad) {
      rangeKeyRef.current = key;
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, candles.length - 160), to: candles.length + 8 });
    } else if (previousRange) {
      chart.timeScale().setVisibleLogicalRange(previousRange);
    }
    prim.invalidate();
    // Show the latest bar in the legend until the user hovers the chart.
    if (candles.length) legendRef.current(candles.length - 1);
  }, [candles, pane.chartType, pane.indicators, pane.symbol, pane.timeframe, precision]);
  useEffect(
    () => () => {
      if (indicatorTimer.current) clearTimeout(indicatorTimer.current);
    },
    [],
  );

  // Intraday timeframes show the clock in axis labels; daily and above show dates only.
  useEffect(() => {
    chartRef.current?.applyOptions({ timeScale: { timeVisible: INTRADAY.includes(pane.timeframe) } });
  }, [pane.timeframe]);

  // 5) Sync the active drawing tool and externally-changed drawings (undo / clear / symbol change).
  useEffect(() => {
    primRef.current?.setTool(tool);
  }, [tool]);

  useEffect(() => {
    primRef.current?.setDrawings(pane.drawings);
  }, [pane.drawings]);

  // 6) DOM mouse events → drawing primitive (v5 primitives only get cursor styling from the chart).
  // Drawing input: pointer events so mouse, finger and stylus all behave the same.
  // Handlers live in a ref so the hook keeps stable identities across re-renders.
  const drawingHandlersRef = useRef<DrawingInputHandlers | null>(null);
  drawingHandlersRef.current = {
    isReady: () => {
      const prim = primRef.current;
      return !!prim && prim.isReady();
    },
    isInteracting: () => primRef.current?.isInteracting() ?? false,
    pointerDown: (x, y, pointerType) => {
      const prim = primRef.current;
      if (!prim || !prim.isReady()) return false;
      return prim.onMouseDown(x, y, pointerType === 'mouse' ? 'mouse' : pointerType === 'pen' ? 'pen' : 'touch');
    },
    pointerMove: (x, y, inside) => primRef.current?.onMouseMove(x, y, inside),
    pointerUp: (x, y, inside) => primRef.current?.onMouseUp(x, y, inside),
    pointerHover: (x, y, inside) => {
      const prim = primRef.current;
      if (prim && prim.isReady()) prim.onMouseMove(x, y, inside);
    },
  };

  const drawingInput = useDrawingInput(containerRef, drawingHandlersRef);

  /** Clear every drawing on this chart (used by the touch chart menu). */
  const clearAllDrawings = useCallback(() => {
    primRef.current?.clear();
    setSelectedDrawingId(null);
  }, []);

  /**
   * Long-press opens the chart menu on touch. A phone has no right-click, so the
   * price/time-scale options were keyboard-and-mouse only. 500ms is short enough
   * to feel deliberate and long enough not to fire during a normal pan.
   */
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressOrigin = useRef<{ x: number; y: number } | null>(null);

  /**
   * Double-tap (touch) or double-click (mouse) on a drawing opens its settings,
   * matching TradingView. Detect it here rather than with onDoubleClick because
   * touch browsers synthesise click inconsistently after a tap gesture.
   */
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const handleDoubleTap = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const now = Date.now();
      const prev = lastTap.current;
      lastTap.current = { t: now, x: e.clientX, y: e.clientY };
      if (!prev || now - prev.t > 320) return;
      if (Math.hypot(e.clientX - prev.x, e.clientY - prev.y) > 24) return;
      if (tool !== 'cursor') return;
      const id = primRef.current?.getSelectedId();
      if (id) {
        setSettingsFor(id);
        lastTap.current = null;
      }
    },
    [tool],
  );

  const clearLongPress = useCallback(() => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current = null;
    longPressOrigin.current = null;
  }, []);

  const handleLongPressStart = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'mouse') return;
      if (tool !== 'cursor') return;
      const el = e.currentTarget;
      const rect = el.getBoundingClientRect();
      longPressOrigin.current = { x: e.clientX, y: e.clientY };
      clearTimeout(longPressTimer.current ?? undefined);
      longPressTimer.current = setTimeout(() => {
        const canvas = el.querySelector('canvas');
        const crect = (canvas ?? el).getBoundingClientRect();
        const c = el.querySelector('canvas');
        const x = (longPressOrigin.current?.x ?? 0) - crect.left;
        const y = (longPressOrigin.current?.y ?? 0) - crect.top;
        setActivePane(pane.id);
        setSubmenu(null);
        setContextMenu({
          x: Math.max(0, x),
          y: Math.max(0, y),
          kind: y >= (c?.clientHeight ?? rect.height) - 34 && x < (c?.clientWidth ?? rect.width) - 56 ? 'axis' : 'chart',
        });
        longPressTimer.current = null;
      }, 500);
    },
    [pane.id, setActivePane, tool],
  );

  const handleLongPressMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const o = longPressOrigin.current;
    if (!o) return;
    if (Math.hypot(e.clientX - o.x, e.clientY - o.y) > 10) clearLongPress();
  }, [clearLongPress]);

  useEffect(() => () => clearLongPress(), [clearLongPress]);

  // ---- render -----------------------------------------------------------------

  const ac = pane.assetClass;
  const change = hover && hover.prevClose != null ? hover.c - hover.prevClose : null;
  const changePct = hover && hover.prevClose ? (hover.c / hover.prevClose - 1) * 100 : null;
  const changeClass = change == null ? 'text-tv-text' : change >= 0 ? 'text-tv-up' : 'text-tv-down';
  const fmt = (v: number) => formatPrice(v, precision);
  const toolDef = tool !== 'cursor' ? drawingToolDef(tool) : null;

  useEffect(() => () => {
    if (axisTouchTimerRef.current) clearTimeout(axisTouchTimerRef.current);
    if (suppressTouchClickTimerRef.current) clearTimeout(suppressTouchClickTimerRef.current);
  }, []);

  const handleAxisTouchStart = (e: ReactTouchEvent<HTMLElement>) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const rect = e.currentTarget.getBoundingClientRect();
    const x = touch.clientX - rect.left;
    const y = touch.clientY - rect.top;
    // Only long-press the bottom date/time scale; leave chart gestures unchanged.
    if (y < rect.height - 44 || x >= rect.width - 56) return;
    if (axisTouchTimerRef.current) clearTimeout(axisTouchTimerRef.current);
    axisTouchStartRef.current = { x: touch.clientX, y: touch.clientY };
    axisLongPressTriggeredRef.current = false;
    axisTouchTimerRef.current = setTimeout(() => {
      axisLongPressTriggeredRef.current = true;
      setActivePane(pane.id);
      setSubmenu(null);
      setContextMenu({ x, y, kind: 'axis' });
      if (suppressTouchClickTimerRef.current) clearTimeout(suppressTouchClickTimerRef.current);
      suppressTouchClickTimerRef.current = setTimeout(() => {
        axisLongPressTriggeredRef.current = false;
      }, 900);
    }, 550);
  };
  const handleAxisTouchMove = (e: ReactTouchEvent<HTMLElement>) => {
    const start = axisTouchStartRef.current;
    if (!start || !e.touches.length) return;
    const touch = e.touches[0];
    if (Math.abs(touch.clientX - start.x) > 12 || Math.abs(touch.clientY - start.y) > 12) {
      if (axisTouchTimerRef.current) clearTimeout(axisTouchTimerRef.current);
      axisTouchTimerRef.current = null;
      axisTouchStartRef.current = null;
    }
  };
  const finishAxisTouch = () => {
    if (axisTouchTimerRef.current) clearTimeout(axisTouchTimerRef.current);
    axisTouchTimerRef.current = null;
    axisTouchStartRef.current = null;
  };

  return (
    <section
      className={`relative h-full w-full overflow-hidden bg-tv-bg ${active ? 'ring-1 ring-inset ring-tv-accent/80' : ''}`}
      onMouseDown={() => {
        if (!active) setActivePane(pane.id);
      }}
      onClick={() => {
        if (axisLongPressTriggeredRef.current) {
          axisLongPressTriggeredRef.current = false;
          if (suppressTouchClickTimerRef.current) clearTimeout(suppressTouchClickTimerRef.current);
          suppressTouchClickTimerRef.current = null;
          return;
        }
        if (contextMenu) setContextMenu(null);
        if (submenu) setSubmenu(null);
      }}
      onTouchStart={handleAxisTouchStart}
      onTouchMove={handleAxisTouchMove}
      onTouchEnd={finishAxisTouch}
      onTouchCancel={finishAxisTouch}
      onContextMenu={(e) => {
        e.preventDefault();
        setActivePane(pane.id);
        const rect = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const onTimeAxis = y >= rect.height - 34 && x < rect.width - 56;
        setSubmenu(null);
        setContextMenu({ x, y, kind: onTimeAxis ? 'axis' : 'chart' });
      }}
    >
      <div
        ref={containerRef}
        className="absolute inset-0"
        style={{ touchAction: tool === 'cursor' ? undefined : 'none' }}
        onPointerDown={(e) => {
          handleLongPressStart(e);
          handleDoubleTap(e);
          drawingInput.onPointerDown(e);
        }}
        onPointerMove={(e) => {
          handleLongPressMove(e);
          drawingInput.onPointerMove(e);
        }}
        onPointerUp={(e) => {
          clearLongPress();
          drawingInput.onPointerUp(e);
        }}
        onPointerCancel={(e) => {
          clearLongPress();
          drawingInput.onPointerCancel(e);
        }}
      />
      <BarCountdown containerRef={containerRef} seriesRef={seriesRef} candles={candles} timeframe={pane.timeframe} assetClass={pane.assetClass} symbol={pane.symbol} />
      {sessionMarkers.map((x, i) => (
        <div key={`session-marker-${i}-${Math.round(x)}`} aria-hidden="true" className="pointer-events-none absolute top-0 bottom-6 z-[4] border-l border-dashed border-tv-muted/60" style={{ left: x }} />
      ))}
      {settingsFor && (() => {
        const target = pane.drawings.find((d) => d.id === settingsFor);
        if (!target) return null;
        return (
          <DrawingSettings
            drawing={target}
            onClose={() => setSettingsFor(null)}
            onSave={(next) => {
              primRef.current?.updateDrawing(next);
              setSettingsFor(null);
            }}
            onDelete={() => {
              primRef.current?.select(target.id);
              primRef.current?.removeSelected();
              setSettingsFor(null);
            }}
          />
        );
      })()}
      {contextMenu && (
        <div
          role="menu"
          className="fixed z-50 w-56 rounded-md border border-tv-border bg-tv-panel py-1 shadow-xl"
          style={{
            /* Fixed positioning plus a clamp against the real viewport keeps the menu
               inside the screen on a phone, where the chart pane is only ~160px wide. */
            left: Math.max(8, Math.min(
              (containerRef.current?.getBoundingClientRect().left ?? 0) + contextMenu.x,
              (typeof window === 'undefined' ? 300 : window.innerWidth) - 8 - 224,
            )),
            top: Math.max(8, Math.min(
              (containerRef.current?.getBoundingClientRect().top ?? 0) + contextMenu.y,
              (typeof window === 'undefined' ? 400 : window.innerHeight) - 8 - 190,
            )),
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.kind === 'chart' ? (
            <>
              {selectedDrawingId && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-[13px] text-tv-text hover:bg-tv-panel-2 sm:py-2"
                    onClick={() => {
                      setSettingsFor(selectedDrawingId);
                      setContextMenu(null);
                    }}
                  >
                    <Settings2 size={14} className="text-tv-muted" /> Drawing settings
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-[13px] text-tv-down hover:bg-tv-panel-2 sm:py-2"
                    onClick={() => {
                      primRef.current?.removeSelected();
                      setSelectedDrawingId(null);
                      setContextMenu(null);
                    }}
                  >
                    <Trash size={14} /> Delete drawing
                  </button>
                </>
              )}
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-[13px] text-tv-text hover:bg-tv-panel-2 sm:py-2"
                onClick={() => {
                  resetView();
                  setContextMenu(null);
                }}
              >
                <RotateCcw size={14} className="text-tv-muted" /> Reset chart view
              </button>
              {pane.drawings.length > 0 && (
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-[13px] text-tv-text hover:bg-tv-panel-2 sm:py-2"
                  onClick={() => {
                    setContextMenu(null);
                    clearAllDrawings();
                  }}
                >
                  <Trash size={14} className="text-tv-muted" /> Remove all drawings ({pane.drawings.length})
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-tv-text hover:bg-tv-panel-2"
                onClick={() => {
                  resetTimeScale();
                  setContextMenu(null);
                }}
              >
                <RotateCcw size={14} className="text-tv-muted" /> Reset time scale
              </button>
              <div className="relative" onMouseEnter={() => setSubmenu('timezone')}>
                <button type="button" role="menuitem" className="flex w-full items-center justify-between px-3 py-2 text-left text-[13px] text-tv-text hover:bg-tv-panel-2" onClick={() => setSubmenu(submenu === 'timezone' ? null : 'timezone')}>
                  <span>Time zone <span className="ml-2 text-tv-muted">{pane.timeZone === 'local' ? 'Local' : pane.timeZone === 'UTC' ? 'UTC' : pane.timeZone === 'America/New_York' ? 'New York' : 'Brisbane'}</span></span><ChevronRight size={14} className="text-tv-muted" />
                </button>
                {submenu === 'timezone' && (
                  <div role="menu" className="absolute left-full top-0 z-50 min-w-48 rounded-md border border-tv-border bg-tv-panel py-1 shadow-xl">
                    {([
                      ['local', 'Local time'],
                      ['UTC', 'UTC'],
                      ['America/New_York', 'New York'],
                      ['Australia/Brisbane', 'Brisbane'],
                    ] as const).map(([zone, label]) => (
                      <button key={zone} type="button" role="menuitemradio" aria-checked={pane.timeZone === zone} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-tv-text hover:bg-tv-panel-2" onClick={() => { updatePane(pane.id, { timeZone: zone }); setContextMenu(null); setSubmenu(null); }}>
                        {pane.timeZone === zone ? <Check size={14} /> : <span className="w-3.5" />}{label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button type="button" role="menuitemcheckbox" aria-checked={pane.sessionBreaks} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-tv-text hover:bg-tv-panel-2" onClick={() => updatePane(pane.id, { sessionBreaks: !pane.sessionBreaks })}>
                {pane.sessionBreaks ? <Check size={14} /> : <span className="w-3.5" />} Session breaks
              </button>
              <div className="relative" onMouseEnter={() => setSubmenu('session')}>
                <button type="button" role="menuitem" className="flex w-full items-center justify-between px-3 py-2 text-left text-[13px] text-tv-text hover:bg-tv-panel-2" onClick={() => setSubmenu(submenu === 'session' ? null : 'session')}>
                  Session <ChevronRight size={14} className="text-tv-muted" />
                </button>
                {submenu === 'session' && (
                  <div role="menu" className="absolute left-full top-0 z-50 min-w-56 rounded-md border border-tv-border bg-tv-panel py-1 shadow-xl">
                    {(pane.assetClass === 'stock' || pane.assetClass === 'index') && tfSeconds(pane.timeframe) <= 1800 ? (
                      <>
                        <button type="button" role="menuitemradio" aria-checked={pane.session === 'all'} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-tv-text hover:bg-tv-panel-2" onClick={() => { updatePane(pane.id, { session: 'all' }); setContextMenu(null); }}>
                          {pane.session === 'all' ? <Check size={14} /> : <span className="w-3.5" />} Electronic trading
                        </button>
                        <button type="button" role="menuitemradio" aria-checked={pane.session === 'regular'} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-tv-text hover:bg-tv-panel-2" onClick={() => { updatePane(pane.id, { session: 'regular' }); setContextMenu(null); }}>
                          {pane.session === 'regular' ? <Check size={14} /> : <span className="w-3.5" />} Regular trading
                        </button>
                      </>
                    ) : (
                      <div className="max-w-56 px-3 py-2 text-[12px] leading-5 text-tv-muted">Regular-session filtering is available on US stock/index minute charts. FX and crypto show their full session.</div>
                    )}
                  </div>
                )}
              </div>
              <div className="my-1 border-t border-tv-border" />
              <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-tv-text hover:bg-tv-panel-2" onClick={() => { setSettingsOpen(true); setContextMenu(null); setSubmenu(null); }}>
                <Settings2 size={14} className="text-tv-muted" /> More settings…
              </button>
            </>
          )}
        </div>
      )}
      {settingsOpen && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/45 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setSettingsOpen(false); }}>
          <div role="dialog" aria-modal="true" aria-label="Chart settings" className="w-full max-w-sm rounded-lg border border-tv-border bg-tv-panel p-4 shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between"><h2 className="text-sm font-semibold">Chart settings</h2><button type="button" title="Close settings" className="rounded p-1 text-tv-muted hover:bg-tv-panel-2 hover:text-tv-text" onClick={() => setSettingsOpen(false)}><X size={16} /></button></div>
            <label className="mb-3 flex items-center justify-between gap-3 text-[13px]">Time zone
              <select value={pane.timeZone} onChange={(e) => updatePane(pane.id, { timeZone: e.target.value as ChartTimeZone })} className="rounded border border-tv-border bg-tv-bg px-2 py-1.5 text-tv-text">
                <option value="local">Local time</option><option value="UTC">UTC</option><option value="America/New_York">New York</option><option value="Australia/Brisbane">Brisbane</option>
              </select>
            </label>
            <label className="mb-3 flex items-center gap-2 text-[13px]"><input type="checkbox" checked={pane.sessionBreaks} onChange={(e) => updatePane(pane.id, { sessionBreaks: e.target.checked })} /> Show vertical markers at session opens</label>
            <label className="flex items-center justify-between gap-3 text-[13px]">Trading session
              <select value={pane.session} disabled={!(pane.assetClass === 'stock' || pane.assetClass === 'index') || tfSeconds(pane.timeframe) > 1800} onChange={(e) => updatePane(pane.id, { session: e.target.value as PaneState['session'] })} className="rounded border border-tv-border bg-tv-bg px-2 py-1.5 text-tv-text disabled:opacity-50">
                <option value="all">Electronic trading</option><option value="regular">Regular trading</option>
              </select>
            </label>
            <p className="mt-3 text-[11px] leading-5 text-tv-muted">Session filtering applies to US stock/index charts at 30-minute intervals and below. Settings are saved with this chart pane.</p>
          </div>
        </div>
      )}

      {/* Legend */}
      <div className="no-select pointer-events-none absolute left-2 top-1.5 z-10 flex max-w-[calc(100%-96px)] flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] leading-5">
        <button
          type="button"
          onClick={() => openSearch(pane.id)}
          className="pointer-events-auto flex items-center gap-1.5 rounded px-1 hover:bg-tv-panel-2/80"
          title="Change symbol (Ctrl+K)"
        >
          <span className={`font-semibold ${ASSET_CLASS_COLORS[ac]}`}>{displaySymbol(pane.symbol)}</span>
          <span className="text-[11px] font-medium text-tv-muted">· {pane.timeframe}</span>
          {pane.name && <span className="hidden max-w-[200px] truncate text-tv-muted xl:inline">{pane.name}</span>}
        </button>

        {hover && (
          <span className="flex items-center gap-2">
            <span className="text-tv-muted">
              O <span className="text-tv-text">{fmt(hover.o)}</span>
            </span>
            <span className="text-tv-muted">
              H <span className="text-tv-text">{fmt(hover.h)}</span>
            </span>
            <span className="text-tv-muted">
              L <span className="text-tv-text">{fmt(hover.l)}</span>
            </span>
            <span className="text-tv-muted">
              C <span className={changeClass}>{fmt(hover.c)}</span>
            </span>
            <span className={changeClass}>
              {formatChange(change, precision)} ({formatPct(changePct)})
            </span>
            {hover.v != null && ac !== 'forex' && (
              <span className="text-tv-muted">
                Vol <span className="text-tv-text">{formatVolume(hover.v)}</span>
              </span>
            )}
          </span>
        )}

        {pane.indicators.map((id) => {
          const def = indicatorDef(id);
          return (
            <span key={id} className="flex items-center gap-1 rounded-sm bg-tv-panel/80 px-1.5 py-0.5">
              <span style={{ color: def.color }}>{def.short}</span>
              {/* Volume is already in the OHLC legend; the chip is just the on/off control. */}
              {id !== 'volume' && <span className="text-tv-text">{hover?.ind[id] ?? '—'}</span>}
              <button
                type="button"
                className="pointer-events-auto ml-0.5 text-tv-muted hover:text-tv-down"
                title={`Remove ${def.name}`}
                onClick={() => updatePane(pane.id, { indicators: pane.indicators.filter((x) => x !== id) })}
              >
                <X size={12} />
              </button>
            </span>
          );
        })}
      </div>

      {/* Live badge */}
      {(status === 'ready' || status === 'refreshing') && (
        <div className="pointer-events-none absolute right-24 top-2 z-10 flex items-center gap-1.5 text-[11px] text-tv-muted">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              streaming === 'live' ? 'pv-live-dot bg-tv-accent' : status === 'refreshing' ? 'pv-live-dot bg-tv-muted' : 'bg-tv-up'
            }`}
          />
          {streaming === 'live' ? 'streaming' : status === 'refreshing' ? 'updating' : 'live'}
        </div>
      )}

      {/* Status overlays */}
      {status === 'loading' && (
        <Overlay>
          <div className="flex items-center gap-2 rounded-md bg-tv-panel px-4 py-3 text-[13px] text-tv-muted shadow-lg">
            <LoaderCircle className="animate-spin" size={16} />
            Loading {displaySymbol(pane.symbol)} · {pane.timeframe}…
          </div>
        </Overlay>
      )}

      {status === 'error' && (
        <Overlay>
          <div className="max-w-sm rounded-md border border-tv-border bg-tv-panel px-4 py-3 text-[13px] shadow-lg">
            <div className="flex items-start gap-2">
              <TriangleExclamationPoint className="mt-0.5 shrink-0 text-tv-down" size={16} />
              <div className="min-w-0">
                <div className="text-tv-text">{error}</div>
                <div className="mt-2.5 flex gap-2">
                  <button
                    type="button"
                    onClick={retry}
                    className="flex items-center gap-1 rounded bg-tv-accent px-2 py-1 text-[12px] text-white hover:bg-tv-accent/90"
                  >
                    <RefreshCw size={12} /> Retry
                  </button>
                  <button
                    type="button"
                    onClick={() => openSearch(pane.id)}
                    className="rounded bg-tv-panel-2 px-2 py-1 text-[12px] text-tv-text hover:bg-tv-border"
                  >
                    Change symbol
                  </button>
                </div>
              </div>
            </div>
          </div>
        </Overlay>
      )}

      {status === 'ready' && candles.length === 0 && (
        <Overlay>
          <div className="rounded-md bg-tv-panel px-4 py-3 text-center text-[13px] text-tv-muted shadow-lg">
            Polygon returned no bars for {displaySymbol(pane.symbol)} on the {pane.timeframe} timeframe.
          </div>
        </Overlay>
      )}

      {/* Drawing tool hint */}
      {toolDef && active && (
        <div className="pointer-events-none absolute bottom-9 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-tv-border bg-tv-panel/95 px-3 py-1.5 text-[12px] text-tv-text shadow-lg">
          <span className="font-medium">{toolDef.label}</span>
          <span className="text-tv-muted"> — {toolDef.hint} · Esc to cancel</span>
        </div>
      )}
    </section>
  );
}
