'use client';

import type { DrawingsPrimitive } from './chart/DrawingsPrimitive';
import { useTerminal } from './terminal-store';
import ChartPane from './ChartPane';
import type { LayoutId } from '@/lib/types';

const LAYOUT_CLASS: Record<LayoutId, string> = {
  '1': 'grid-cols-1 grid-rows-1',
  '2h': 'grid-cols-2 grid-rows-1',
  '2v': 'grid-cols-1 grid-rows-2',
  '3': 'grid-cols-2 grid-rows-2',
  '4': 'grid-cols-2 grid-rows-2',
};

interface Props {
  registerController: (id: string, controller: DrawingsPrimitive) => void;
  unregisterController: (id: string) => void;
  registerResetHandler: (id: string, reset: () => void) => void;
  unregisterResetHandler: (id: string) => void;
}

export default function ChartGrid({ registerController, unregisterController, registerResetHandler, unregisterResetHandler }: Props) {
  const { panes, layout, activePaneId } = useTerminal();

  return (
    <main className={`grid min-h-0 min-w-0 flex-1 gap-px bg-tv-border ${LAYOUT_CLASS[layout]}`}>
      {panes.map((pane, i) => (
        <div
          key={pane.id}
          className={`relative min-h-0 min-w-0 bg-tv-bg ${layout === '3' && i === 0 ? 'col-span-2' : ''}`}
        >
          <ChartPane
            pane={pane}
            active={pane.id === activePaneId}
            registerController={registerController}
            unregisterController={unregisterController}
            registerResetHandler={registerResetHandler}
            unregisterResetHandler={unregisterResetHandler}
          />
        </div>
      ))}
    </main>
  );
}
