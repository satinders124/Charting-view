export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Live WebSocket relay. On Cloudflare Workers the request is answered by the custom Worker entry
 * (worker.mjs) before it ever reaches Next.js; this handler only exists so that non-Workers
 * deployments (`next start`, `next dev`) answer with a clear 501 and the client falls back to polling.
 */
export function GET() {
  return Response.json(
    { status: 'ERROR', error: 'Live streaming is only available on the Cloudflare Workers deployment; the chart falls back to polling.' },
    { status: 501 },
  );
}
