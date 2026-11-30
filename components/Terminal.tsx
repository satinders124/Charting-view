'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ChartGrid from './ChartGrid';
import SymbolSearch from './SymbolSearch';
import TopBar from './TopBar';
import Watchlist from './Watchlist';
import { TerminalContext, loadDrawings, loadWatchlist, saveDrawings, saveWatchlist, type TerminalApi } from './terminal-store';
import type { DrawingsPrimitive } from './chart/DrawingsPrimitive';
import { DEFAULT_SYMBOL, DEFAULT_WATCHLIST, classifySymbol, infoFor } from '@/lib/symbols';
import { INDICATORS } from '@/lib/indicators';
import { TIMEFRAMES } from '@/lib/timeframes';
import type { ChartTimeZone, ChartType, Drawing, DrawingTool, IndicatorId, LayoutId, PaneState, SymbolInfo, Timeframe, TradingSession } from '@/lib/types';
import { uid } from '@/lib/format';

const LAYOUT_COUNT: Record<LayoutId, number> = { '1': 1, '2h': 2, '2v': 2, '3': 3, '4': 4 };
const WORKSPACE_STORAGE_KEY = 'pv:workspace:v1';
const VALID_LAYOUTS = new Set<LayoutId>(['1', '2h', '2v', '3', '4']);
const VALID_CHART_TYPES = new Set<ChartType>(['candles', 'bars', 'line', 'area']);
const VALID_TIMEFRAMES = new Set<Timeframe>(TIMEFRAMES.map((tf) => tf.id));
const VALID_TIME_ZONES = new Set<ChartTimeZone>(['local', 'UTC', 'America/New_York', 'Australia/Brisbane']);
const VALID_SESSIONS = new Set<TradingSession>(['all', 'regular']);
const VALID_INDICATORS = new Set<IndicatorId>(INDICATORS.map((indicator) => indicator.id));

interface SavedWorkspace {
  panes: PaneState[];
  activePaneId: string;
  layout: LayoutId;
}

function loadWorkspace(): SavedWorkspace | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as Record<string, unknown>;
    const layout = saved.layout as LayoutId;
    if (!VALID_LAYOUTS.has(layout) || !Array.isArray(saved.panes)) return null;
    const required = LAYOUT_COUNT[layout];
    if (saved.panes.length < required) return null;

    const panes = saved.panes.slice(0, required).map((value, i) => {
      const p = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
      const symbol = typeof p.symbol === 'string' && p.symbol ? p.symbol : DEFAULT_SYMBOL.symbol;
      const symbolInfo = infoFor(symbol);
      const chartType = VALID_CHART_TYPES.has(p.chartType as ChartType) ? (p.chartType as ChartType) : 'candles';
      const timeframe = VALID_TIMEFRAMES.has(p.timeframe as Timeframe) ? (p.timeframe as Timeframe) : '1D';
      const timeZone = VALID_TIME_ZONES.has(p.timeZone as ChartTimeZone) ? (p.timeZone as ChartTimeZone) : 'local';
      const session = VALID_SESSIONS.has(p.session as TradingSession) ? (p.session as TradingSession) : 'all';
      const sessionBreaks = typeof p.sessionBreaks === 'boolean' ? p.sessionBreaks : true;
      const indicators = Array.isArray(p.indicators)
        ? [...new Set(p.indicators.filter((id): id is IndicatorId => typeof id === 'string' && VALID_INDICATORS.has(id as IndicatorId)))]
        : ['volume' as IndicatorId];
      const id = typeof p.id === 'string' && p.id ? p.id : `saved-${i}`;
      return makePane(id, {
        symbol,
        name: typeof p.name === 'string' ? p.name : symbolInfo.name,
        assetClass: classifySymbol(symbol),
        timeframe,
        chartType,
        indicators,
        timeZone,
        session,
        sessionBreaks,
        drawings: loadDrawings(symbol),
        undoStack: [],
      });
    });
    const activePaneId = panes.some((pane) => pane.id === saved.activePaneId) ? String(saved.activePaneId) : panes[0].id;
    return { panes, activePaneId, layout };
  } catch {
    return null;
  }
}

function saveWorkspace(panes: PaneState[], activePaneId: string, layout: LayoutId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      WORKSPACE_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        activePaneId,
        layout,
        panes: panes.map(({ id, symbol, name, timeframe, chartType, indicators, timeZone, sessionBreaks, session }) => ({
          id,
          symbol,
          name,
          timeframe,
          chartType,
          indicators,
          timeZone,
          sessionBreaks,
          session,
        })),
      }),
    );
  } catch {
    // Workspace persistence is best-effort when browser storage is full or disabled.
  }
}

function makePane(id: string, base?: Partial<PaneState>): PaneState {
  return {
    id,
    symbol: DEFAULT_SYMBOL.symbol,
    name: DEFAULT_SYMBOL.name,
    assetClass: DEFAULT_SYMBOL.assetClass,
    timeframe: '1D',
    chartType: 'candles',
    indicators: ['volume'],
    drawings: [],
    undoStack: [],
    timeZone: 'local',
    sessionBreaks: true,
    session: 'all',
    ...base,
  };
}

export default function Terminal() {
  const [panes, setPanes] = useState<PaneState[]>(() => [makePane('p0')]);
  const [activePaneId, setActivePaneId] = useState('p0');
  const [layout, setLayoutState] = useState<LayoutId>('1');
  const [tool, setTool] = useState<DrawingTool>('cursor');
  const [watchlist, setWatchlist] = useState<string[]>(DEFAULT_WATCHLIST);
  const [search, setSearch] = useState<{ open: boolean; paneId: string | null }>({ open: false, paneId: null });
  const [workspaceLoaded, setWorkspaceLoaded] = useState(false);

  const controllers = useRef(new Map<string, DrawingsPrimitive>());
  const resetHandlers = useRef(new Map<string, () => void>());
  const panesRef = useRef(panes);
  panesRef.current = panes;
  const activeRef = useRef(activePaneId);
  activeRef.current = activePaneId;
  const searchRef = useRef(search);
  searchRef.current = search;
  const toolRef = useRef(tool);
  toolRef.current = tool;

  // Persisted watchlist.
  useEffect(() => {
    setWatchlist(loadWatchlist(DEFAULT_WATCHLIST));
  }, []);
  useEffect(() => {
    saveWatchlist(watchlist);
  }, [watchlist]);

  // Restore the current workspace only after hydration, then persist edits automatically in this browser.
  useEffect(() => {
    const saved = loadWorkspace();
    if (saved) {
      setPanes(saved.panes);
      setActivePaneId(saved.activePaneId);
      setLayoutState(saved.layout);
    }
    setWorkspaceLoaded(true);
  }, []);
  useEffect(() => {
    if (workspaceLoaded) saveWorkspace(panes, activePaneId, layout);
  }, [workspaceLoaded, panes, activePaneId, layout]);

  const updatePane = useCallback((id: string, patch: Partial<PaneState>) => {
    setPanes((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }, []);

  const setSymbolForPane = useCallback(
    (id: string, info: SymbolInfo) => {
      updatePane(id, {
        symbol: info.symbol,
        name: info.name,
        assetClass: info.assetClass ?? classifySymbol(info.symbol),
        drawings: loadDrawings(info.symbol),
        undoStack: [],
      });
    },
    [updatePane],
  );

  const setLayout = useCallback((next: LayoutId) => {
    setLayoutState(next);
    setPanes((ps) => {
      const count = LAYOUT_COUNT[next];
      if (ps.length === count) return ps;
      if (ps.length > count) return ps.slice(0, count);
      const active = ps.find((p) => p.id === activeRef.current) ?? ps[0];
      const extra = Array.from({ length: count - ps.length }, (_, i) =>
        makePane(`${uid()}${i}`, {
          symbol: active.symbol,
          name: active.name,
          assetClass: active.assetClass,
          timeframe: active.timeframe,
          chartType: active.chartType,
          indicators: [...active.indicators],
          timeZone: active.timeZone,
          sessionBreaks: active.sessionBreaks,
          session: active.session,
          drawings: loadDrawings(active.symbol),
        }),
      );
      return [...ps, ...extra];
    });
  }, []);

  const registerController = useCallback((id: string, controller: DrawingsPrimitive) => {
    controllers.current.set(id, controller);
  }, []);
  const unregisterController = useCallback((id: string) => {
    controllers.current.delete(id);
  }, []);
  const registerResetHandler = useCallback((id: string, reset: () => void) => {
    resetHandlers.current.set(id, reset);
  }, []);
  const unregisterResetHandler = useCallback((id: string) => {
    resetHandlers.current.delete(id);
  }, []);
  const resetChartView = useCallback(() => {
    resetHandlers.current.get(activeRef.current)?.();
  }, []);

  const activeController = (): DrawingsPrimitive | null => controllers.current.get(activeRef.current) ?? null;

  const clearDrawings = useCallback(() => {
    const controller = activeController();
    if (controller) controller.clear();
    else updatePane(activeRef.current, { drawings: [], undoStack: [] });
  }, [updatePane]);

  const undoDrawing = useCallback(() => {
    const pane = panesRef.current.find((p) => p.id === activeRef.current);
    if (!pane || !pane.undoStack.length) return;
    const previous = pane.undoStack[pane.undoStack.length - 1];
    updatePane(pane.id, { drawings: previous, undoStack: pane.undoStack.slice(0, -1) });
    saveDrawings(pane.symbol, previous);
  }, [updatePane]);

  const toggleWatchlist = useCallback((symbol: string) => {
    setWatchlist((w) => (w.includes(symbol) ? w.filter((s) => s !== symbol) : [...w, symbol]));
  }, []);
  const removeFromWatchlist = useCallback((symbol: string) => {
    setWatchlist((w) => w.filter((s) => s !== symbol));
  }, []);
  const openSearch = useCallback((paneId?: string) => {
    setSearch({ open: true, paneId: paneId ?? activeRef.current });
  }, []);
  const closeSearch = useCallback(() => {
    setSearch((s) => ({ ...s, open: false }));
  }, []);
  const setActivePane = useCallback((id: string) => setActivePaneId(id), []);

  // Global shortcuts: Ctrl/⌘+K search · Esc cancel/close · Delete remove drawing · Ctrl/⌘+Z undo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      const mod = e.ctrlKey || e.metaKey;

      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearch((s) => ({ open: !s.open, paneId: activeRef.current }));
        return;
      }

      if (e.key === 'Escape') {
        if (searchRef.current.open) {
          setSearch((s) => ({ ...s, open: false }));
          return;
        }
        if (toolRef.current !== 'cursor') {
          setTool('cursor');
          return;
        }
        activeController()?.cancel();
        return;
      }

      if (typing) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (activeController()?.removeSelected()) e.preventDefault();
        return;
      }
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        undoDrawing();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undoDrawing]);

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];

  const api = useMemo<TerminalApi>(
    () => ({
      panes,
      activePane,
      activePaneId,
      layout,
      tool,
      watchlist,
      search,
      setActivePane,
      setLayout,
      updatePane,
      setSymbolForPane,
      setTool,
      toggleWatchlist,
      removeFromWatchlist,
      openSearch,
      closeSearch,
      clearDrawings,
      undoDrawing,
      resetChartView,
    }),
    [
      panes,
      activePane,
      activePaneId,
      layout,
      tool,
      watchlist,
      search,
      setActivePane,
      setLayout,
      updatePane,
      setSymbolForPane,
      toggleWatchlist,
      removeFromWatchlist,
      openSearch,
      closeSearch,
      clearDrawings,
      undoDrawing,
      resetChartView,
    ],
  );

  return (
    <TerminalContext.Provider value={api}>
      <div className="flex h-screen flex-col overflow-hidden bg-tv-bg text-tv-text">
        <TopBar />
        <div className="flex min-h-0 flex-1">
          <Watchlist />
          <ChartGrid
            registerController={registerController}
            unregisterController={unregisterController}
            registerResetHandler={registerResetHandler}
            unregisterResetHandler={unregisterResetHandler}
          />
        </div>
        {search.open && <SymbolSearch />}
      </div>
    </TerminalContext.Provider>
  );
}

// Keep tree-shaking honest about types used only in signatures above.
export type { Drawing };
