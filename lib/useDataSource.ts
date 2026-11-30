'use client';

import { useEffect, useState } from 'react';

/**
 * Where the numbers on screen come from.
 *
 * `demo` means the proxy could not find a POLYGON_API_KEY and is serving the built-in simulator
 * (`lib/demo/*`). The UI surfaces that in the header so nobody mistakes simulated candles for a
 * live market — important because the demo prices are fabricated, not delayed real quotes.
 */
export type DataSource = 'polygon' | 'demo' | 'unknown';

let request: Promise<DataSource> | null = null;

export function getDataSource(): Promise<DataSource> {
  if (!request) {
    request = fetch('/api/health', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { dataSource?: unknown; hasPolygonKey?: unknown } | null): DataSource => {
        if (d?.dataSource === 'demo' || d?.dataSource === 'polygon') return d.dataSource;
        return d?.hasPolygonKey ? 'polygon' : 'demo';
      })
      .catch(() => 'unknown' as DataSource);
  }
  return request;
}

export function useDataSource(): DataSource {
  const [source, setSource] = useState<DataSource>('unknown');
  useEffect(() => {
    let cancelled = false;
    getDataSource().then((next) => {
      if (!cancelled) setSource(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return source;
}
