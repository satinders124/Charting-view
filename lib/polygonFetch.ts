'use client';

/**
 * Small client-side queue for calls to the Polygon proxy.
 *
 * - Caps concurrency so a busy multi-chart layout never exhausts browser connections.
 * - Reserves capacity for foreground (chart, search) requests: background requests
 *   (watchlist quotes) may only occupy BACKGROUND_SLOTS at a time.
 * - Background requests are tagged `?_prio=low` so the server-side rate governor
 *   serves them after foreground work.
 */

const MAX_CONCURRENT = 4;
const BACKGROUND_SLOTS = 1;
const MIN_GAP_MS = 40;

interface Waiter {
  background: boolean;
  start: () => void;
}

let active = 0;
let activeBackground = 0;
let lastStart = 0;
const waiters: Waiter[] = [];

function pump() {
  for (let i = 0; i < waiters.length; ) {
    const w = waiters[i];
    if (active >= MAX_CONCURRENT || (w.background && activeBackground >= BACKGROUND_SLOTS)) {
      i += 1;
      continue;
    }
    waiters.splice(i, 1);
    active += 1;
    if (w.background) activeBackground += 1;
    const wait = Math.max(0, MIN_GAP_MS - (Date.now() - lastStart));
    lastStart = Date.now() + wait;
    setTimeout(w.start, wait);
  }
}

function acquire(background: boolean): Promise<void> {
  return new Promise((resolve) => {
    waiters.push({ background, start: resolve });
    pump();
  });
}

function release(background: boolean) {
  active -= 1;
  if (background) activeBackground -= 1;
  pump();
}

export interface PolygonFetchOptions {
  /** Background work (watchlist quotes): lower priority on both client and server. */
  background?: boolean;
  signal?: AbortSignal;
}

export async function polygonFetch(url: string, options: PolygonFetchOptions = {}): Promise<Response> {
  const background = options.background === true;
  await acquire(background);
  try {
    const target = background ? `${url}${url.includes('?') ? '&' : '?'}_prio=low` : url;
    return await fetch(target, { cache: 'no-store', signal: options.signal });
  } finally {
    release(background);
  }
}
