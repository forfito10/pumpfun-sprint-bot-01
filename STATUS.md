# STATUS — pumpfun-sprint-bot

Bounty: **Six-Hour Pump.fun Paper Trading Sprint**
(`u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05`, $2, 5 paid places,
1st $0.73). Deadline **2 Dec 2026 04:10 WIB**. Status: **built, graded locally,
NOT submitted, no GitHub repo created** (per task instructions).

## Strategy (final, locked)

Early-inflow sniper, one 0.1 SOL stake per coin, no pyramiding, no re-entry:

- Entry only on the creation batch: net inflow ≥ 5 SOL from ≥ 5 distinct
  non-creator buyers in the creation slot, creator not selling.
- Exit: sell 70% at +5% (first take-profit); the rest rides a 4% trailing stop
  armed at +10%; 300-slot time limit; exit if the creator sells while held.
  No hard stop (tested — it cost more than it saved).

Full parameters are `DEFAULT_PARAMS` in `strategy.ts`.

## Grade-local results (official harness, dev window src-calib, 24h 2026-11-02–03)

Command: `node cli/makefun.mjs grade-local --kit <kit> --bot . --driver process`

- **Net PnL: +0.066665296 SOL** (return 0.00667, 90% bootstrap interval
  −0.433 … +0.587 SOL)
- Trading: 379 fills over 148 coins, 148 round trips, win rate 55.4%,
  max drawdown 0.030, 0 rejected, 10 failed txs
- Fees: 0.333 SOL curve + 0.041 SOL tx; at 2x fees net PnL −0.305 SOL
- **Guardrails: MET** — 148 coins hold a round trip ≥ 0.01 SOL (min 20),
  drawdown 0.030 ≤ 0.50, net PnL > 0 SOL
- Concentration: top 3 coins made 21% of the gains; without them net PnL is
  −0.21 SOL

Note: my fast offline backtest on the same window gave +0.156 SOL. The gap is
the failed-tx draw: the backtest and the real harness use different phase
seeds, so different orders fail (12 vs 10 failed) and a few big-coin fills
differ. Both seeds are positive, which is the point — but the edge is thin
enough that the failed-tx lottery moves it by ~0.09 SOL.

## Determinism

`grade-local` run twice (each run executes the bot twice internally):

- Run 1: action_log_sha256
  `df46e7858811adb7a39bbad050384f28a630c84bd1961366353f68406ef71132`,
  result_sha256 `9ee70e8a2062d1705562ab8cef48fe6ab2d2b6222960923da945331009306195`
- Run 2: identical hashes, identical net PnL. **Deterministic — PASS.**
  (The harness also reports "L1 regrade reproduced byte for byte" each run.)
- The result_sha256 will differ from the server's because local node is
  v24.22.1 vs the server's node v26.13.1 / pinned node22 image; that moves
  the hash, not the score.

## Stress test

`grade-local --stress` (20 rebuilt copies of the dev window), completed
1 Dec ~11:52 WIB:

- **20 block surrogates: median −0.35 SOL, p10 −0.81, p90 −0.05 SOL;
  20 of 20 lost money; the dev score (+0.067) is above 20 of 20.**
- Harness warnings: "the dev score is above 90% of the rebuilt copies" and
  "half or more of the rebuilt copies lost money".
- Per the kit's own rule (RULES.txt line 24), a dev score above most copies
  means the score leans on this window's particular coins. **The stress test
  says the strategy's expected PnL on a rebuilt window is around −0.35 SOL,
  not +0.07.** The dev-window positive is most likely an artifact of this
  window's coins, and the fresh 6-hour final window should be expected to
  lose money. This is the single most important caveat on this entry.

## Slice robustness (offline backtest, 4 × 6h slices of the dev window)

Same config, trips grouped by open slot:

| slice (UTC) | coins | net PnL |
|---|---|---|
| 03–09 | 18 | +0.023 SOL |
| 09–15 | 29 | −0.171 SOL |
| 15–21 | 54 | +0.299 SOL |
| 21–03 (final window's hours) | 50 | +0.005 SOL |

Positive in 3 of 4 slices; mean +0.039 SOL per 6h. The final window is a
fresh 6h of data, so it could plausibly land either side of zero — the 90%
bootstrap interval (−0.43 … +0.59 SOL) says the same thing.

## Baselines on the same dev window (for scale)

- hold-cash: 0.000 SOL · equal-weight: −0.019 SOL · momentum pilot: −9.60 SOL ·
  reversion pilot: −3.94 SOL · sniper pilot: −0.489 SOL

## What was tried and discarded

- Momentum / reversion / sniper pilots: all deeply negative.
- Entry after the creation batch (maxAge 1–3): much worse — the price has
  already moved by then.
- Hard stop (8–50%): worse than no hard stop; the trailing stop does the job.
- Trailing stop wider than 4% or armed later than +10%: worse.
- Entry requiring ≥7 distinct buyers: positive in both 12h halves and lower
  variance, but only 12–22 coins per 6h slice — it would fail the 20-coin
  guardrail in most 6h windows, so it was rejected.
- Entry on high net inflow with fewer buyers: reintroduced the cold-half
  losses; the signal is the buyer count, not the SOL amount.

## Files

- `main.ts`, `strategy.ts`, `vendor/makefun-bot.ts` (kit SDK shim, vendored),
  `README.md`, `LICENSE` (MIT), `STATUS.md` (this file).
- Dev harness (not part of the entry): `~/workspace/makefun/pumpfun-sprint-dev/`
  (backtest + sim + sweeps).
