'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

const MenuContext = createContext<{ close: () => void }>({ close: () => {} });

interface MenuProps {
  trigger: (open: boolean) => ReactNode;
  children: ReactNode;
  align?: 'left' | 'right';
  className?: string;
}

/** Minimal dropdown: click the trigger to toggle, click outside or press Esc to close. */
export function Menu({ trigger, children, align = 'left', className = '' }: MenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <div onClick={() => setOpen((o) => !o)}>{trigger(open)}</div>
      {open && (
        <MenuContext.Provider value={{ close: () => setOpen(false) }}>
          <div
            className={`absolute top-full z-50 mt-1 min-w-[11rem] rounded-md border border-tv-border bg-tv-panel py-1 shadow-[0_8px_24px_rgba(0,0,0,0.45)] ${
              align === 'right' ? 'right-0' : 'left-0'
            } ${className}`}
          >
            {children}
          </div>
        </MenuContext.Provider>
      )}
    </div>
  );
}

interface MenuItemProps {
  icon?: ReactNode;
  label: ReactNode;
  hint?: ReactNode;
  checked?: boolean;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  keepOpen?: boolean;
}

export function MenuItem({ icon, label, hint, checked, active, danger, disabled, onClick, keepOpen }: MenuItemProps) {
  const { close } = useContext(MenuContext);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (disabled) return;
        onClick?.();
        if (!keepOpen) close();
      }}
      className={`flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[13px] sm:py-1.5 ${
        disabled
          ? 'cursor-not-allowed text-tv-muted/50'
          : danger
            ? 'text-tv-down hover:bg-tv-panel-2'
            : active
              ? 'bg-tv-panel-2/60 text-white hover:bg-tv-panel-2'
              : 'text-tv-text hover:bg-tv-panel-2'
      }`}
    >
      <span className="flex w-4 shrink-0 justify-center text-tv-muted">{icon}</span>
      <span className="flex-1 truncate">{label}</span>
      {hint && <span className="text-[11px] text-tv-muted">{hint}</span>}
      {checked != null && (
        <span className={`flex w-4 justify-center ${checked ? 'text-tv-accent' : 'text-transparent'}`}>✓</span>
      )}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="my-1 h-px bg-tv-border" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-tv-muted">{children}</div>;
}
