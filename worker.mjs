// Cloudflare Worker entry point (wrangler.jsonc "main").
//
// Wraps the OpenNext-generated worker (`.open-next/worker.js`) and adds one thing Next.js route
// handlers can't do on Workers: a WebSocket upgrade. `/api/stream?cluster=crypto|forex|stocks|indices`
// opens a Polygon WebSocket *from the Worker*, authenticates it with the server-side POLYGON_API_KEY
// and relays frames both ways. The browser only ever sees Polygon events, never the key.
//
// Plain ESM (no TypeScript) on purpose: `.open-next/` doesn't exist until the build runs, and this
// file must not break `next build`'s type-check on a fresh clone.

import openNextWorker from './.open-next/worker.js';

export * from './.open-next/worker.js';

const CLUSTERS = new Set(['crypto', 'forex', 'stocks', 'indices']);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/stream' && (request.headers.get('upgrade') || '').toLowerCase() === 'websocket') {
      return relayPolygonStream(request, env, ctx, url);
    }
    return openNextWorker.fetch(request, env, ctx);
  },
};

/**
 * @param {Request} request
 * @param {{ POLYGON_API_KEY?: string }} env
 * @param {ExecutionContext} ctx
 * @param {URL} url
 */
function relayPolygonStream(request, env, ctx, url) {
  const cluster = url.searchParams.get('cluster') || '';
  if (!CLUSTERS.has(cluster)) return new Response('Unknown stream cluster', { status: 400 });
  if (!env.POLYGON_API_KEY) return new Response('POLYGON_API_KEY is not configured', { status: 500 });

  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  /** @type {WebSocket | null} */
  let upstream = null;
  let authenticated = false;
  let closed = false;

  const closeAll = (code, reason) => {
    if (closed) return;
    closed = true;
    try {
      server.close(code, reason);
    } catch {
      /* already closed */
    }
    try {
      upstream?.close();
    } catch {
      /* already closed */
    }
  };

  const closedPromise = new Promise((resolve) => {
    server.addEventListener('close', () => {
      closed = true;
      try {
        upstream?.close();
      } catch {
        /* ignore */
      }
      resolve();
    });
  });

  server.accept();
  server.addEventListener('message', (event) => {
    if (!authenticated) return;
    const data = typeof event.data === 'string' ? event.data : '';
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    // Only subscription control is relayed upstream; the client can never send auth or anything else.
    if (msg && (msg.action === 'subscribe' || msg.action === 'unsubscribe')) {
      try {
        upstream?.send(data);
      } catch {
        /* upstream gone; close handlers will clean up */
      }
    }
  });

  upstream = new WebSocket(`wss://socket.polygon.io/${cluster}`);
  upstream.addEventListener('open', () => {
    upstream?.send(JSON.stringify({ action: 'auth', params: env.POLYGON_API_KEY }));
  });
  upstream.addEventListener('message', (event) => {
    const data = typeof event.data === 'string' ? event.data : '';
    // Belt and braces: never forward a frame that contains the key.
    if (!data || data.includes(env.POLYGON_API_KEY)) return;
    // Polygon sends each message as a one-element JSON array (occasionally batched).
    let msgs;
    try {
      msgs = JSON.parse(data);
    } catch {
      return;
    }
    if (!Array.isArray(msgs)) msgs = [msgs];
    if (!authenticated) {
      for (const msg of msgs) {
        if (msg?.ev === 'status' && msg.status === 'auth_success') authenticated = true;
        else if (msg?.ev === 'status' && /auth_fail|error/i.test(String(msg.status))) {
          closeAll(1008, 'Polygon auth failed');
          return;
        }
      }
    }
    try {
      server.send(data);
    } catch {
      closeAll(1011, 'client gone');
    }
  });
  upstream.addEventListener('close', () => closeAll(1011, 'Polygon stream closed'));
  upstream.addEventListener('error', () => closeAll(1011, 'Polygon stream error'));
  request.signal.addEventListener('abort', () => closeAll(1001, 'client went away'));

  // Keep the relay alive as long as the sockets are open.
  ctx.waitUntil(closedPromise);

  return new Response(null, { status: 101, webSocket: client });
}
