// Early-inflow sniper: buy a coin once, on the batch it is created, only when its
// opening tape shows real demand (at least 5 SOL of net inflow from at least 5
// distinct non-creator buyers in the creation slot, creator not selling), then exit
// with discipline. The dev data says the opening tape separates the coins that run
// (coins reaching >=5x show a median +27 SOL of net inflow in their first 10 slots,
// vs +0.85 SOL for coins that never reach 2x), but a buy decided on the creation
// batch fills 2 slots later, after the first run-up, so the edge is in the exit,
// not the entry: bank 70% of the position the moment it is up 5%, then let the rest
// ride a 4% trailing stop armed once it is up 10%, with a 300-slot time limit and an
// exit when the creator sells while held. No hard stop (it was tested and it cost
// more than it saved) and no re-entry: one small stake per coin, no pyramiding.
// The payoff is skewed (a few runners pay for many small faded losers), so the
// exits are what matter.
//
// Pure function of the batches the harness sends: no clock, no randomness, no I/O,
// iteration only over insertion-ordered maps fed by the batch stream.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Oldest age (slots since create) at which a first buy may still be decided. */
  maxAge: number;
  /** Net SOL bought minus sold since create needed to enter. */
  entryNetSol: number;
  /** Distinct non-creator buyers needed to enter. */
  minBuyers: number;
  /** Skip the coin when the creator sold before entry. */
  skipDevSold: boolean;
  /** SOL to put into one position (capped by 1% of real reserve at decision time). */
  stakeSol: number;
  /** Smallest buy worth sending (tx fees are 105k lamports per order). */
  minBuySol: number;
  /** Slippage allowed on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Exit when liquidation value falls to cost * (1 - stopLoss). */
  stopLoss: number;
  /** The trailing stop arms once value reaches cost * (1 + trailArm). */
  trailArm: number;
  /** ...then exit on a fall of this share from the position's best value. */
  trail: number;
  /** Exit after holding this many slots (0 = never). */
  maxHold: number;
  /** Exit when the creator sells while held. */
  exitOnDevSell: boolean;
  /** Most entries per curve over the run. */
  maxEntries: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldown: number;
  /** First take-profit: sell tp1PartBps of the position once it is worth tp1 over
   *  its cost (0 = off). The rest keeps riding the trailing stop. */
  tp1: number;
  tp1PartBps: number;
  /** Alternative entry: a coin also qualifies when its net inflow reaches
   *  altNetSol with at least altMinBuyers distinct buyers (0 = off). Lets a
   *  few very-high-inflow coins in even when they have fewer buyers. */
  altNetSol: number;
  altMinBuyers: number;
}

export const DEFAULT_PARAMS: Params = {
  maxAge: 0,
  entryNetSol: 5,
  minBuyers: 5,
  skipDevSold: true,
  stakeSol: 0.1,
  minBuySol: 0.01,
  buySlipBps: 10_000,
  stopLoss: 1.0,
  trailArm: 0.1,
  trail: 0.04,
  maxHold: 300,
  exitOnDevSell: true,
  maxEntries: 1,
  cooldown: 300,
  tp1: 0.05,
  tp1PartBps: 7000,
  altNetSol: 0,
  altMinBuyers: 5,
};

const FEE_BPS = 125n;
const BPS = 10_000n;

interface Coin {
  createSlot: number;
  creator: Pubkey;
  /** Net lamports bought minus sold since create. */
  net: bigint;
  buyers: Set<Pubkey>;
  devSold: boolean;
  entries: number;
  lastExit: number;
  done: boolean;
}

interface Held {
  opened: number;
  peakValue: bigint;
  exiting: boolean;
  tookTp1: boolean;
}

/** What selling `tokens` against (vq, vt) would pay after curve fees (95 + 30 bps). */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const touched = new Set<Pubkey>();

      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          if (!coins.has(e.mint)) {
            coins.set(e.mint, {
              createSlot: e.slot,
              creator: e.creator,
              net: 0n,
              buyers: new Set(),
              devSold: false,
              entries: 0,
              lastExit: -1e12,
              done: false,
            });
          }
        } else if (e.event === 'TradeEvent') {
          const c = coins.get(e.mint);
          if (c === undefined) continue;
          const sol = BigInt(e.sol_amount);
          c.net += e.is_buy ? sol : -sol;
          if (e.is_buy && e.user !== c.creator) c.buyers.add(e.user);
          if (!e.is_buy && e.user === c.creator) c.devSold = true;
          touched.add(e.mint);
        } else {
          const c = coins.get(e.mint);
          if (c !== undefined) c.done = true;
        }
      }

      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingMints = new Set<Pubkey>();
      for (const po of state.pending.values()) pendingMints.add(po.order.mint);
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const orders: OrderInput[] = [];

      const valueOf = (mint: Pubkey): bigint => {
        const pos = state.positions.get(mint);
        if (pos === undefined) return 0n;
        const mk = marks.get(mint);
        let vq: bigint;
        let vt: bigint;
        if (mk !== undefined) {
          vq = BigInt(mk.virtual_quote_reserves);
          vt = BigInt(mk.virtual_token_reserves);
        } else {
          const cv = state.curves.get(mint);
          if (cv === undefined) return 0n;
          vq = cv.virtual_quote_reserves;
          vt = cv.virtual_token_reserves;
        }
        const v = sellValue(pos.token_amount, vq, vt);
        return v > tx ? v - tx : 0n;
      };

      // Exits first, in held order (deterministic: insertion order of `held`).
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingMints.has(mint)) {
            held.delete(mint);
            const c = coins.get(mint);
            if (c !== undefined) c.lastExit = now;
          }
          continue;
        }
        if (curve === undefined || curve.complete) continue;
        const value = valueOf(mint);
        const cost = pos.cost_lamports;
        if (value > h.peakValue) h.peakValue = value;
        // Partial take-profit first: bank part of a runner, let the rest ride.
        if (
          !h.tookTp1 &&
          !h.exiting &&
          p.tp1 > 0 &&
          cost > 0n &&
          value * BPS >= cost * (BPS + BigInt(Math.round(p.tp1 * 10_000))) &&
          !pendingMints.has(mint) &&
          orders.length < cap
        ) {
          const part = (pos.token_amount * BigInt(p.tp1PartBps)) / BPS;
          if (part > 0n && part < pos.token_amount) {
            orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: 10_000 });
            h.tookTp1 = true;
            // The remaining half's value is what the trail watches from here.
            h.peakValue = (value * (BPS - BigInt(p.tp1PartBps))) / BPS;
            continue;
          }
        }
        let exit = h.exiting;
        const c = coins.get(mint);
        if (!exit && cost > 0n && value * BPS <= cost * (BPS - BigInt(Math.round(p.stopLoss * 10_000)))) exit = true;
        if (
          !exit &&
          cost > 0n &&
          h.peakValue * BPS >= cost * (BPS + BigInt(Math.round(p.trailArm * 10_000))) &&
          value * BPS <= h.peakValue * (BPS - BigInt(Math.round(p.trail * 10_000)))
        ) {
          exit = true;
        }
        if (!exit && p.maxHold > 0 && now - h.opened >= p.maxHold) exit = true;
        if (!exit && p.exitOnDevSell && c !== undefined && c.devSold) exit = true;
        if (!exit) continue;
        h.exiting = true;
        if (pendingMints.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // Entries on coins that traded this batch.
      let free = state.freeCashLamports();
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      const entryNet = BigInt(Math.round(p.entryNetSol * 1e9));
      const stake = BigInt(Math.round(p.stakeSol * 1e9));
      const minBuy = BigInt(Math.round(p.minBuySol * 1e9));
      for (const mint of touched) {
        if (orders.length >= cap || slotsLeft <= 0) break;
        if (held.has(mint) || state.positions.has(mint) || pendingMints.has(mint)) continue;
        const c = coins.get(mint);
        const curve = state.curves.get(mint);
        if (c === undefined || curve === undefined || curve.complete || c.done) continue;
        if (now - c.createSlot > p.maxAge) {
          c.done = true;
          continue;
        }
        if (c.entries >= p.maxEntries || now - c.lastExit < p.cooldown) continue;
        const qualifies =
          (c.net >= entryNet && c.buyers.size >= p.minBuyers) ||
          (p.altNetSol > 0 && c.net >= BigInt(Math.round(p.altNetSol * 1e9)) && c.buyers.size >= p.altMinBuyers);
        if (!qualifies) continue;
        if (p.skipDevSold && c.devSold) {
          c.done = true;
          continue;
        }
        // Size: the stake, capped at 1% of real reserve (with a small margin, as the
        // harness checks the cap against reserves shifted by our own flow).
        const capLamports = (state.maxBuyLamports(mint) * 97n) / 100n;
        let amount = stake < capLamports ? stake : capLamports;
        if (amount > free - tx) amount = free - tx;
        if (amount < minBuy) continue;
        orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: p.buySlipBps });
        free -= amount + tx;
        slotsLeft -= 1;
        c.entries += 1;
        held.set(mint, { opened: now, peakValue: 0n, exiting: false, tookTp1: false });
      }
      return orders;
    },
  };
}
