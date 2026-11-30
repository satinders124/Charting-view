'use client';

import type {
  AutoscaleInfo,
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  Logical,
  PrimitiveHoveredItem,
  SeriesAttachedParameter,
  Time,
} from 'lightweight-charts';
import type { ExtendMode, LineStyleName, DrawingStyle } from '@/lib/types';
import { DEFAULT_DRAWING_COLOR, DRAWING_TOOLS, FIB_LEVELS, extendRay, hitTestBody, type Size, type XY } from '@/lib/drawings';
import type { Drawing, DrawingKind, DrawingPoint, DrawingTool } from '@/lib/types';
import { uid } from '@/lib/format';

/**
 * Drawing tools implemented as a Lightweight Charts (v5) series primitive.
 *
 * - Anchors are stored in (time, price) so drawings stick to the market when the chart scrolls/zooms.
 * - Rendering happens on the pane canvas via `paneViews()`.
 * - `hitTest(x, y)` (called by the chart on mouse move) only provides cursor styles + a hovered id.
 * - The actual press / drag / release interactions are driven by the React layer, which forwards
 *   pane-local mouse coordinates here (ChartPane wires the DOM listeners).
 * - Interactions: click-to-place (or press-drag-release) to create, drag a handle to reshape,
 *   drag the body to move, Delete removes the selection, Esc cancels.
 */

type MainSeries = ISeriesApi<'Candlestick'>;

export interface DrawingsHandlers {
  /** Drawings changed through user interaction (create / move / delete). */
  onCommit: (drawings: Drawing[]) => void;
  onSelect: (id: string | null) => void;
  /** A drawing was completed — the host should switch back to the cursor tool. */
  onToolFinished: () => void;
}

type HitTarget =
  | { kind: 'handle'; drawingId: string; pointIndex: number }
  | { kind: 'body'; drawingId: string };

interface Pending {
  kind: DrawingKind;
  points: DrawingPoint[];
  hover: DrawingPoint | null;
}

interface Drag {
  target: HitTarget;
  startLogical: number;
  startPrice: number;
  originals: DrawingPoint[];
}

export type PointerKind = 'mouse' | 'touch' | 'pen';

const HANDLE_RADIUS = 5;
const HANDLE_HIT_RADIUS = 9;
const HIT_TOLERANCE = 6;
const MIN_DRAG_PX = 5;

/**
 * Fingers are roughly 9mm wide and land less precisely than a mouse. These wider
 * targets make handles grabbable and lines selectable by touch without changing
 * mouse behaviour, which stays pixel-accurate.
 */
const HANDLE_HIT_RADIUS_TOUCH = 18;
const HIT_TOLERANCE_TOUCH = 14;
/** Drawn larger on touch so the grabbed point is visible under the fingertip. */
const HANDLE_RADIUS_TOUCH = 8;
const FONT = '11px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';

/** Dash pattern in px for a named line style, scaled with stroke width. */
function dashFor(style: LineStyleName | undefined, width: number): number[] {
  const w = Math.max(1, width);
  switch (style) {
    case 'dashed':
      return [6 * w * 0.7, 4 * w * 0.7];
    case 'dotted':
      return [w, 3 * w];
    default:
      return [];
  }
}

/** Push a point back along its own slope until it leaves the pane. */
function projectBack(a: XY, b: XY, width: number, height: number): XY {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  let t = 1;
  if (Math.abs(dx) > Math.abs(dy)) t = dx === 0 ? 0 : (dx > 0 ? width + 500 : -(width + 500)) / dx;
  else t = dy === 0 ? 0 : (dy > 0 ? height + 500 : -(height + 500)) / dy;
  const k = Math.abs(t);
  return { x: a.x + dx * k, y: a.y + dy * k };
}

/** Push a point forward along its own slope until it leaves the pane. */
function projectForward(a: XY, b: XY, width: number, height: number): XY {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let k = 1;
  if (Math.abs(dx) > Math.abs(dy)) k = dx === 0 ? 0 : (dx > 0 ? width + 500 : -(width + 500)) / dx;
  else k = dy === 0 ? 0 : (dy > 0 ? height + 500 : -(height + 500)) / dy;
  k = Math.abs(k);
  return { x: a.x + dx * k, y: a.y + dy * k };
}

/** Resolve how far a horizontal edge should extend beyond the shape's anchors. */
function extendBounds(
  mode: ExtendMode | undefined,
  x0: number,
  x1: number,
  width: number,
): { from: number; to: number } {
  switch (mode) {
    case 'left':
      return { from: 0, to: x1 };
    case 'right':
      return { from: x0, to: width };
    case 'both':
      return { from: 0, to: width };
    default:
      return { from: x0, to: x1 };
  }
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export class DrawingsPrimitive implements ISeriesPrimitive<Time> {
  drawings: Drawing[] = [];
  selectedId: string | null = null;
  tool: DrawingTool = 'cursor';
  pricePrecision = 2;
  handlers: DrawingsHandlers | null = null;

  private chart: IChartApi | null = null;
  private series: MainSeries | null = null;
  private requestUpdate: () => void = () => {};
  private readonly paneView = new DrawingsPaneView(this);
  readonly paneRenderer = new DrawingsRenderer(this);

  private pending: Pending | null = null;
  private drag: Drag | null = null;
  /** Which input device started the current interaction; drives hit tolerance. */
  private pointerKind: PointerKind = 'mouse';
  hoverTarget: HitTarget | null = null;
  paneSize: XY = { x: 0, y: 0 };

  private timesCache: number[] = [];
  private timesCacheKey = '';

  // ---- ISeriesPrimitive -------------------------------------------------------

  attached(param: SeriesAttachedParameter<Time>) {
    this.chart = param.chart;
    this.series = param.series as unknown as MainSeries;
    this.requestUpdate = param.requestUpdate;
    this.applyScrollOptions();
  }

  detached() {
    this.chart = null;
    this.series = null;
  }

  updateAllViews() {
    /* drawing is done in screen space on demand */
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.paneView];
  }

  autoscaleInfo(_startLogical: Logical | null, _endLogical: Logical | null): AutoscaleInfo | null {
    if (!this.drawings.length) return null;
    let min = Infinity;
    let max = -Infinity;
    for (const d of this.drawings) {
      for (const p of d.points) {
        if (p.price < min) min = p.price;
        if (p.price > max) max = p.price;
      }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
    return { priceRange: { minValue: min, maxValue: max } };
  }

  /** Called by the chart on mouse move: provides the cursor style and the hovered object id. */
  hitTest(x: number, y: number): PrimitiveHoveredItem | null {
    if (!this.isReady()) return null;
    if (this.tool !== 'cursor' || this.pending) {
      return { externalId: 'pv:tool', cursorStyle: 'crosshair', zOrder: 'top', distance: 0 };
    }
    const target = this.hitTarget(x, y);
    this.hoverTarget = target;
    if (!target) return null;
    return {
      externalId:
        target.kind === 'handle'
          ? `pv:${target.drawingId}:handle:${target.pointIndex}`
          : `pv:${target.drawingId}`,
      cursorStyle: target.kind === 'handle' ? 'pointer' : 'move',
      zOrder: 'top',
      distance: 0,
    };
  }

  // ---- public API used by the React layer -------------------------------------

  isReady(): boolean {
    return this.chart !== null && this.series !== null;
  }

  isInteracting(): boolean {
    return this.pending !== null || this.drag !== null;
  }

  invalidate() {
    this.requestUpdate();
  }

  setTool(tool: DrawingTool) {
    const changed = this.tool !== tool;
    this.tool = tool;
    if (tool === 'cursor') this.pending = null;
    if (changed) this.applyScrollOptions();
    this.requestUpdate();
  }

  setDrawings(drawings: Drawing[]) {
    if (drawings === this.drawings) return;
    this.drawings = drawings;
    if (this.selectedId && !drawings.some((d) => d.id === this.selectedId)) this.selectedId = null;
    this.requestUpdate();
  }

  hasPending(): boolean {
    return this.pending !== null;
  }

  /** Replace a drawing in place (used by the settings dialog). */
  updateDrawing(next: Drawing): void {
    const idx = this.drawings.findIndex((d) => d.id === next.id);
    if (idx < 0) return;
    const copy = this.drawings.slice();
    copy[idx] = next;
    this.commit(copy);
  }

  /** Id of the currently selected drawing, if any. */
  getSelectedId(): string | null {
    return this.selectedId;
  }

  /** Programmatic selection, so a settings dialog can target a drawing. */
  select(id: string | null): void {
    this.selectedId = id;
    this.handlers?.onSelect(id);
    this.requestUpdate();
  }

  removeSelected(): boolean {
    if (!this.selectedId) return false;
    const next = this.drawings.filter((d) => d.id !== this.selectedId);
    this.selectedId = null;
    this.handlers?.onSelect(null);
    this.commit(next);
    return true;
  }

  clear() {
    this.pending = null;
    this.drag = null;
    this.selectedId = null;
    this.handlers?.onSelect(null);
    this.commit([]);
  }

  cancel() {
    this.pending = null;
    this.drag = null;
    if (this.selectedId) {
      this.selectedId = null;
      this.handlers?.onSelect(null);
    }
    this.applyScrollOptions();
    this.requestUpdate();
  }

  /** Pane-local mouse down. Returns true when the event belongs to a drawing interaction. */
  onMouseDown(x: number, y: number, pointer: PointerKind = 'mouse'): boolean {
    this.pointerKind = pointer;
    if (!this.isReady()) return false;

    if (this.tool !== 'cursor') {
      const p = this.fromPixel(x, y);
      if (!p) return false;
      const kind = this.tool as DrawingKind;
      const def = DRAWING_TOOLS.find((t) => t.id === this.tool);
      if (this.pending && this.pending.kind === kind) {
        // Second click of a click-to-place tool.
        this.finishPending(p);
        return true;
      }
      this.pending = { kind, points: [p], hover: null };
      if (def && def.points === 1) this.finishPending(p);
      else this.requestUpdate();
      return true;
    }

    this.pending = null;
    const target = this.hitTarget(x, y, this.pointerKind);

    if (target) {
      const d = this.findDrawing(target.drawingId);
      if (!d) return false;
      const logical = this.chart?.timeScale().coordinateToLogical(x) ?? 0;
      const price = this.series?.coordinateToPrice(y) ?? 0;
      this.drag = {
        target,
        startLogical: logical,
        startPrice: price,
        originals: d.points.map((p) => ({ ...p })),
      };
      this.selectedId = d.id;
      this.handlers?.onSelect(d.id);
      this.applyScrollOptions();
      this.requestUpdate();
      return true;
    }

    // Click on empty chart: abort any stuck drag and drop the selection.
    this.drag = null;
    this.applyScrollOptions();
    if (this.selectedId) {
      this.selectedId = null;
      this.handlers?.onSelect(null);
      this.requestUpdate();
    }
    return false;
  }

  /** Pane-local mouse move (`inside` = pointer is within the pane). */
  onMouseMove(x: number, y: number, inside: boolean) {
    if (!this.isReady()) return;
    if (this.pending) {
      const p = this.fromPixel(x, y);
      if (p) {
        this.pending.hover = p;
        this.requestUpdate();
      }
      return;
    }

    const drag = this.drag;
    if (!drag || !this.chart || !this.series) return;
    if (!inside && !drag) return;
    const logical = this.chart.timeScale().coordinateToLogical(x);
    const price = this.series.coordinateToPrice(y);
    if (logical === null || price === null) return;
    const dLog = logical - drag.startLogical;
    const dPrice = price - drag.startPrice;

    const d = this.findDrawing(drag.target.drawingId);
    if (!d) return;
    d.points = drag.originals.map((orig, i) => {
      if (drag.target.kind === 'handle' && drag.target.pointIndex !== i) return orig;
      return {
        time: this.logicalToTime(this.timeToLogical(orig.time) + dLog),
        price: orig.price + dPrice,
      };
    });
    this.requestUpdate();
  }

  /** Pane-local mouse up (`inside` = pointer is within the pane). */
  onMouseUp(x: number, y: number, _inside: boolean) {
    if (!this.isReady()) return;
    if (this.pending) {
      const p = this.fromPixel(x, y);
      const first = this.toPixel(this.pending.points[0]);
      const current = p ? this.toPixel(p) : null;
      // Press-drag-release completes the shape; a click in place waits for a second click.
      if (p && first && current && Math.hypot(first.x - current.x, first.y - current.y) >= MIN_DRAG_PX) {
        this.finishPending(p);
      } else {
        this.requestUpdate();
      }
      return;
    }

    if (this.drag) {
      this.drag = null;
      this.applyScrollOptions();
      this.handlers?.onCommit(this.drawings);
      this.requestUpdate();
    }
  }

  // ---- internals --------------------------------------------------------------

  private commit(next: Drawing[]) {
    this.drawings = next;
    this.handlers?.onCommit(next);
    this.requestUpdate();
  }

  /** Drag-panning / drag-zooming must be off while a tool is active or a drawing is being dragged. */
  private applyScrollOptions() {
    const chart = this.chart;
    if (!chart) return;
    const enabled = this.tool === 'cursor' && !this.drag;
    const opts = chart.options();
    const scroll = opts.handleScroll && typeof opts.handleScroll === 'object' ? opts.handleScroll : {};
    const scale = opts.handleScale && typeof opts.handleScale === 'object' ? opts.handleScale : {};
    chart.applyOptions({
      handleScroll: { ...scroll, pressedMouseMove: enabled, horzTouchDrag: enabled, vertTouchDrag: enabled },
      handleScale: { ...scale, axisPressedMouseMove: enabled },
    });
  }

  private findDrawing(id: string): Drawing | undefined {
    return this.drawings.find((d) => d.id === id);
  }

  /** Bar times of the attached series (cached; invalidated when the data changes). */
  private times(): number[] {
    const data = this.series?.data() ?? [];
    const first = data.length ? (data[0].time as number) : 0;
    const last = data.length ? (data[data.length - 1].time as number) : 0;
    const key = `${data.length}:${first}:${last}`;
    if (key !== this.timesCacheKey) {
      this.timesCacheKey = key;
      this.timesCache = data.map((d) => d.time as number);
    }
    return this.timesCache;
  }

  /** Median spacing between the most recent bars — used to extrapolate into empty space. */
  private step(): number {
    const t = this.times();
    if (t.length < 2) return 60;
    const n = Math.min(t.length - 1, 20);
    const diffs: number[] = [];
    for (let i = t.length - n - 1; i < t.length - 1; i++) diffs.push(t[i + 1] - t[i]);
    diffs.sort((a, b) => a - b);
    return diffs[Math.floor(diffs.length / 2)] || 60;
  }

  private timeToLogical(time: number): number {
    const t = this.times();
    if (!t.length) return 0;
    const last = t.length - 1;
    if (time <= t[0]) return -((t[0] - time) / this.step());
    if (time >= t[last]) return last + (time - t[last]) / this.step();
    let lo = 0;
    let hi = last;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (t[mid] <= time) lo = mid;
      else hi = mid;
    }
    const span = t[hi] - t[lo] || 1;
    return lo + (time - t[lo]) / span;
  }

  private logicalToTime(logical: number): number {
    const t = this.times();
    if (!t.length) return 0;
    const i = Math.round(logical);
    const last = t.length - 1;
    if (i < 0) return t[0] - Math.abs(i) * this.step();
    if (i > last) return t[last] + (i - last) * this.step();
    return t[i];
  }

  toPixel(p: DrawingPoint): XY | null {
    if (!this.chart || !this.series) return null;
    const x = this.chart.timeScale().logicalToCoordinate(this.timeToLogical(p.time) as Logical);
    const y = this.series.priceToCoordinate(p.price);
    if (x === null || y === null) return null;
    return { x, y };
  }

  private fromPixel(x: number, y: number): DrawingPoint | null {
    if (!this.chart || !this.series) return null;
    const logical = this.chart.timeScale().coordinateToLogical(x);
    const price = this.series.coordinateToPrice(y);
    if (logical === null || price === null) return null;
    return { time: this.logicalToTime(logical), price };
  }

  private hitTarget(x: number, y: number, pointer: PointerKind = 'mouse'): HitTarget | null {
    const size: Size = { width: this.paneSize.x, height: this.paneSize.y };
    if (!size.width || this.tool !== 'cursor') return null;

    const touch = pointer === 'touch' || pointer === 'pen';
    const handleRadius = touch ? HANDLE_HIT_RADIUS_TOUCH : HANDLE_HIT_RADIUS;
    const bodyTol = touch ? HIT_TOLERANCE_TOUCH : HIT_TOLERANCE;

    const selected = this.selectedId ? this.findDrawing(this.selectedId) : undefined;
    if (selected) {
      const pts = selected.points.map((p) => this.toPixel(p));
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (p && Math.hypot(p.x - x, p.y - y) <= handleRadius) {
          return { kind: 'handle', drawingId: selected.id, pointIndex: i };
        }
      }
    }

    for (let i = this.drawings.length - 1; i >= 0; i--) {
      const d = this.drawings[i];
      const pts = d.points.map((p) => this.toPixel(p));
      if (pts.some((p) => !p)) continue;
      if (hitTestBody(d.kind, pts as XY[], { x, y }, size, bodyTol)) {
        return { kind: 'body', drawingId: d.id };
      }
    }
    return null;
  }

  private finishPending(second: DrawingPoint | null) {
    const pending = this.pending;
    if (!pending) return;
    const points = [pending.points[0], second ?? pending.hover ?? pending.points[0]];
    const drawing: Drawing = { id: uid(), kind: pending.kind, points, color: DEFAULT_DRAWING_COLOR };
    this.pending = null;
    this.selectedId = drawing.id;
    this.handlers?.onSelect(drawing.id);
    this.commit([...this.drawings, drawing]);
    this.handlers?.onToolFinished();
  }

  // ---- rendering --------------------------------------------------------------

  render(ctx: CanvasRenderingContext2D, width: number, height: number) {
    for (const d of this.drawings) {
      this.drawShape(ctx, d.kind, d.points, d.color, false, d.id === this.selectedId, width, height, d.style);
    }
    if (this.pending) {
      const pts = [this.pending.points[0], this.pending.hover ?? this.pending.points[0]];
      this.drawShape(ctx, this.pending.kind, pts, DEFAULT_DRAWING_COLOR, true, false, width, height);
    }
  }

  /**
   * Free text attached to a drawing. Drawn inside the shape near the first anchor,
   * which is where TradingView puts it by default.
   */
  private drawTextLabel(
    ctx: CanvasRenderingContext2D,
    style: DrawingStyle,
    points: DrawingPoint[],
    px: XY[],
    width: number,
    height: number,
  ) {
    const t = style.text;
    if (!t?.show || !t.content?.trim()) return;
    const size = t.size ?? 12;
    ctx.save();
    ctx.font = `${size}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif`;
    ctx.fillStyle = t.color ?? '#ffffff';
    ctx.textBaseline = 'top';
    const lines = t.content.split('\n');
    const x0 = px[0].x;
    const y0 = px.length > 1 ? Math.min(px[0].y, px[1].y) : px[0].y;
    let x = x0 + 6;
    let align: CanvasTextAlign = 'left';
    if (t.align === 'center') {
      align = 'center';
      x = px.length > 1 ? (px[0].x + px[1].x) / 2 : x0;
    } else if (t.align === 'right') {
      align = 'right';
      x = px.length > 1 ? Math.max(px[0].x, px[1].x) - 6 : x0 + 6;
    }
    ctx.textAlign = align;
    lines.forEach((line, i) => {
      ctx.fillText(line, Math.max(4, Math.min(x, width - 4)), Math.max(2, Math.min(y0 + 6 + i * (size + 3), height - 4)));
    });
    void points;
    ctx.restore();
  }

  private drawShape(
    ctx: CanvasRenderingContext2D,
    kind: DrawingKind,
    points: DrawingPoint[],
    color: string,
    dashed: boolean,
    selected: boolean,
    width: number,
    height: number,
    style?: DrawingStyle,
  ) {
    const px = points.map((p) => this.toPixel(p));
    if (px.some((p) => !p)) return;
    const p = px as XY[];
    const st = style ?? {};

    ctx.save();
    ctx.lineWidth = st.width ?? 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = st.color ?? color;
    ctx.setLineDash(dashFor(dashed ? 'dashed' : st.lineStyle, ctx.lineWidth));
    ctx.font = FONT;

    switch (kind) {
      case 'trendline': {
        if (p.length < 2) break;
        let a = p[0];
        let b = p[1];
        // Extend along the same slope until the line leaves the pane.
        if (st.extend === 'left' || st.extend === 'both') a = projectBack(a, b, width, height);
        if (st.extend === 'right' || st.extend === 'both') b = projectForward(a, p[1], width, height);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        this.drawTextLabel(ctx, st, points, p, width, height);
        break;
      }
      case 'ray': {
        if (p.length < 2) break;
        const far = extendRay(p[0], p[1], { width, height });
        ctx.beginPath();
        ctx.moveTo(p[0].x, p[0].y);
        ctx.lineTo(far.x, far.y);
        ctx.stroke();
        break;
      }
      case 'hline': {
        const bounds = extendBounds(st.extend === 'none' ? 'both' : (st.extend ?? 'both'), 0, width, width);
        ctx.beginPath();
        ctx.moveTo(bounds.from, p[0].y);
        ctx.lineTo(bounds.to, p[0].y);
        ctx.stroke();
        if (st.priceLabel !== false) {
          this.drawPill(ctx, 8, p[0].y, points[0].price.toFixed(this.pricePrecision), st.color ?? color, '#ffffff');
        }
        this.drawTextLabel(ctx, st, points, p, width, height);
        break;
      }
      case 'rect': {
        if (p.length < 2) break;
        const x = Math.min(p[0].x, p[1].x);
        const y = Math.min(p[0].y, p[1].y);
        const w = Math.abs(p[0].x - p[1].x);
        const h = Math.abs(p[0].y - p[1].y);

        const bg = st.background ?? {};
        if (bg.show !== false) {
          ctx.globalAlpha = bg.opacity ?? 0.16;
          ctx.fillStyle = bg.color ?? st.color ?? color;
          ctx.fillRect(x, y, w, h);
          ctx.globalAlpha = 1;
        }

        // Horizontal edges can stretch; vertical edges stay on the anchors.
        const span = extendBounds(st.extend, x, x + w, width);
        ctx.strokeRect(span.from, y, span.to - span.from, h);

        const mid = st.middleLine ?? {};
        if (mid.show) {
          const saved = ctx.strokeStyle;
          const savedDash = ctx.getLineDash();
          ctx.strokeStyle = mid.color ?? '#787b86';
          ctx.setLineDash(dashFor(mid.style ?? 'dashed', ctx.lineWidth));
          ctx.beginPath();
          ctx.moveTo(span.from, y + h / 2);
          ctx.lineTo(span.to, y + h / 2);
          ctx.stroke();
          ctx.strokeStyle = saved;
          ctx.setLineDash(savedDash);
        }

        if (st.priceLabel) {
          this.drawPill(ctx, span.to - 64, y, points[1].price.toFixed(this.pricePrecision), st.color ?? color, '#ffffff');
        }
        this.drawTextLabel(ctx, st, points, p, width, height);
        break;
      }
      case 'fib': {
        if (p.length < 2) break;
        const x0 = Math.min(p[0].x, p[1].x);
        const x1 = Math.max(p[0].x, p[1].x);
        ctx.setLineDash([]);
        ctx.textBaseline = 'bottom';
        for (const level of FIB_LEVELS) {
          const y = p[1].y + (p[0].y - p[1].y) * level.ratio;
          const price = points[1].price + (points[0].price - points[1].price) * level.ratio;
          ctx.strokeStyle = level.color;
          ctx.fillStyle = level.color;
          ctx.beginPath();
          ctx.moveTo(x0, y);
          ctx.lineTo(x1, y);
          ctx.stroke();
          ctx.fillText(`${level.label}  ${price.toFixed(this.pricePrecision)}`, x0 + 4, y - 2);
        }
        break;
      }
    }
    ctx.restore();

    if (selected) {
      for (const q of p) this.drawHandle(ctx, q, color);
    }
  }

  private drawHandle(ctx: CanvasRenderingContext2D, q: XY, color: string) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(q.x, q.y, HANDLE_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = '#1e222d';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.restore();
  }

  private drawPill(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, bg: string, fg: string) {
    ctx.save();
    ctx.font = FONT;
    const w = ctx.measureText(text).width + 12;
    const h = 18;
    roundRectPath(ctx, x, y - h / 2, w, h, 3);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 6, y + 0.5);
    ctx.restore();
  }
}

class DrawingsPaneView implements IPrimitivePaneView {
  constructor(private readonly source: DrawingsPrimitive) {}

  zOrder(): 'top' {
    return 'top';
  }

  renderer(): IPrimitivePaneRenderer | null {
    return this.source.isReady() ? this.source.paneRenderer : null;
  }
}

/** Minimal structural view of fancy-canvas's CanvasRenderingTarget2D (what lightweight-charts passes to renderers). */
interface RenderTarget {
  useMediaCoordinateSpace<T>(f: (scope: { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }) => T): T;
}

class DrawingsRenderer implements IPrimitivePaneRenderer {
  constructor(private readonly source: DrawingsPrimitive) {}

  draw(target: RenderTarget): void {
    target.useMediaCoordinateSpace((scope) => {
      const { width, height } = scope.mediaSize;
      this.source.paneSize = { x: width, y: height };
      this.source.render(scope.context, width, height);
    });
  }
}
