'use client';

/**
 * Drawing settings dialog, modelled on TradingView's.
 *
 * Tabs are shown only when the drawing actually has something to configure:
 * a horizontal line has no coordinates to edit and a trend line has no
 * background, so each shape gets the tabs that apply to it.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { Drawing, DrawingStyle, ExtendMode, LineStyleName, TextAlign } from '@/lib/types';
import { drawingToolDef } from '@/lib/drawings';

const PALETTE = [
  '#2962ff', '#089981', '#f23645', '#ff9800', '#9c27b0',
  '#00bcd4', '#e91e63', '#787b86', '#ffffff', '#ffeb3b',
];

const LINE_STYLES: { id: LineStyleName; label: string; render: ReactNode }[] = [
  { id: 'solid', label: 'Solid', render: <span className="block h-[2px] w-8 bg-current" /> },
  {
    id: 'dashed',
    label: 'Dashed',
    render: <span className="block h-[2px] w-8 bg-current" style={{ maskImage: 'repeating-linear-gradient(90deg,#000 0 5px,transparent 5px 9px)', WebkitMaskImage: 'repeating-linear-gradient(90deg,#000 0 5px,transparent 5px 9px)' }} />,
  },
  {
    id: 'dotted',
    label: 'Dotted',
    render: <span className="block h-[2px] w-8 bg-current" style={{ maskImage: 'repeating-linear-gradient(90deg,#000 0 2px,transparent 2px 5px)', WebkitMaskImage: 'repeating-linear-gradient(90deg,#000 0 2px,transparent 2px 5px)' }} />,
  },
];

const EXTENDS: { id: ExtendMode; label: string }[] = [
  { id: 'none', label: "Don't extend" },
  { id: 'left', label: 'Extend left' },
  { id: 'right', label: 'Extend right' },
  { id: 'both', label: 'Extend both' },
];

type Tab = 'style' | 'text' | 'coordinates' | 'visibility';

interface Props {
  drawing: Drawing;
  onSave: (next: Drawing) => void;
  onDelete: () => void;
  onClose: () => void;
}

export default function DrawingSettings({ drawing, onSave, onDelete, onClose }: Props) {
  const st: DrawingStyle = drawing.style ?? {};
  const [draft, setDraft] = useState<Drawing>(drawing);
  const d = draft.style ?? {};

  useEffect(() => setDraft(drawing), [drawing]);

  const patch = (p: Partial<DrawingStyle>) =>
    setDraft((cur) => ({ ...cur, style: { ...(cur.style ?? {}), ...p } }));

  const supportsExtend = drawing.kind === 'trendline' || drawing.kind === 'rect' || drawing.kind === 'hline';
  const supportsBackground = drawing.kind === 'rect';
  const supportsMiddleLine = drawing.kind === 'rect';

  const tabs = useMemo<Tab[]>(() => {
    const t: Tab[] = ['style', 'text'];
    if (drawing.points.length > 1) t.push('coordinates');
    t.push('visibility');
    return t;
  }, [drawing.points.length]);

  const [tab, setTab] = useState<Tab>('style');

  const save = () => onSave(draft);

  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/45 p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${drawingToolDef(drawing.kind).label} settings`}
        className="w-full max-w-[420px] rounded-lg border border-tv-border bg-tv-panel shadow-2xl"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* Title */}
        <div className="flex items-center justify-between px-4 pb-2 pt-3">
          <h2 className="text-[15px] font-medium">{drawingToolDef(drawing.kind).label}</h2>
          <button
            type="button"
            aria-label="Close settings"
            className="rounded p-1 text-tv-muted hover:bg-tv-panel-2 hover:text-tv-text"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 border-b border-tv-border px-3">
          {tabs.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`relative px-3 py-2 text-[13px] capitalize transition-colors ${
                tab === t ? 'text-tv-text' : 'text-tv-muted hover:text-tv-text'
              }`}
            >
              {t}
              {tab === t && <span className="absolute inset-x-2 -bottom-px h-[2px] rounded bg-tv-accent" />}
            </button>
          ))}
        </div>

        <div className="max-h-[62vh] overflow-y-auto px-4 py-4">
          {tab === 'style' && (
            <div className="space-y-3">
              {supportsExtend && (
                <Row label="Extend">
                  <select
                    value={d.extend ?? (drawing.kind === 'hline' ? 'both' : 'none')}
                    onChange={(e) => patch({ extend: e.target.value as ExtendMode })}
                    className="w-full rounded border border-tv-border bg-tv-panel-2 px-2 py-1.5 text-[13px] text-tv-text outline-none focus:border-tv-accent"
                  >
                    {EXTENDS.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </Row>
              )}

              <Row label={drawing.kind === 'rect' ? 'Border' : 'Line'}>
                <div className="flex items-center gap-2">
                  <Swatch value={d.color ?? drawing.color} onChange={(c) => patch({ color: c })} />
                  <StylePicker value={d.lineStyle ?? 'solid'} onChange={(v) => patch({ lineStyle: v })} />
                </div>
              </Row>

              <Row label="Width">
                <div className="flex gap-1">
                  {[1, 2, 3, 4].map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => patch({ width: w })}
                      className={`h-8 w-9 rounded border text-[12px] ${
                        (d.width ?? 2) === w
                          ? 'border-tv-accent bg-tv-accent/20 text-tv-text'
                          : 'border-tv-border bg-tv-panel-2 text-tv-muted hover:text-tv-text'
                      }`}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </Row>

              {supportsMiddleLine && (
                <Row label="Middle line">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      checked={d.middleLine?.show ?? false}
                      onChange={(v) => patch({ middleLine: { ...(d.middleLine ?? {}), show: v } })}
                    />
                    <Swatch
                      value={d.middleLine?.color ?? '#9c27b0'}
                      onChange={(c) => patch({ middleLine: { ...(d.middleLine ?? {}), show: true, color: c } })}
                    />
                    <StylePicker
                      value={d.middleLine?.style ?? 'dashed'}
                      onChange={(v) => patch({ middleLine: { ...(d.middleLine ?? {}), show: true, style: v } })}
                    />
                  </div>
                </Row>
              )}

              {supportsBackground && (
                <Row label="Background">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      checked={d.background?.show ?? true}
                      onChange={(v) => patch({ background: { ...(d.background ?? {}), show: v } })}
                    />
                    <Swatch
                      value={d.background?.color ?? d.color ?? drawing.color}
                      onChange={(c) => patch({ background: { ...(d.background ?? {}), show: true, color: c } })}
                    />
                    <input
                      type="range"
                      min={5}
                      max={90}
                      value={Math.round((d.background?.opacity ?? 0.16) * 100)}
                      onChange={(e) =>
                        patch({ background: { ...(d.background ?? {}), show: true, opacity: Number(e.target.value) / 100 } })
                      }
                      className="w-20 accent-tv-accent"
                      aria-label="Background opacity"
                    />
                  </div>
                </Row>
              )}
            </div>
          )}

          {tab === 'text' && (
            <div className="space-y-3">
              <Row label="Show text">
                <Checkbox checked={d.text?.show ?? false} onChange={(v) => patch({ text: { ...(d.text ?? {}), show: v } })} />
              </Row>
              <div>
                <label className="mb-1 block text-[12px] text-tv-muted" htmlFor="drawing-text">
                  Text
                </label>
                <textarea
                  id="drawing-text"
                  rows={3}
                  value={d.text?.content ?? ''}
                  onChange={(e) => patch({ text: { ...(d.text ?? {}), show: true, content: e.target.value } })}
                  placeholder="Enter text…"
                  className="w-full resize-none rounded border border-tv-border bg-tv-panel-2 px-2 py-1.5 text-[13px] text-tv-text outline-none focus:border-tv-accent"
                />
              </div>
              <Row label="Size">
                <div className="flex gap-1">
                  {[11, 12, 14, 18].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => patch({ text: { ...(d.text ?? {}), size: s } })}
                      className={`h-8 w-9 rounded border text-[12px] ${
                        (d.text?.size ?? 12) === s
                          ? 'border-tv-accent bg-tv-accent/20 text-tv-text'
                          : 'border-tv-border bg-tv-panel-2 text-tv-muted hover:text-tv-text'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </Row>
              <Row label="Colour">
                <Swatch value={d.text?.color ?? '#ffffff'} onChange={(c) => patch({ text: { ...(d.text ?? {}), color: c } })} />
              </Row>
              <Row label="Align">
                <div className="flex gap-1">
                  {(['left', 'center', 'right'] as TextAlign[]).map((a) => (
                    <button
                      key={a}
                      type="button"
                      onClick={() => patch({ text: { ...(d.text ?? {}), align: a } })}
                      className={`h-8 flex-1 rounded border text-[12px] capitalize ${
                        (d.text?.align ?? 'left') === a
                          ? 'border-tv-accent bg-tv-accent/20 text-tv-text'
                          : 'border-tv-border bg-tv-panel-2 text-tv-muted hover:text-tv-text'
                      }`}
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </Row>
            </div>
          )}

          {tab === 'coordinates' && (
            <div className="space-y-3">
              {draft.points.map((pt, i) => (
                <div key={i} className="grid grid-cols-[64px_1fr] items-center gap-2">
                  <span className="text-[12px] text-tv-muted">Point {i + 1}</span>
                  <div className="flex gap-2">
                    <NumberField
                      label="Price"
                      value={pt.price}
                      step={0.01}
                      onChange={(v) =>
                        setDraft((cur) => ({
                          ...cur,
                          points: cur.points.map((q, k) => (k === i ? { ...q, price: v } : q)),
                        }))
                      }
                    />
                    <NumberField
                      label="Time"
                      value={pt.time}
                      step={60}
                      onChange={(v) =>
                        setDraft((cur) => ({
                          ...cur,
                          points: cur.points.map((q, k) => (k === i ? { ...q, time: v } : q)),
                        }))
                      }
                      format={(v) => new Date(v * 1000).toISOString().slice(0, 16).replace('T', ' ')}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'visibility' && (
            <div className="space-y-3">
              <Row label="Price label">
                <Checkbox
                  checked={d.priceLabel ?? false}
                  onChange={(v) => patch({ priceLabel: v })}
                />
              </Row>
              <p className="text-[12px] leading-5 text-tv-muted">
                Drawings are saved per symbol in this browser. Use the eye icon in the object tree to hide a
                drawing without deleting it.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-tv-border px-4 py-3">
          <button
            type="button"
            onClick={onDelete}
            className="rounded px-3 py-1.5 text-[13px] text-tv-down hover:bg-tv-panel-2"
          >
            Delete
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-tv-border px-3 py-1.5 text-[13px] hover:bg-tv-panel-2"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              className="rounded bg-tv-accent px-4 py-1.5 text-[13px] font-medium text-white hover:brightness-110"
            >
              Ok
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[92px_1fr] items-center gap-3">
      <span className="text-[12px] text-tv-muted">{label}</span>
      <div>{children}</div>
    </div>
  );
}

function Swatch({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Colour"
        onClick={() => setOpen((o) => !o)}
        className="h-8 w-8 rounded border border-tv-border"
        style={{ background: value }}
      />
      {open && (
        <div className="absolute left-0 top-9 z-10 grid w-[136px] grid-cols-5 gap-1 rounded border border-tv-border bg-tv-panel p-2 shadow-xl">
          {PALETTE.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={c}
              onClick={() => {
                onChange(c);
                setOpen(false);
              }}
              className="h-6 w-6 rounded border border-black/30"
              style={{ background: c }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function StylePicker({ value, onChange }: { value: LineStyleName; onChange: (v: LineStyleName) => void }) {
  return (
    <div className="flex items-center gap-1">
      {LINE_STYLES.map((s) => (
        <button
          key={s.id}
          type="button"
          title={s.label}
          aria-label={s.label}
          onClick={() => onChange(s.id)}
          className={`flex h-8 w-9 items-center justify-center rounded border ${
            value === s.id
              ? 'border-tv-accent bg-tv-accent/20 text-tv-text'
              : 'border-tv-border bg-tv-panel-2 text-tv-muted hover:text-tv-text'
          }`}
        >
          {s.render}
        </button>
      ))}
    </div>
  );
}

function Checkbox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`flex h-8 w-8 items-center justify-center rounded border ${
        checked ? 'border-tv-accent bg-tv-accent text-white' : 'border-tv-border bg-tv-panel-2'
      }`}
    >
      {checked ? '✓' : ''}
    </button>
  );
}

function NumberField({
  label,
  value,
  step,
  onChange,
  format,
}: {
  label: string;
  value: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  return (
    <label className="flex-1">
      <span className="mb-0.5 block text-[11px] text-tv-muted">{label}</span>
      <input
        type={editing ? 'text' : 'number'}
        step={step}
        value={editing ? text : format ? format(value) : value}
        onChange={(e) => {
          if (editing) setText(e.target.value);
          else {
            const n = Number(e.target.value);
            if (Number.isFinite(n)) onChange(n);
          }
        }}
        onFocus={() => {
          setEditing(true);
          setText(String(value));
        }}
        onBlur={() => setEditing(false)}
        className="w-full rounded border border-tv-border bg-tv-panel-2 px-2 py-1.5 text-[12px] text-tv-text outline-none focus:border-tv-accent"
      />
    </label>
  );
}
