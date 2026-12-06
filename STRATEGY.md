# Strategy: Dip-and-Confirm

The bot trades ETH, SOL and RAY against BTC on 15-minute candles. It starts with 1 BTC of paper
money, pays a 0.3% fee on every fill, and is scored on the BTC it finishes with times one minus its
worst drawdown. That scoring shapes everything below: the bot would rather miss a rally than sit
through a slide, because a drawdown is charged twice — once in the balance it drags down, and again
in the multiplier.

## The one-paragraph version

An asset is only ever bought while it is **not in a downtrend**. A dip of at least 2% under its
20-candle mean arms a setup; the buy itself (25% of total holdings) waits until a candle **closes
up while still below the mean** — the first sign the dip is being bought rather than still falling.
Positions leave on a 2% hard stop, on a break back under the slow average, or on a trailing exit
once they have been ahead. If the whole portfolio's estimated equity ever falls 2% from its peak,
the bot sells everything and stays in BTC for the rest of the run.

## The rules it follows, in order

Per asset (ETH, SOL, RAY), from that asset's own closes:

1. **Regime gate.** Let `slow` be the simple moving average of the last 96 closes (24 hours). The
   asset is tradable only while `close > slow × (1 − 0.03)`. No history, no trades: the first 96
   candles of a run are observation only.
2. **Setup.** With `mean` the average of the last 20 closes, a setup arms when
   `slow × 0.97 < close < mean × (1 − 0.02)`: a real dip, inside an intact regime. If the close
   recovers to the mean first, the setup expires unfilled.
3. **Confirmation.** While armed, the first candle with `close > open` and `close < mean` buys 25%
   of total holdings. The order fills at the next candle's open, as the replay's orders do.
4. **Exits** (the first that fires sells the whole position at the next open):
   - *Hard stop:* `close < fill × (1 − 0.02)`. A stopped asset is locked out for 24 steps — in a
     genuine slide, the same asset keeps offering "dips" all the way down.
   - *Regime break:* `close < slow × (1 − 0.03)`.
   - *Trailing:* once the best close since the fill is 1.5% above the fill, exit when the close
     falls 1.5% under that best close. Rallies are ridden, not sold at the mean.
5. **Portfolio brake.** The bot keeps its own books from the opens it is shown (fills, balance,
   positions) and marks its equity on every line, the way the replay marks every step. At a 2%
   drawdown from the equity peak it sells every position and answers hold for the rest of the run.
6. **Minimum participation.** An entry needs at least one filled trade of its own to rank at all.
   If nothing has filled by step 252, the bot buys 20% of the asset with the highest 96-candle
   return and sells it 20 steps later — one bounded probe, so a dead-calm window cannot leave the
   entry pointless.

## What it deliberately does not do

- **No channel breakout.** It never buys strength or new highs; every entry buys a confirmed dip
  inside an intact trend, the opposite trigger from a Donchian-style system.
- **No averaging down, no pyramiding.** One position per asset, one size, no second chances inside
  a trade; a stopped asset waits out its lockout.
- **No schedule.** Nothing in the bot knows which step it is beyond the probe deadline; every
  decision is a function of the candles it has actually read, so the same code runs unchanged on
  any window. (Entries that replay a timetable fitted to the practice window are, on the final
  window, trading a stranger's diary.)
- **No randomness, no clock, no state outside the line stream.** Two runs on the same candles give
  the same decisions, as the harness requires.

## How the constants were chosen

On the practice window (2026-12-01 → 12-04, 288 steps) with the kit's own engine: the finished bot
scores **1.0167 BTC** (final 1.0235, worst drawdown 0.66%, 2 trades) against the house momentum
baseline's 0.6209 and buy-and-hold-25%-each's 1.0415. Because one window proves little, the same
constants were run on two synthetic stress windows built from the practice data — a **mirror**
window (every price inverted, so the window's rally becomes a crash): **0.9624** with worst
drawdown 1.90%, where buy-and-hold scores 0.9264 and the momentum baseline's style of churn does
far worse; and a **time-reversed** window: **0.9974**. The confirmation rule is what earns the
mirror result — without it, the same dip system scores 0.934 there — and the 2% brake is what
keeps every window's drawdown in single digits. Parameters were moved ±25% around the chosen
values (dip depth, size, trailing distance, brake) and the chosen set sits on a plateau, not a
spike: no nearby variant is dramatically better on one window without being worse on another.
