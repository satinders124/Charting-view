# Data layer audit — rate governor, polling, streaming

Scope: `lib/rateLimits.ts`, `lib/rateBudget.ts`, `lib/polygonFetch.ts`,
`lib/useQuotes.ts`, `lib/useAggregates.ts`, `lib/useLiveStream.ts`,
`lib/timeframes.ts` (`refreshIntervalMs`), `app/api/polygon/[...path]/route.ts`.
Written after the demo-mode merge (`4403798`).

## What is already good

Worth stating plainly, because most TradingView clones get this wrong:

- **Per-class governors.** Polygon meters stocks / crypto / forex / indices
  separately, and the proxy keeps a separate sliding window and queue per class.
  A free stocks key with unlimited forex does not starve the FX panes.
- **Queueing instead of 429.** Requests over budget wait for the next legal slot
  (bounded by `MAX_QUEUE_WAIT_MS`) instead of failing, so a chart does not blink
  into an error card because the watchlist was refreshing.
- **Priority, on both ends.** `?_prio=low` is honoured by the server queue and the
  client only gives background work one slot. Cache hits bypass the governor
  entirely, which is what makes a 4-pane layout viable on 5 req/min.
- **`_ttl` per endpoint.** Watchlist quotes ask for `_ttl=45`, live bars `_ttl=5`,
  so bursts dedupe at the proxy rather than hitting Polygon.
- **Market-aware cadence.** `refreshIntervalMs` drops to a 5-minute idle poll when
  the US market or FX session is closed, and `chartRefreshMs` scales the base by
  `throttleFactor` (up to 6x on 5 req/min) unless a stream is connected.
- **Stream fallback.** `useLiveStream` backs off exponentially (1s → 256s cap),
  and stops retrying on "not authorized" instead of hammering a paid-only channel.
- **Quote persistence.** `localStorage` cache with a 30-day ceiling means a reload
  paints prices immediately and a failed refresh never blanks a row.

## Bug found and fixed

`lib/useQuotes.ts` derived the client channel from the upstream meter:

```ts
const background = !isUnlimited(limit);   // unlimited class => foreground
```

`polygonFetch` reserves `MAX_CONCURRENT - BACKGROUND_SLOTS` (3 of 4) for charts,
search and workspace restores, and lets background work hold only
`BACKGROUND_SLOTS` (1). On a paid plan — where crypto/forex are typically
unlimited while stocks are not — every EURUSD/BTCUSD watchlist quote was queued
as *foreground*, so quote polling could occupy three slots and compete 1:1 with
chart loads. The line is now unconditional background. Free-tier behaviour is
identical to before.

## Open observations (not bugs, judgement calls)

1. **Crypto quote cadence on the free tier.** `intervalFor` gives a crypto group
   `max(60s, count * 24s)` when the class is not unlimited, so a 2-3 symbol crypto
   watchlist updates every 60-72s even though the free tier allows 5 req/min for
   crypto. This is deliberate and safe (leaves the budget to charts), but it is
   the reason watchlist rows look slower than the chart. Worth revisiting only if
   users complain about row staleness rather than chart responsiveness.
2. **Background starvation under continuous chart activity.** With
   `BACKGROUND_SLOTS = 1` and 4 busy panes, quote refreshes can be deferred
   repeatedly. The 30-day quote cache hides this well; a "stale" dot on a row
   whose `updatedAt` is over N minutes old would make it honest.
3. **No jitter.** Every pane created at the same moment polls on the same
   schedule, so multi-pane layouts burst together. A +/-10% jitter on
   `chartRefreshMs` would smooth upstream load at no perceived cost.
4. **Hidden tabs.** Polling pauses on `visibilityState === 'hidden'`, which is
   correct, but there is no immediate refresh on focus — the first paint after
   tab switch waits for the next scheduled cycle (up to 5 min on an idle class).
   A `visibilitychange` handler that triggers one `load('refresh')` would fix it.
5. **`FALLBACK_RATE_LIMIT = 5` for every class until `/api/health` answers.** On
   a paid key the first second of polling is needlessly timid. Harmless, but the
   health response could be inlined into the RSC payload to remove the round trip.

## Suggested order of work

1. Fix #4 (visibility refresh) — small, user-visible, no rate cost.
2. Fix #3 (jitter) — three lines, protects the upstream budget.
3. Decide on #1 (crypto cadence) with a real key in hand.
4. #2 (stale dot) pairs naturally with the watchlist UI work.
5. #5 only if the cold start is measurably slow.
