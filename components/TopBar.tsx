'use client';

import { useEffect, useState, type ReactNode } from 'react';
import {
  Activity,
  ChartArea,
  ChartCandlestick,
  ChartColumn,
  ChartLine,
  ChevronDown,
  Clock,
  LayoutGrid,
  Maximize2,
  Minus,
  MousePointer2,
  MoveUpRight,
  Rows3,
  RotateCcw,
  Square,
  Trash,
  TrendingUp,
  Undo2,
} from 'lucide-react';
import { Sparkles } from 'lucide-react';
import { useTerminal } from './terminal-store';
import { AnalysePanel } from './AnalysePanel';
import { useDataSource } from '@/lib/useDataSource';
import { Menu, MenuItem, MenuLabel, MenuSeparator } from './Menu';
import { useRateLimits } from '@/lib/rateBudget';
import { BUDGET_CLASSES, classForAsset, describeLimit, isUnlimited, type BudgetClass } from '@/lib/rateLimits';
import { INDICATORS } from '@/lib/indicators';
import { DRAWING_TOOLS } from '@/lib/drawings';
import { ASSET_CLASS_COLORS, displaySymbol } from '@/lib/symbols';
import { TIMEFRAMES } from '@/lib/timeframes';
import { marketStatus } from '@/lib/timeframes';
import type { ChartType, DrawingTool, LayoutId } from '@/lib/types';

const CHART_TYPES: { id: ChartType; label: string; icon: ReactNode }[] = [
  { id: 'candles', label: 'Candles', icon: <ChartCandlestick size={16} /> },
  { id: 'bars', label: 'Bars', icon: <ChartColumn size={16} /> },
  { id: 'line', label: 'Line', icon: <ChartLine size={16} /> },
  { id: 'area', label: 'Area', icon: <ChartArea size={16} /> },
];

const LAYOUTS: { id: LayoutId; label: string }[] = [
  { id: '1', label: 'Single chart' },
  { id: '2h', label: '2 charts, side by side' },
  { id: '2v', label: '2 charts, stacked' },
  { id: '3', label: '3 charts (1 top, 2 bottom)' },
  { id: '4', label: '4 charts (2 × 2)' },
];

const TOOL_ICONS: Record<DrawingTool, ReactNode> = {
  cursor: <MousePointer2 size={16} />,
  trendline: <TrendingUp size={16} />,
  ray: <MoveUpRight size={16} />,
  hline: <Minus size={16} />,
  rect: <Square size={16} />,
  fib: <Rows3 size={16} />,
};

const TF_GROUPS: { label: string; ids: string[] }[] = [
  { label: 'Minutes', ids: ['1m', '5m', '15m', '30m'] },
  { label: 'Hours', ids: ['1h', '4h'] },
  { label: 'Days and above', ids: ['1D', '1W', '1M'] },
];

function ToolButton({
  active,
  icon,
  children,
  title,
}: {
  active?: boolean;
  icon?: ReactNode;
  children?: ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      className={`flex h-8 items-center gap-1 rounded px-2 text-[13px] transition-colors ${
        active ? 'bg-tv-accent/25 text-white' : 'text-tv-text hover:bg-tv-panel-2'
      }`}
    >
      {icon}
      {children}
    </button>
  );
}

function IconButton({
  active,
  icon,
  title,
  onClick,
  disabled,
}: {
  active?: boolean;
  icon: ReactNode;
  title: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-8 w-8 items-center justify-center rounded transition-colors ${
        active ? 'bg-tv-accent/25 text-white' : 'text-tv-text hover:bg-tv-panel-2'
      } disabled:text-tv-muted/50 disabled:hover:bg-transparent`}
    >
      {icon}
    </button>
  );
}

function LayoutPreview({ id }: { id: LayoutId }) {
  const cells: Record<LayoutId, string[]> = {
    '1': ['col-span-2 row-span-2'],
    '2h': ['row-span-2', 'row-span-2'],
    '2v': ['col-span-2', 'col-span-2'],
    '3': ['col-span-2', '', ''],
    '4': ['', '', '', ''],
  };
  return (
    <span className="grid h-4 w-5 grid-cols-2 grid-rows-2 gap-px">
      {cells[id].map((c, i) => (
        <span key={i} className={`bg-current/70 ${c}`} />
      ))}
    </span>
  );
}

const BUDGET_LABELS: Record<BudgetClass, string> = {
  stocks: 'Stocks',
  crypto: 'Crypto',
  forex: 'Forex',
  indices: 'Indices',
  reference: 'Reference',
};

function MarketStatus() {
  const { activePane } = useTerminal();
  const { limits } = useRateLimits();
  const dataSource = useDataSource();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const handle = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(handle);
  }, []);
  if (now == null) return null;
  const open = marketStatus(activePane.assetClass, new Date(now)) === 'open';
  const label =
    activePane.assetClass === 'crypto'
      ? 'Crypto · 24/7'
      : activePane.assetClass === 'forex'
        ? open
          ? 'FX market open'
          : 'FX market closed'
        : open
          ? 'US market open'
          : 'US market closed';
  const cls = classForAsset(activePane.assetClass);
  const limit = limits[cls];
  const isCurrencies = activePane.assetClass === 'crypto' || activePane.assetClass === 'forex';
  // Free-tier stocks/indices are delayed; paid Currencies plans are real-time.
  const delayText = isUnlimited(limit) ? (isCurrencies ? ' · real-time' : '') : isCurrencies ? '' : ' · 15m delayed';
  const breakdown = BUDGET_CLASSES.map((c) => `${BUDGET_LABELS[c]} ${describeLimit(limits[c])}`).join(' · ');
  return (
    <>
      <span className="hidden items-center gap-1.5 text-[12px] text-tv-muted md:flex" title={label}>
        <span className={`h-2 w-2 rounded-full ${open ? 'pv-live-dot bg-tv-up' : 'bg-tv-muted'}`} />
        {label}
      </span>
      {dataSource === 'demo' ? (
        <span
          className="hidden rounded-sm border border-tv-crypto/50 bg-tv-crypto/10 px-1.5 py-0.5 text-[11px] text-tv-crypto lg:inline"
          title="No POLYGON_API_KEY is configured, so the proxy is serving simulated candles from lib/demo. Add a key to .env.local and restart for live Polygon data."
        >
          Demo data · simulated
        </span>
      ) : (
        <span
          className="hidden rounded-sm border border-tv-border px-1.5 py-0.5 text-[11px] text-tv-muted lg:inline"
          title={`Polygon request budgets per asset class — ${breakdown}. The proxy queues requests above a class's budget (configure with POLYGON_RATE_LIMITS).`}
        >
          Polygon · {BUDGET_LABELS[cls]} {describeLimit(limit)}
          {delayText}
        </span>
      )}
    </>
  );
}

export default function TopBar() {
  const t = useTerminal();
  const pane = t.activePane;
  const dataSource = useDataSource();
  const [analyseOpen, setAnalyseOpen] = useState(false);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  };

  return (
    <header className="flex h-12 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-tv-border bg-tv-panel px-2 [scrollbar-width:none]">
      {/* Brand */}
      <div className="mr-2 flex items-center gap-2 px-1">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-tv-accent/20 text-tv-accent">
          <ChartCandlestick size={18} />
        </span>
        <span className="hidden text-[15px] font-semibold tracking-tight sm:inline">PolyView</span>
      </div>

      {/* Symbol */}
      <Menu
        trigger={(open) => (
          <ToolButton active={open} title="Change symbol (Ctrl+K)">
            <span className={`font-semibold ${ASSET_CLASS_COLORS[pane.assetClass]}`}>{displaySymbol(pane.symbol)}</span>
            <span className="hidden max-w-[160px] truncate text-[12px] text-tv-muted md:inline">{pane.name}</span>
            <ChevronDown size={14} className="text-tv-muted" />
          </ToolButton>
        )}
      >
        <MenuItem label="Search symbol…" hint="Ctrl+K" onClick={() => t.openSearch(pane.id)} />
        <MenuItem label="Toggle watchlist" hint={t.watchlist.includes(pane.symbol) ? '★ remove' : '☆ add'} onClick={() => t.toggleWatchlist(pane.symbol)} />
      </Menu>

      <div className="mx-1 hidden h-6 w-px shrink-0 bg-tv-border lg:block" />

      {/* Timeframe */}
      <Menu
        trigger={(open) => (
          <ToolButton active={open} icon={<Clock size={16} />} title="Timeframe">
            {pane.timeframe}
          </ToolButton>
        )}
      >
        {TF_GROUPS.map((group) => (
          <div key={group.label}>
            <MenuLabel>{group.label}</MenuLabel>
            {group.ids.map((id) => {
              const tf = TIMEFRAMES.find((x) => x.id === id)!;
              return (
                <MenuItem
                  key={id}
                  label={tf.label}
                  checked={pane.timeframe === tf.id}
                  onClick={() => t.updatePane(pane.id, { timeframe: tf.id })}
                />
              );
            })}
          </div>
        ))}
      </Menu>

      {/* Chart type */}
      <Menu
        trigger={(open) => (
          <ToolButton active={open} icon={CHART_TYPES.find((c) => c.id === pane.chartType)?.icon} title="Chart type" />
        )}
      >
        {CHART_TYPES.map((c) => (
          <MenuItem
            key={c.id}
            icon={c.icon}
            label={c.label}
            checked={pane.chartType === c.id}
            onClick={() => t.updatePane(pane.id, { chartType: c.id })}
          />
        ))}
      </Menu>

      {/* Indicators */}
      <Menu
        className="w-72"
        trigger={(open) => (
          <ToolButton active={open} icon={<Activity size={16} />} title="Indicators">
            <span className="hidden lg:inline">Indicators</span>
          </ToolButton>
        )}
      >
        <MenuLabel>Indicators{pane.indicators.length ? ` · ${pane.indicators.length} active` : ''}</MenuLabel>
        {INDICATORS.map((ind) => (
          <MenuItem
            key={ind.id}
            icon={<span className="inline-block h-2 w-2 rounded-full" style={{ background: ind.color }} />}
            label={ind.name}
            hint={ind.pane === 'sub' ? 'pane' : ind.id === 'volume' ? 'overlay' : 'overlay'}
            checked={pane.indicators.includes(ind.id)}
            keepOpen
            onClick={() =>
              t.updatePane(pane.id, {
                indicators: pane.indicators.includes(ind.id)
                  ? pane.indicators.filter((x) => x !== ind.id)
                  : [...pane.indicators, ind.id],
              })
            }
          />
        ))}
        {pane.indicators.length > 0 && (
          <>
            <MenuSeparator />
            <MenuItem label="Remove all indicators" onClick={() => t.updatePane(pane.id, { indicators: [] })} />
          </>
        )}
      </Menu>

      {/* Layouts */}
      <Menu
        trigger={(open) => (
          <ToolButton active={open} icon={<LayoutGrid size={16} />} title="Chart layout">
            <span className="hidden lg:inline">Layout</span>
          </ToolButton>
        )}
      >
        <MenuLabel>Chart layout · auto-saved in this browser</MenuLabel>
        {LAYOUTS.map((l) => (
          <MenuItem
            key={l.id}
            icon={<LayoutPreview id={l.id} />}
            label={l.label}
            checked={t.layout === l.id}
            onClick={() => t.setLayout(l.id)}
          />
        ))}
      </Menu>

      <div className="mx-1 hidden h-6 w-px shrink-0 bg-tv-border lg:block" />

      {/* Reset chart view */}
      <div className="hidden lg:block">
        <IconButton icon={<RotateCcw size={16} />} title="Reset chart view (fit all bars)" onClick={t.resetChartView} />
      </div>

      {/*
        Drawing tools. On a phone there is no room for nine icons in a row, and the
        ones that overflowed were unreachable with no way to scroll the bar, so they
        collapse into a menu below the lg breakpoint.
      */}
      <div className="hidden items-center gap-0.5 lg:flex">
        {DRAWING_TOOLS.map((d) => (
          <IconButton
            key={d.id}
            active={t.tool === d.id}
            icon={TOOL_ICONS[d.id]}
            title={`${d.label} — ${d.hint}`}
            onClick={() => t.setTool(t.tool === d.id ? 'cursor' : d.id)}
          />
        ))}
        <IconButton
          icon={<Undo2 size={16} />}
          title="Undo last drawing (Ctrl+Z)"
          onClick={t.undoDrawing}
          disabled={!pane.undoStack.length}
        />
        <IconButton
          icon={<Trash size={16} />}
          title="Remove all drawings on this chart"
          onClick={t.clearDrawings}
          disabled={!pane.drawings.length}
        />
      </div>

      {/* Compact drawing menu for narrow screens */}
      <div className="lg:hidden">
        <Menu
          align="right"
          className="w-52"
          trigger={(open) => (
            <ToolButton
              active={open || t.tool !== 'cursor'}
              icon={TOOL_ICONS[t.tool] ?? TOOL_ICONS.cursor}
              title="Drawing tools"
            >
              <span className="sr-only">Drawing tools</span>
            </ToolButton>
          )}
        >
          <MenuLabel>Drawing tools</MenuLabel>
          {DRAWING_TOOLS.map((d) => (
            <MenuItem
              key={d.id}
              icon={TOOL_ICONS[d.id]}
              label={d.label}
              checked={t.tool === d.id}
              onClick={() => t.setTool(t.tool === d.id ? 'cursor' : d.id)}
            />
          ))}
          <MenuSeparator />
          <MenuItem
            icon={<Undo2 size={16} />}
            label="Undo last drawing"
            disabled={!pane.undoStack.length}
            onClick={t.undoDrawing}
          />
          <MenuItem
            icon={<Trash size={16} />}
            label="Remove all drawings"
            disabled={!pane.drawings.length}
            onClick={t.clearDrawings}
          />
        </Menu>
      </div>

      {/* Right side */}
      <div className="ml-auto flex items-center gap-3 pr-1">
        <button
          type="button"
          onClick={() => setAnalyseOpen(true)}
          title="Analyse the market and get a trade"
          className="flex h-8 items-center gap-1.5 rounded bg-tv-accent px-3 text-[13px] font-medium text-white transition hover:brightness-110"
        >
          <Sparkles size={15} />
          <span className="hidden sm:inline">Analyse</span>
        </button>
        <MarketStatus />
        <span className="hidden text-[12px] text-tv-muted lg:inline">
          {dataSource === 'demo' ? 'Simulated feed' : 'Data by Polygon.io'}
        </span>
        <div className="hidden lg:block">
          <IconButton icon={<Maximize2 size={16} />} title="Toggle fullscreen" onClick={toggleFullscreen} />
        </div>
      </div>

      {analyseOpen && (
        <AnalysePanel
          symbols={t.watchlist.length ? t.watchlist : [pane.symbol]}
          timeframe={pane.timeframe}
          onClose={() => setAnalyseOpen(false)}
        />
      )}
    </header>
  );
}
