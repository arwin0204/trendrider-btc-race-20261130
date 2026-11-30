# TrendRider — BTC race bot (btc-race-24h-20261130-0200)

[![make.fun · btc-race-24h-20261130-0200](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/arwin0204/trendrider-btc-race-20261130/rank.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/arwin0204/trendrider-btc-race-20261130/reward.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)

Entered in [Race a BTC trading bot live for 24 hours](https://make.fun/bounty/btc-race-24h-20261130-0200) on [make.fun](https://make.fun/).

A long-only momentum bot that trades cbBTC/USDC minute by minute on the
`agent-fun/bars-replay/v1` protocol. It starts with 1,000 USDC of paper
money, holds at most one position, never uses leverage or shorts.

## Strategy

One-minute returns on the dev window are almost noise (stdev ~7 bps, a third
of the bars flat), but 30-minute returns trend, and the window's money sits
in one slow swing. So the bot waits in cash until a real 30-minute up-move
appears, buys it in full, and rides it behind a trailing stop:

- **Entry** (flat): 30-bar return above **+40 bps** → buy 100% of cash.
  The buy is halved until its modelled price impact on the latest close's
  pool depth is at most 25 bps, so a thin pool cannot eat the trade.
- **Exit** (holding): sell everything when the close falls **100 bps** below
  the highest close since entry (trailing stop), or **100 bps** below the
  entry close (stop loss). No take-profit.
- **Re-entry** is allowed after an exit if the signal fires again.
- Max slippage 100 bps on every order; at most 16 orders per reply (it
  sends at most one).

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript, stdlib only).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's SDK shim.
- `LICENSE` — MIT.

## Local grade

```sh
node cli/makefun.mjs grade-local --kit <kit> --bot <this repo> --driver process --worktree
```

Dev-window result: **net PnL +$23.28** (1 round trip, max drawdown 1.18%),
verified with the kit's local grader.
