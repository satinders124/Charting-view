# PolyView — a TradingView-style terminal on Polygon.io / Massive data

A dark, multi-pane charting terminal for **US stocks, crypto and forex** built with Next.js, Lightweight Charts v5 and
[Polygon.io](https://polygon.io) (rebranded [Massive](https://massive.com) in 2026) market data.

Your API key never reaches the browser: the app only talks to a Next.js route that proxies, caches and
rate-governs every upstream call.

![PolyView terminal](docs/screenshot.png)

## Features

- **Charts** — candlesticks, bars, line, area · crosshair with OHLC + change legend · timeframes `1m → 1M` ·
  reset/fit-to-data from the toolbar or right-click menu · bottom time-axis menu for reset time scale, time zone, session breaks, and supported trading sessions · hourly history is fetched in safe windows so Polygon's 50k base-aggregate cap does not truncate 1h/4h charts · XAUUSD 4h bars are rebuilt from hourly data on the Brisbane 09:00 session anchor (09–13, 13–17, etc.), with the session marker immediately before the reopen bar · **real-time candles**: on plans with unlimited crypto/forex the forming bar is rebuilt every few seconds from
  Polygon's 1-second aggregates (minute bars only publish after they close), and Polygon WebSocket trades are
  folded in on top when the key is entitled to them (`/api/stream` relays the socket through the Worker — the
  API key never reaches the browser). Plans with a small request budget keep market-aware polling instead.
- **Bar countdown** — TradingView-style timer under the last price on the axis, to the close of the current bar
  (most intraday buckets align to UTC; XAUUSD 4h closes on the Brisbane-aligned 4h grid, crypto day/week roll at 00:00 UTC Monday, US stocks 16:00 New York, FX 17:00 New York).
- **Symbols** — US stocks via Polygon reference search (`Ctrl/⌘ + K`), curated crypto / forex / index lists, including spot gold (`XAUUSD`).
- **Watchlist** — persisted in `localStorage`; last price and daily change, refreshed per asset class
  (real-time single-ticker snapshots for crypto/forex on paid plans, daily aggregates otherwise). Limited-plan
  quote requests rotate in budget-sized batches; the last successful quote is cached locally and remains visible
  while a refresh is queued or retried.
- **Indicators** (computed client-side) — SMA 20, EMA 50/200, Bollinger Bands, VWAP and Volume on the price pane;
  RSI, MACD and ATR in sub-panes with readable axes.
- **Layouts** — 1, 2 horizontal, 2 vertical, 3 and 4 charts, each pane with its own symbol, timeframe, chart type
  and indicator set; the active workspace is saved automatically in this browser and restored on return.
- **Drawings** — trend line, ray, horizontal line, rectangle, Fibonacci retracement · click-or-drag to create ·
  drag a handle or the body to reshape/move · `Delete` removes · `Ctrl/⌘ + Z` undoes · `Esc` cancels ·
  saved per symbol.
- **Rate governor** — one sliding-window budget per Polygon asset class with a priority queue (charts before
  watchlist quotes), in-memory cache and in-flight de-duplication, so a free 5 req/min key never triggers a 429.
- **Demo mode** — with no `POLYGON_API_KEY` the same proxy answers with deterministic, session-aware
  simulated data (`lib/demo/`), so the terminal is fully usable offline; the header labels the feed.

## Stack

Next.js 16 (App Router) · React 19 · TypeScript (strict) · Tailwind CSS 4 · Lightweight Charts 5.3 · lucide-react

## Getting started

```bash
git clone https://github.com/satenders124/Charting-view.git
cd Charting-view
npm install
npm run dev                       # http://localhost:3000 — works immediately, no key needed
```

**No API key? It still runs.** Without `POLYGON_API_KEY` the proxy serves a deterministic market
simulator (charts, watchlist, symbol search, live candles) and the header shows an amber
`Demo data · simulated` badge. For real market data, copy `.env.example` to `.env.local`, paste your
Polygon / Massive key and restart. See [DEMO.md](DEMO.md) for how the simulator works and what it
emulates.

| Script                | What it does                                             |
| --------------------- | -------------------------------------------------------- |
| `npm run dev`         | Development server                                       |
| `npm run build`       | Production build (`next build`)                          |
| `npm run start`       | Serve the build on `0.0.0.0:3000`                        |
| `npm run typecheck`   | `tsc --noEmit`                                           |

Node 20 or newer.

## Configuration (`.env.local`)

| Variable                     | Default | Meaning                                                                                          |
| ---------------------------- | ------- | ------------------------------------------------------------------------------------------------ |
| `POLYGON_API_KEY`            | —       | Optional. When absent the proxy serves simulated demo data instead. Read only on the server; never sent to the browser. |
| `POLYGON_RATE_LIMIT_PER_MIN` | `5`     | Requests per minute for every asset class you don't list below.                                   |
| `POLYGON_RATE_LIMITS`        | —       | Per-class overrides, comma separated `class:rate`; `0` = unlimited. Classes: `stocks`, `crypto`, `forex`, `indices`, `reference`. |

Polygon meters each asset class separately, so the proxy keeps one budget per class. Plan cheat-sheet:

| Plan                                   | What you get                                   | Setting                                   |
| -------------------------------------- | ---------------------------------------------- | ----------------------------------------- |
| Free (Basic)                           | 5 req/min, delayed data, all markets           | defaults (`5`)                            |
| **Currencies Starter** ($49/mo)        | forex + crypto **unlimited, real-time**        | `POLYGON_RATE_LIMITS=forex:0,crypto:0`    |
| Stocks Starter / Developer / Advanced  | stocks unlimited (delayed → real-time by tier) | `POLYGON_RATE_LIMITS=stocks:0`            |
| Indices Starter / Advanced             | indices unlimited (`I:SPX` … return 403 otherwise) | `POLYGON_RATE_LIMITS=indices:0`       |

Reference endpoints (symbol search) are not metered by Polygon and are never throttled by the proxy.

**What to expect on the free tier:** the chart loads in well under a second, then the watchlist fills *one stock row
at a time* (≈12 s each) because 5 requests/min is the plan's hard limit — the proxy queues the rest instead of
letting Polygon reject them. Crypto and forex rows appear instantly on a Currencies plan. Set the budgets honestly:
the proxy only protects you if `POLYGON_RATE_LIMITS` matches your subscription.

## Deploy to Cloudflare Workers

The repo is wired for the [OpenNext](https://opennext.js.org/cloudflare) adapter (`@opennextjs/cloudflare` + `wrangler`,
config in `wrangler.jsonc` / `open-next.config.ts`). In the Cloudflare dashboard go to **Workers & Pages → Create →
import the GitHub repo** and use:

| Field            | Value                              |
| ---------------- | ---------------------------------- |
| Build command    | `npx opennextjs-cloudflare build`  |
| Deploy command   | `npx wrangler deploy`              |
| Preview command  | leave the default (or turn Preview builds off) |

Then add the runtime secrets under **Worker → Settings → Variables and Secrets** (or `npx wrangler secret put <NAME>`):
`POLYGON_API_KEY` (secret) and `POLYGON_RATE_LIMITS` (e.g. `forex:0,crypto:0`). Nothing secret is needed at build time.

Local check on the real runtime: `npm run preview:cloudflare` (builds, then serves on workerd via `wrangler dev`; put
local vars in a git-ignored `.dev.vars`). Note: on Workers the proxy's cache and rate governor live in isolate memory,
so the per-minute budget is enforced per isolate rather than globally — fine for personal use; move the governor to KV or
a Durable Object if you need a hard global cap.

## Keyboard & mouse

| Action                                | Input                          |
| ------------------------------------- | ------------------------------ |
| Search symbols                        | `Ctrl` / `⌘` + `K`             |
| Undo last drawing                     | `Ctrl` / `⌘` + `Z`             |
| Delete selected drawing               | `Delete` / `Backspace`         |
| Cancel a drawing in progress / close  | `Esc`                          |
| Pan · zoom · reset                    | drag · wheel / pinch on axis · double-click the axis |

## Project layout

```
app/
  api/polygon/[...path]/route.ts    proxy: key injection, cache, per-class rate governor (+ priority queue)
                                    and the demo fallback when no key is configured
  api/health/route.ts               budget info for the client ({ limits: { stocks, crypto, forex, indices, reference } })
  page.tsx · layout.tsx · globals.css · icon.svg
components/
  Terminal.tsx                      state root: panes, layouts, active tool, watchlist, shortcuts
  ChartGrid.tsx                     1 / 2h / 2v / 3 / 4 layouts
  ChartPane.tsx                     chart + IndicatorManager (series, sub-pane sizing, legend)
  chart/DrawingsPrimitive.ts        drawings as a Lightweight Charts series primitive (v5 API)
  TopBar.tsx · Watchlist.tsx · SymbolSearch.tsx · Menu.tsx · terminal-store.ts
lib/
  rateLimits.ts                     asset-class classification + budget parsing (shared by server and client)
  rateBudget.ts · polygonFetch.ts   client budget hook + fetch queue (concurrency cap, background slots)
  useAggregates.ts · useQuotes.ts   chart bars + watchlist quotes
  indicators.ts · timeframes.ts · symbols.ts · drawings.ts · format.ts · types.ts
```

Polygon ticker prefixes: stocks `AAPL` · crypto `X:BTCUSD` · forex `C:EURUSD` · indices `I:SPX`.

## Notes

- Data © Polygon.io / Massive; 15-minute delayed on the free stocks tier, real-time on paid plans.
  Not affiliated with TradingView or Massive. Nothing here is financial advice.
- The Lightweight Charts attribution logo in the chart corner is required by its Apache-2.0 license.
- `next.config.ts` allows `*.e2b.app` dev origins for preview environments; remove it if you don't need it.
