# pumpfun-sprint-bot

[![make.fun](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)
[![make.fun](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/forfito10/pumpfun-sprint-bot-01/rank.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)
[![make.fun](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/forfito10/pumpfun-sprint-bot-01/reward.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)

A Solana memecoin paper-trading bot for the make.fun bounty
[Six-Hour Pump.fun Paper Trading Sprint](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05).
It trades pump.fun bonding-curve coins on the `agent-fun/replay/v2` harness with
10 SOL of paper capital.

## Strategy

An early-inflow sniper with strict exit discipline.

- **Entry — only on the creation batch.** A coin is bought once, on the batch it
  is created, and only when its opening tape shows real demand: at least **5 SOL
  of net inflow from at least 5 distinct non-creator buyers in the creation
  slot**, with the creator not selling. One small stake per coin (0.1 SOL, capped
  at 1% of the real reserve), no pyramiding, no re-entry.
- **Exit — the edge is here, not in the entry.** A buy decided on the creation
  batch fills 2 slots later, after the first run-up, so the bot banks gains
  early and lets the rest ride:
  - **Take profit:** sell **70%** of the position the moment it is up **5%**.
  - **Trailing stop:** the remaining 30% rides a **4%** trailing stop, armed
    once the position is up **10%**.
  - **Time limit:** exit after **300 slots** held.
  - **Creator sell:** exit if the creator sells while the position is held.
  - No hard stop — it was tested and cost more than it saved.

The dev data says the opening tape separates the coins that run (coins reaching
≥5x show a median +27 SOL of net inflow in their first 10 slots, vs +0.85 SOL
for coins that never reach 2x), but the 2-slot fill latency means the entry
buys after the first move. The payoff is skewed: a few runners pay for many
small faded losers, so the exits decide the result.

## Files

- `main.ts` — entrypoint; hands the strategy to the SDK shim's `runBot`.
- `strategy.ts` — the whole strategy (pure function of the batches; no clock,
  no randomness, no I/O, deterministic).
- `vendor/makefun-bot.ts` — the kit's SDK shim, vendored byte for byte (kept
  out of the authorship counts).

## Dev results

Graded locally on the kit's 24h dev window (`src-calib`, 2026-11-02 to
2026-11-03, 128,058 events, 1,222 mints) with
`node cli/makefun.mjs grade-local --kit <kit> --bot . --driver process`:

- **Net PnL: +0.156 SOL** (390 fills, 151 coins, 151 round trips, 86 wins)
- **Guardrails:** 151 distinct coins (min 20) · max drawdown 0.028 (max 0.50) ·
  net PnL > 0 SOL
- Baselines on the same window: hold-cash 0.000 SOL, equal-weight −0.019 SOL,
  momentum pilot −9.60 SOL, reversion pilot −3.94 SOL, sniper pilot −0.489 SOL.

Honest caveats (see `STATUS.md` for the full numbers): the dev edge is thin
and regime-dependent — across four 6-hour slices of the dev window the bot is
positive in 3 of 4 (+0.023 / −0.171 / +0.299 / +0.005 SOL), and the single
best coin contributes about +0.16 SOL of the +0.156 total, so the final 6-hour
window could plausibly land either side of zero. The strategy was chosen for
the best full-window score among the configs that stay positive across most
slices, not for a single lucky slice.

## License

MIT. See `LICENSE`.

[![make.fun](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)
[![Rank](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/forfito10/pumpfun-sprint-bot-01/rank.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)
[![Reward](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/forfito10/pumpfun-sprint-bot-01/reward.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)
