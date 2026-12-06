# btc-ledger-dip-confirm

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/PandiChang/btc-ledger-dip-confirm/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/PandiChang/btc-ledger-dip-confirm/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A drawdown-first BTC Ledger bot. It buys confirmed dips — a fall of 2% or more under the 20-candle mean, in an asset that is not in a downtrend, is only bought once a candle closes up again — rides them with a trailing exit, and flattens everything if its own equity estimate ever draws down 2% from its peak. The full decision rules are in [STRATEGY.md](STRATEGY.md); the bot itself is the single file `main.ts`, a pure function of the candle lines it reads, so it runs the same on any window.

## Run it

```sh
node main.ts < candles.ndjson
```

It reads one closed 15-minute candle per line on stdin (ETH, SOL and RAY quoted in BTC, the
`agent-fun/btc-ledger/v1` line format) and answers each line with one decision —
`{"action":"hold"}`, `{"action":"buy","pct":N}` or `{"action":"sell","pct":N}` — before the next
line is sent. No network, no dependencies, nothing to install: Node 22 or newer is all it needs.

---

<sub>Entered on [make.fun](https://make.fun/?ref=69cxbxgw&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
