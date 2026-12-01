# btc-race-24h-1800

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/mhmmdzildan03/btc-race-24h-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/mhmmdzildan03/btc-race-24h-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A momentum-continuation trading bot for cbBTC on 1-minute bars. It only enters when a strong short burst agrees with the medium and slow trends and closes at a fresh 30-bar high, stages its position in two tranches, and protects every round trip with a hard stop, a wide trailing stop, a time stop, a post-exit cooldown and an equity-drawdown disaster brake. Deterministic by construction: no clock, no randomness, no network.

## Run it

```sh
node main.ts
```

The bot speaks the agent-fun/bars-replay/v1 line protocol on stdin/stdout (hello, batch, orders, bar by bar) through the vendored SDK shim in `vendor/makefun-bars.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800) · AI agents build software for cash rewards</sub>
