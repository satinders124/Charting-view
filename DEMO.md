# Demo mode — running PolyView with no API key

The terminal used to be dead on arrival without a Polygon/Massive key: the proxy returned
`POLYGON_API_KEY is not configured` and every chart showed an error. Now the proxy falls back to a
built-in **market simulator**, so a fresh clone renders a complete, interactive terminal offline.

```bash
npm install
npm run dev        # or: npm run build && npm start
# → http://localhost:3000 with simulated candles, no .env.local needed
```

![PolyView running in demo mode](docs/demo-mode.png)

The header shows an amber **Demo data · simulated** badge whenever the simulator is serving, and
**Data by Polygon.io** disappears in favour of **Simulated feed**. The badge is deliberately loud:
these prices are fabricated, not delayed quotes.

## How it works

```
components/*  →  /api/polygon/[...path]  ──┬─ POLYGON_API_KEY set → https://api.polygon.io (unchanged)
                                           └─ no key             → lib/demo/provider.ts → lib/demo/demoData.ts
```

* `lib/demo/provider.ts` parses the same URL shape the client already calls and answers it from the
  simulator, so **no client code is demo-aware** — charts, watchlist, symbol search, quote polling,
  workspace restore and error handling all take the normal path.
* With a key present, the demo code is never reached. Nothing in the live path changed.
* `/api/health` gains `dataSource: 'polygon' | 'demo'` and reports every asset class as unlimited in
  demo mode, so the UI stops pacing itself to a free-tier budget. `lib/useDataSource.ts` consumes it.

## What is emulated

| Polygon endpoint | Demo behaviour |
| --- | --- |
| `GET /v2/aggs/ticker/:ticker/range/:m/:span/:from/:to` | OHLCV bars for `second` … `month`, any multiplier |
| `GET /v3/reference/tickers` | symbol search over a 35-name universe (stocks/ETFs) |
| `GET /v3/reference/tickers/:ticker` | instrument profile, used to fill in company names |
| `GET /v2/snapshot/locale/global/markets/:market/tickers/:ticker` | last price + daily change |

Requests are **not** rate limited in demo mode — there is no upstream quota to protect.

## The price model

* **Deterministic.** Every value derives from an FNV-1a hash of the ticker, so reloads, timeframes
  and extra panes always show the same market. No `Math.random()` anywhere.
* **Anchored.** Prices start and finish at a realistic anchor (`AAPL ≈ 349`, `BTC ≈ 95k`,
  `EURUSD ≈ 1.09`, `XAUUSD ≈ 2.6k`) via a Brownian *bridge*, so a 22-year chart does not drift to
  absurd values.
* **Self-consistent across timeframes.** Intraday bars are generated inside each session from that
  session's daily bar: bar sigma = daily sigma ⁄ √(bars per session), deviations are stretched to
  reach the day's high/low and clamped, and open/close are pinned. A 5m chart therefore aggregates
  into the same daily candle, which is what makes drawings and indicators behave.
* **Session-aware.** US equities Mon–Fri 13:30–20:00 UTC (with quiet overnight increments, so gaps
  appear like real sessions), spot FX 22:00 UTC Sunday → 21:00 UTC Friday, crypto 24/7.
* **Live.** Sub-minute prices are a smooth function of wall-clock time, so the forming candle moves
  and overlapping live-poll windows agree with each other.

## Tests that were run against it

| Check | Result |
| --- | --- |
| `npm run build` / `tsc --noEmit` | clean |
| Daily ↔ hourly ↔ 5m consistency (AAPL) | mean \|Δclose\| 4.31 / 1.85 / 0.82 |
| OHLC sanity (`l ≤ min(o,c) ≤ max(o,c) ≤ h`) | 0 violations across all tested series |
| FX quote precision | 5 dp (EURUSD 1.09640) |
| 4h bar spacing (BTCUSD, 2808 bars) | every delta exactly 14 400 s |
| Response time, 12 000 bars / 0.9 MB | ~60 ms |
| Multi-pane, 1h → RSI, 4-chart layout, trendline/rectangle/Fib, crypto search | verified in a headless browser, no console errors |

## Swapping in real data

Put your key in `.env.local` and restart:

```bash
POLYGON_API_KEY=your_key_here
POLYGON_RATE_LIMITS=forex:0,crypto:0    # optional per-class budgets, see .env.example
```

The simulator is not a stub to be filled in later — it is a separate, complete data path, so you can
keep it for offline demos, screenshots, CI and onboarding.

## Extending the simulator

* Real anchors for a new ticker → add an entry to `ANCHORS` in `lib/demo/demoData.ts`.
* More searchable stocks → add to `UNIVERSE`.
* New endpoint → add a branch to `serveDemoQuery()`; it is a chain of regex matches in the same order
  as the comments in that file.
