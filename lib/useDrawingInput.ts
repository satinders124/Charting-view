/**
 * Pointer input for chart drawings.
 *
 * Why this exists: browser touch events do not fire `mousemove`, so a finger drag
 * produces `mousedown` then nothing until `mouseup`. Every drawing built by dragging
 * collapsed to a single click, and click-placement could not be previewed at all.
 *
 * Pointer Events unify mouse, finger and stylus. The decisions that matter:
 *
 *  - `touch-action: none` on the hit surface. Without it the browser consumes the
 *    gesture for scrolling and stops sending moves (and on some browsers cancels
 *    the pointer stream entirely).
 *  - A finger wobbles more than a mouse. Separate hit tolerances, larger for touch,
 *    or handles are impossible to grab.
 *  - Do not call preventDefault on pointerdown: lightcharts decides whether the
 *    press is a chart pan or a drawing event, and native scrolling is already
 *    suppressed by touch-action.
 */
import { useCallback, useEffect, useRef } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';

export interface PanePoint {
  x: number;
  y: number;
  inside: boolean;
}

export interface DrawingInputHandlers {
  isReady: () => boolean;
  isInteracting: () => boolean;
  pointerDown: (x: number, y: number, pointerType: string) => boolean;
  pointerMove: (x: number, y: number, inside: boolean) => void;
  pointerUp: (x: number, y: number, inside: boolean) => void;
  /** Live touch position while a tool is armed, so touch gets the same preview as a mouse. */
  pointerHover: (x: number, y: number, inside: boolean) => void;
}

/** Movement past this many px cancels a tap (so panning never leaves a stray drawing). */
const TAP_SLOP_PX = 10;

export function useDrawingInput(
  containerRef: React.RefObject<HTMLDivElement | null>,
  handlersRef: React.RefObject<DrawingInputHandlers | null>,
) {
  const activePointerId = useRef<number | null>(null);
  const pressStart = useRef<{ x: number; y: number } | null>(null);
  const movedRef = useRef(false);
  const lastHover = useRef<{ x: number; y: number } | null>(null);

  const panePoint = useCallback(
    (clientX: number, clientY: number): PanePoint | null => {
      const el = containerRef.current;
      if (!el) return null;
      // The first canvas inside the chart container is the main price pane.
      const canvas = el.querySelector('canvas');
      const rect = (canvas ?? el).getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      return { x, y, inside: x >= 0 && y >= 0 && x <= rect.width && y <= rect.height };
    },
    [containerRef],
  );

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const h = handlersRef.current;
      if (!h || !h.isReady()) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const pt = panePoint(e.clientX, e.clientY);
      if (!pt || !pt.inside) return;

      activePointerId.current = e.pointerId;
      pressStart.current = { x: e.clientX, y: e.clientY };
      movedRef.current = false;

      // Capture so moves keep arriving if the finger leaves the pane.
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* capture is best-effort; the window listeners are the fallback */
      }

      h.pointerDown(pt.x, pt.y, e.pointerType);
    },
    [handlersRef, panePoint],
  );

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const h = handlersRef.current;
      if (!h || !h.isReady()) return;
      const pt = panePoint(e.clientX, e.clientY);
      if (!pt) return;

      const start = pressStart.current;
      const dragging = activePointerId.current === e.pointerId && start !== null;
      if (start) {
        if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > TAP_SLOP_PX) movedRef.current = true;
      }

      if (!pt.inside && !dragging && !h.isInteracting()) {
        lastHover.current = null;
        return;
      }

      lastHover.current = { x: pt.x, y: pt.y };
      h.pointerMove(pt.x, pt.y, pt.inside);

      // A finger has no hover state; feed the preview from the move so the shape
      // follows the finger exactly like a mouse.
      if (e.pointerType === 'touch') h.pointerHover(pt.x, pt.y, pt.inside && !dragging);
    },
    [handlersRef, panePoint],
  );

  const finish = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
      if (activePointerId.current !== e.pointerId) return;
      const h = handlersRef.current;
      const pt = panePoint(e.clientX, e.clientY);
      activePointerId.current = null;
      pressStart.current = null;
      if (cancelled) {
        movedRef.current = false;
        return;
      }
      if (!h) return;
      if (pt) h.pointerUp(pt.x, pt.y, pt.inside);
      movedRef.current = false;
    },
    [handlersRef, panePoint],
  );

  const onPointerUp = useCallback((e: ReactPointerEvent<HTMLDivElement>) => finish(e, false), [finish]);
  const onPointerCancel = useCallback((e: ReactPointerEvent<HTMLDivElement>) => finish(e, true), [finish]);

  /**
   * Mouse moves that never press (hover preview). Touch never reaches this path,
   * so there is no duplicated work for fingers.
   */
  useEffect(() => {
    const onMove = (e: globalThis.PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const h = handlersRef.current;
      if (!h || !h.isReady()) return;
      const pt = panePoint(e.clientX, e.clientY);
      if (!pt) return;
      if (!pt.inside && !h.isInteracting()) {
        lastHover.current = null;
        return;
      }
      lastHover.current = { x: pt.x, y: pt.y };
      h.pointerMove(pt.x, pt.y, pt.inside);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, [handlersRef, panePoint]);

  /**
   * Swallow the click that follows a drag. Without this, completing a drawing by
   * dragging also fires a click, which immediately begins a second drawing.
   */
  const consumeClickIfDragged = useCallback(() => {
    if (!movedRef.current) return false;
    movedRef.current = false;
    return true;
  }, []);

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    consumeClickIfDragged,
    panePoint,
  };
}

export type { ReactMouseEvent };
