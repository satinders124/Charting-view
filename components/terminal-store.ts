'use client';

import { createContext, useContext } from 'react';
import type { DrawingsPrimitive } from './chart/DrawingsPrimitive';
import type { Drawing, DrawingTool, LayoutId, PaneState, SymbolInfo } from '@/lib/types';

export interface TerminalApi {
  panes: PaneState[];
  activePane: PaneState;
  activePaneId: string;
  layout: LayoutId;
  tool: DrawingTool;
  watchlist: string[];
  search: { open: boolean; paneId: string | null };

  setActivePane: (id: string) => void;
  setLayout: (layout: LayoutId) => void;
  updatePane: (id: string, patch: Partial<PaneState>) => void;
  setSymbolForPane: (id: string, info: SymbolInfo) => void;
  setTool: (tool: DrawingTool) => void;
  toggleWatchlist: (symbol: string) => void;
  removeFromWatchlist: (symbol: string) => void;
  openSearch: (paneId?: string) => void;
  closeSearch: () => void;
  clearDrawings: () => void;
  undoDrawing: () => void;
  resetChartView: () => void;
}

export const TerminalContext = createContext<TerminalApi | null>(null);

export function useTerminal(): TerminalApi {
  const ctx = useContext(TerminalContext);
  if (!ctx) throw new Error('useTerminal must be used inside <Terminal>');
  return ctx;
}

export const WATCHLIST_STORAGE_KEY = 'pv:watchlist';

export function drawingsStorageKey(symbol: string): string {
  return `pv:drawings:${symbol}`;
}

export function loadDrawings(symbol: string): Drawing[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(drawingsStorageKey(symbol));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (d): d is Drawing =>
        !!d && typeof d === 'object' && typeof (d as Drawing).id === 'string' && Array.isArray((d as Drawing).points),
    );
  } catch {
    return [];
  }
}

export function saveDrawings(symbol: string, drawings: Drawing[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(drawingsStorageKey(symbol), JSON.stringify(drawings));
  } catch {
    // Storage may be full or disabled — drawings simply won't persist.
  }
}

export function loadWatchlist(fallback: string[]): string[] {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : fallback;
  } catch {
    return fallback;
  }
}

export function saveWatchlist(symbols: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(symbols));
  } catch {
    // ignore
  }
}
