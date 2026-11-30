export function formatPrice(p: number | null | undefined, precision = 2): string {
  if (p == null || !Number.isFinite(p)) return '—';
  return p.toLocaleString('en-US', {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}

export function formatChange(c: number | null | undefined, precision = 2): string {
  if (c == null || !Number.isFinite(c)) return '—';
  const sign = c > 0 ? '+' : c < 0 ? '−' : '';
  return `${sign}${Math.abs(c).toLocaleString('en-US', {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  })}`;
}

export function formatPct(p: number | null | undefined): string {
  if (p == null || !Number.isFinite(p)) return '—';
  const abs = Math.abs(p).toFixed(2);
  const sign = abs === '0.00' ? '' : p > 0 ? '+' : '−';
  return `${sign}${abs}%`;
}

export function formatVolume(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs >= 1e12) return `${(v / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(v / 1e3).toFixed(2)}K`;
  return v.toFixed(abs < 10 ? 2 : 0);
}

export function formatTime(t: number | null | undefined): string {
  if (t == null) return '';
  return new Date(t * 1000).toLocaleString('en-AU', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}
