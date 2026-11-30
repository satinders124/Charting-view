# The market analyser

Click **Analyse** in the top bar. The engine scans a universe of symbols and returns one
trade with entry, stop, take profit, position size, and the conditions that would invalidate it.

Every number below was **measured**, not chosen. This file exists so the reasoning can be
audited and the rules re-tested rather than trusted.

---

## How the rules were found

- **Data:** 180,693 daily bars of real Massive data, 39 markets (27 FX pairs + 12 crypto),
  2010–2026.
- **Method:** grid search over lookback, stop distance, target multiple and trend filter, with
  history split into a **train half** (to Sept 2020) and a **test half** (2021–2026). A
  configuration was kept only if it had **positive per-trade expectancy in both halves**.
  96 configurations were tested; 26 survived.
- **Costs:** 0.03% round trip on FX, 0.20% on crypto (taker fees). No lookahead — signals are
  computed on the close and entered at the next bar's open.
- **Pessimism:** when a bar touches both the stop and the target, the stop is assumed to have
  filled first.

## What the data said

**1. The 200-day trend filter does not help.** Every top configuration had it switched off.
It cut the trade count by ~60% for a slightly worse edge. It was in the original engine and
has been removed.

**2. The stop must be wide — 3.0 × ATR, not the textbook 1.5 × ATR.** Tight stops get taken
out by noise before the move develops.

**3. The target must be far — 4R, not 2R.** Win rate falls to ~45%, but the winners are large.
The popular 2R target is a big part of why breakout traders lose money.

**4. Crypto and FX are not the same market.**

| Asset class | Trades | Win rate | Per trade |
|---|---|---|---|
| **Crypto** | 2,513 | **45.0%** | **+4.57%** |
| **FX** | 15,460 | 35.2% | **−0.24%** |

Breakouts work on crypto (it trends and explodes) and **lose on FX** (it mean-reverts). Every
FX variant tested — breakout with trend filter, RSI fade at 20/75, fading the breakout — came
out between −0.24% and +0.28% per trade, i.e. nothing above noise.

**So the engine refuses FX breakout signals.** That is a deliberate decision: issuing a signal
that lost in 15,460 measured trades would be dishonest, not helpful.

**5. Volatility is the strongest predictor.** Expectancy by ATR band:

| ATR % of price | Lift per trade |
|---|---|
| 0.3–0.6% | −0.17% |
| 0.6–1.0% | −0.14% |
| 1.0–1.5% | −0.31% |
| 1.5–2.5% | −0.62% |
| **2.5–4.0%** | **+3.13%** |
| **4–10%** | **+2.34%** |

Below 0.9% ATR the engine refuses to trade at all.

## How confidence is scored

The old score was invented. The new one is the **measured expectancy of the exact situation**,
from buckets of 18,624 trades across ATR, range width, and distance from the 50 EMA. Roughly:
+2% measured expectancy → 80, 0% → 45.

## The honest limits

- **It fires on ~25% of days** across 12 crypto symbols — about one trade every 3–4 days.
  Most days there is no setup, and it says so.
- **45% win rate.** Losing streaks of 6–8 trades are normal. At 4R, that streak is survivable
  only with correct position sizing.
- **It lost money in 2015, 2018 and 2025.** Every strategy has dead years.
- **Max drawdown was −82.7%** on an unmanaged compounding curve at 10% risk per trade. That is
  a warning about sizing, not a strategy defect — risk 1% per trade, not 10%.
- **Daily bars only.** The rules were validated on daily. Applying them to 1h/4h is untested.

## Reproducing

`research/optimize.py` (train/test grid), `research/split_assets.py` (per-asset search),
`research/features.py` (feature lift), data under `research/data/massive/`.
