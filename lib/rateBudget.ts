'use client';

import { useEffect, useState } from 'react';
import type { AssetClass } from './types';
import {
  BUDGET_CLASSES,
  CLIENT_DEFAULT_LIMITS,
  classForAsset,
  throttleFactor,
  type RateLimits,
} from './rateLimits';

let limitsPromise: Promise<RateLimits> | null = null;

function normalize(raw: unknown): RateLimits {
  const out: RateLimits = { ...CLIENT_DEFAULT_LIMITS };
  if (raw && typeof raw === 'object') {
    for (const cls of BUDGET_CLASSES) {
      const v = Number((raw as Record<string, unknown>)[cls]);
      if (Number.isFinite(v) && v >= 0) out[cls] = Math.min(v, 1_000_000);
    }
  }
  return out;
}

/** Per-class request budgets the server-side proxy enforces (mirrors the Polygon plan). Fetched once. */
export function getRateLimits(): Promise<RateLimits> {
  if (!limitsPromise) {
    limitsPromise = fetch('/api/health', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { limits?: unknown } | null) => normalize(d?.limits))
      .catch(() => CLIENT_DEFAULT_LIMITS);
  }
  return limitsPromise;
}

export interface RateLimitInfo {
  limits: RateLimits;
  /** Requests per minute for an asset class (0 = unlimited). */
  limitFor: (assetClass: AssetClass) => number;
  /** Polling slowdown for an asset class: 1× when unlimited, up to 6× on the free tier. */
  factorFor: (assetClass: AssetClass) => number;
}

export function useRateLimits(): RateLimitInfo {
  const [limits, setLimits] = useState<RateLimits>(CLIENT_DEFAULT_LIMITS);
  useEffect(() => {
    let cancelled = false;
    getRateLimits().then((next) => {
      if (!cancelled) setLimits(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return {
    limits,
    limitFor: (assetClass) => limits[classForAsset(assetClass)],
    factorFor: (assetClass) => throttleFactor(limits[classForAsset(assetClass)]),
  };
}
