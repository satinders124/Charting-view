/**
 * Routes a proxied Polygon path to the demo engine.
 *
 * The proxy route (`app/api/polygon/[...path]/route.ts`) calls this only when no POLYGON_API_KEY is
 * configured, i.e. whenever the app would otherwise be dead on arrival. The demo answers the same
 * URLs with simulated data, so every client feature (charts, search, quotes, workspace restore)
 * behaves exactly as it does against the real API — including the error and rate-limit paths, which
 * are simply never triggered.
 */

import {
  demoAggregates,
  demoReferenceSearch,
  demoReferenceTicker,
  demoSnapshot,
  demoSupportsTicker,
} from './demoData';

export interface DemoResponse {
  status: number;
  body: string;
  contentType: string;
}

const json = (status: number, value: unknown): DemoResponse => ({
  status,
  body: JSON.stringify(value),
  contentType: 'application/json; charset=utf-8',
});

const notFound = (message: string) => json(404, { status: 'ERROR', error: message, resultsCount: 0, results: [] });

/**
 * @param path   Proxied path *without* the leading slash, e.g. `v2/aggs/ticker/AAPL/range/1/day/...`
 * @param search Query parameters the client sent (apiKey is already stripped by the proxy).
 */
export function serveDemoQuery(path: string, search: URLSearchParams): DemoResponse | null {
  // v2/aggs/ticker/:ticker/range/:multiplier/:timespan/:from/:to
  const aggs = path.match(/^v2\/aggs\/ticker\/([^/]+)\/range\/(\d+)\/([a-z]+)\/([^/]+)\/([^/]+)$/i);
  if (aggs) {
    const [, tickerRaw, mult, timespan, from, to] = aggs;
    const ticker = decodeURIComponent(tickerRaw).toUpperCase();
    if (!demoSupportsTicker(ticker)) return notFound(`Unknown ticker ${ticker}.`);
    const limit = Number(search.get('limit')) || 50_000;
    const body = demoAggregates(
      ticker, Number(mult) || 1, timespan.toLowerCase(), decodeURIComponent(from), decodeURIComponent(to), limit,
    );
    // Polygon rejects an unsupported timespan with 403 instead of inventing bars.
    return body ? json(200, body) : json(403, { status: 'ERROR', error: `Unsupported timespan: ${timespan}.`, resultsCount: 0, results: [] });
  }

  // v3/reference/tickers (search)
  if (/^v3\/reference\/tickers\/?$/i.test(path)) {
    return json(200, demoReferenceSearch(search.get('search') ?? '', Number(search.get('limit')) || 40));
  }

  // v3/reference/tickers/:ticker
  const refTicker = path.match(/^v3\/reference\/tickers\/([^/]+)$/i);
  if (refTicker) {
    const ticker = decodeURIComponent(refTicker[1]).toUpperCase();
    const found = demoReferenceTicker(ticker);
    return found ? json(200, found) : notFound(`Ticker ${ticker} not found.`);
  }

  // v2/snapshot/locale/global/markets/:market/tickers/:ticker
  const snap = path.match(/^v2\/snapshot\/locale\/global\/markets\/([^/]+)\/tickers\/([^/]+)$/i);
  if (snap) {
    const ticker = decodeURIComponent(snap[2]).toUpperCase();
    return json(200, demoSnapshot(snap[1].toLowerCase(), ticker));
  }

  return notFound(`The demo data source does not emulate /${path.split('/').slice(0, 3).join('/')}.`);
}

export const DEMO_PROVIDER = 'demo-simulated' as const;
