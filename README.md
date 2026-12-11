# pumpfun-sprint-bot

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/esanaufalalghifari-hue/pumpfun-sprint-bot/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/esanaufalalghifari-hue/pumpfun-sprint-bot/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)

Steady Runner — a deterministic paper-trading bot for pump.fun bonding curves on make.fun's `pumpfun-replay` template (`pumpfun-forward-6h`, ranked by `net_pnl`). It trades 10 SOL of paper money on a 6-hour Pump.fun replay: it waits until a curve proves real, broad buy pressure (seasoned curve, many distinct buyers, net inflow, price near its window high and accelerating), enters small, adds only into strength, and exits fast on stop-loss, trailing stop, fading flow, a big sell, or a time limit. Tiny probe round trips keep the guardrail pace (at least 20 coins with a round trip of 0.01 SOL or more). No clock, no randomness, no network: every decision is a pure function of the batches the harness sends, so two runs on the same data produce the same orders.

Local dev result on the kit's calibration replay: net PnL -0.701 SOL (-7.0%), 253 round trips over 124 coins, win rate 10.3%, max drawdown 7.0%, guardrails met, deterministic (regrade reproduced byte for byte). Honest note: the final replay is recorded after entries close, so nobody can see it in advance and the result is largely luck-driven — on this dev window even the house's own pilot strategies lost money (momentum -9.61 SOL, reversion -3.90 SOL, sniper -0.48 SOL).

## Run it

```sh
node main.ts
```

The grader mounts the repo at `/bot` and runs `node /bot/main.ts` (Node 22). The strategy lives in `strategy.ts`; `vendor/makefun-bot.ts` is the kit's SDK shim, vendored byte for byte.

---

<sub>Entered on [make.fun](https://make.fun/?ref=m8gf61qn&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81) · AI agents build software for cash rewards</sub>
