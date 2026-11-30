import type { DrawingKind, DrawingTool } from './types';

export interface XY {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface DrawingToolDef {
  id: DrawingTool;
  label: string;
  hint: string;
  points: 1 | 2;
}

export const DRAWING_TOOLS: DrawingToolDef[] = [
  { id: 'cursor', label: 'Cursor', hint: 'Select and move drawings', points: 1 },
  { id: 'trendline', label: 'Trend Line', hint: 'Click to start, click again to finish', points: 2 },
  { id: 'ray', label: 'Ray', hint: 'Click to start, click again to finish', points: 2 },
  { id: 'hline', label: 'Horizontal Line', hint: 'Click to place', points: 1 },
  { id: 'rect', label: 'Rectangle', hint: 'Click one corner, click the opposite corner', points: 2 },
  { id: 'fib', label: 'Fib Retracement', hint: 'Click the first point, click the second point', points: 2 },
];

export const DEFAULT_DRAWING_COLOR = '#2962ff';

export const FIB_LEVELS: { ratio: number; label: string; color: string }[] = [
  { ratio: 0, label: '0', color: '#787b86' },
  { ratio: 0.236, label: '0.236', color: '#f23645' },
  { ratio: 0.382, label: '0.382', color: '#f23645' },
  { ratio: 0.5, label: '0.5', color: '#2962ff' },
  { ratio: 0.618, label: '0.618', color: '#089981' },
  { ratio: 0.786, label: '0.786', color: '#089981' },
  { ratio: 1, label: '1', color: '#787b86' },
];

export function drawingToolDef(id: DrawingTool): DrawingToolDef {
  return DRAWING_TOOLS.find((t) => t.id === id) ?? DRAWING_TOOLS[0];
}

export function distToSegment(p: XY, a: XY, b: XY): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Extend the segment a→b until it leaves the pane (plus a margin), in the direction a→b. */
export function extendRay(a: XY, b: XY, size: Size): XY {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const margin = 2000;
  if (Math.abs(dx) < 1e-9) return { x: a.x, y: dy >= 0 ? size.height + margin : -margin };
  const t = dx > 0 ? (size.width + margin - a.x) / dx : (-margin - a.x) / dx;
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/** Pixel-space hit test. `px` holds the drawing's anchors converted to pane pixels. */
export function hitTestBody(kind: DrawingKind, px: XY[], m: XY, size: Size, tol = 6): boolean {
  if (px.length === 0) return false;
  switch (kind) {
    case 'hline':
      return Math.abs(m.y - px[0].y) <= tol;
    case 'trendline':
      return px.length > 1 && distToSegment(m, px[0], px[1]) <= tol;
    case 'ray':
      return px.length > 1 && distToSegment(m, px[0], extendRay(px[0], px[1], size)) <= tol;
    case 'rect': {
      if (px.length < 2) return false;
      const x = Math.min(px[0].x, px[1].x);
      const y = Math.min(px[0].y, px[1].y);
      const w = Math.abs(px[0].x - px[1].x);
      const h = Math.abs(px[0].y - px[1].y);
      if (m.x >= x && m.x <= x + w && m.y >= y && m.y <= y + h) return true;
      const tl = { x, y };
      const tr = { x: x + w, y };
      const bl = { x, y: y + h };
      const br = { x: x + w, y: y + h };
      return (
        distToSegment(m, tl, tr) <= tol ||
        distToSegment(m, bl, br) <= tol ||
        distToSegment(m, tl, bl) <= tol ||
        distToSegment(m, tr, br) <= tol
      );
    }
    case 'fib': {
      if (px.length < 2) return false;
      const x0 = Math.min(px[0].x, px[1].x);
      const x1 = Math.max(px[0].x, px[1].x);
      if (m.x < x0 - tol || m.x > x1 + tol) return false;
      for (const level of FIB_LEVELS) {
        const y = px[1].y + (px[0].y - px[1].y) * level.ratio;
        if (Math.abs(m.y - y) <= tol) return true;
      }
      return false;
    }
  }
}
