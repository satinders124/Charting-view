'use client';

import { useEffect, useRef } from 'react';
import type { AssetClass } from './types';

/** One trade (or aggregate) from the Polygon stream, normalised to seconds + price/size. */
export interface LiveTick {
  /** Trade timestamp (Unix seconds). */
  time: number;
  open: number;
  high: number;
  low: number;
  price: number;
  /** Trade size. */
  volume: number;
}

export type StreamStatus = 'off' | 'connecting' | 'live';

/** Polygon WebSocket clusters (per asset class). Only unlimited plans are entitled to stream. */
export const WS_CLUSTER: Partial<Record<AssetClass, string>> = {
  crypto: 'crypto',
  forex: 'forex',
  stock: 'stocks',
  index: 'indices',
};

/**
 * Trade channel prefix per cluster. Per-second aggregates (`A.`) require a higher tier, but every
 * trade (`XT.` crypto, `C.` forex) is included — and trades are what actually move a candle.
 */
const TRADE_CHANNEL: Partial<Record<AssetClass, string>> = {
  crypto: 'XT',
  forex: 'C',
};

interface PolygonStreamEvent {
  ev?: string;
  status?: string;
  message?: string;
  /** Aggregate events (A) */
  pair?: string;
  /** Trade events (T / XT) */
  sym?: string;
  /** Trade price/size (T, XT) */
  p?: number;
  s?: number;
  q?: number;
  t?: number;
  /** Aggregate OHLC */
  o?: number;
  h?: number;
  l?: number;
  c?: number;
  v?: number;
}

const MAX_BACKOFF_MS = 5 * 60_000;

/**
 * Streams second-aggregates (`A.<symbol>`) for one symbol from Polygon via the Worker relay at
 * `/api/stream` (which authenticates upstream with the server-side key). Falls back silently to
 * polling wherever the relay is unavailable (e.g. `next start`), retrying with backoff.
 */
export function useLiveStream(
  symbol: string,
  assetClass: AssetClass,
  enabled: boolean,
  handlers: { onTick: (tick: LiveTick) => void; onStatus?: (status: StreamStatus) => void },
): void {
  const ref = useRef(handlers);
  ref.current = handlers;
  const cluster = WS_CLUSTER[assetClass];
  const channel = TRADE_CHANNEL[assetClass];

  useEffect(() => {
    if (!enabled || !cluster || !channel || typeof window === 'undefined' || !('WebSocket' in window)) {
      ref.current.onStatus?.('off');
      return;
    }
    let socket: WebSocket | null = null;
    let retry = 0;
    let stopped = false;
    let authenticated = false;
    let announced = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const subscribe = () => socket?.send(JSON.stringify({ action: 'subscribe', params: `${channel}.${symbol}` }));

    const connect = () => {
      if (stopped) return;
      authenticated = false;
      ref.current.onStatus?.('connecting');
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/api/stream?cluster=${cluster}`);
      socket = ws;
      ws.onopen = () => {
        retry = 0;
      };
      ws.onmessage = (e) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(String(e.data));
        } catch {
          return;
        }
        // Polygon sends each message wrapped in a one-element array (sometimes batched).
        const msgs: PolygonStreamEvent[] = (Array.isArray(parsed) ? parsed : [parsed]).filter(
          (m): m is PolygonStreamEvent => !!m && typeof m === 'object',
        );
        for (const msg of msgs) {
          if (msg.ev === 'status') {
            if (msg.status === 'auth_success') {
              authenticated = true;
              subscribe();
              // NB: 'live' is reported only once market data actually arrives — some plans accept the
              // subscription but never deliver events, and the chart must not claim "streaming" then.
            } else if (msg.status === 'error') {
              // "not authorized" for this channel: the plan lacks it. Stop retrying — polling covers it.
              const m = String(msg.message ?? '').toLowerCase();
              if (m.includes('not authorized') || m.includes('auth')) {
                stopped = true;
                ref.current.onStatus?.('off');
                try {
                  socket?.close();
                } catch {
                  /* ignore */
                }
              }
            }
            continue;
          }
          if (!authenticated || msg.ev !== 'T' || msg.sym !== symbol) continue;
          if (typeof msg.p !== 'number' || typeof msg.s !== 'number' || typeof msg.t !== 'number') continue;
          if (!announced) {
            announced = true;
            ref.current.onStatus?.('live');
          }
          // Trades are ms; aggregates use `s` for start and `t` for end — keep the trade's own time.
          const time = Math.floor(msg.t / 1000);
          ref.current.onTick({
            time,
            open: msg.p,
            high: msg.p,
            low: msg.p,
            price: msg.p,
            volume: msg.s,
          });
        }
      };
      ws.onclose = () => {
        authenticated = false;
        if (stopped) return;
        ref.current.onStatus?.('connecting');
        retry = Math.min(retry + 1, 8);
        timer = setTimeout(connect, Math.min(MAX_BACKOFF_MS, 1000 * 2 ** retry));
      };
      ws.onerror = () => ws.close();
    };

    connect();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      socket?.close();
      ref.current.onStatus?.('off');
    };
  }, [symbol, cluster, channel, enabled]);
}
