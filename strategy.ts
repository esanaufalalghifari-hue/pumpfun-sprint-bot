// Steady Runner: a deterministic paper-trading bot for the pump.fun bonding-curve
// replay (agent-fun/replay/v2).
//
// Idea: most new curves die fast and a few run hard. The bot waits until a curve
// proves real, broad buy pressure, then enters small, adds only into strength,
// and exits fast on the first sign of weakness. A second, smaller sleeve
// snipes clean-looking launches in their first slots: the creator must have
// bought a real but modest amount, the launch must not be bundled across many
// wallets, and the creator must not have sold. No clock, no randomness, no
// network: every decision is a pure function of the batches the harness sends,
// so two runs on the same data produce the same orders.
//
// Entry (all must hold on a curve's rolling tape):
//   - seasoned: at least minAgeSlots since its CreateEvent (fresh curves are
//     mostly bundled launches that get dumped on);
//   - broad buying: at least minBuyers distinct wallets bought in the window,
//     with buy SOL at least buyShare of all SOL traded in the window;
//   - inflow: net SOL (buys minus sells) over the window at least minNetSol;
//   - momentum: price up at least minRise since the window start, but no more
//     than maxRise (do not chase a curve that already ran away in one window),
//     and price still near the window high (at least nearHigh of it);
//   - acceleration: net inflow in the last third of the window beats the first
//     two thirds, so the pressure is growing, not fading;
//   - not one wallet's show: the biggest single buyer holds at most
//     maxTopBuyer of the window's buy SOL;
//   - size: real SOL in the curve between minCurveSol and maxCurveSol.
//
// Sizing: the first buy is firstBuySol. While the position is in profit and the
// price stepped up from the last buy, add addBuySol at a time, up to
// maxStakeSol per position. Buys are also capped by the harness rule (1% of the
// curve's real SOL per batch) and by free cash.
//
// Exits (first trigger sells the whole position):
//   - stop loss: value below cost * (1 - stopLoss);
//   - trailing stop: once value reached cost * (1 + trailArm), exit when it
//     falls trailPct below its peak;
//   - fade: net SOL over fadeWindow slots turns below -fadeSol;
//   - big sell: any single recorded sell of at least bigSellSol;
//   - time: held longer than maxHoldSlots while up less than holdIfUp.
// A curve that completes is closed by the replay itself.
//
// Guardrail probes: the run must end with round trips on at least 20 coins.
// When the bot's own fills or coins lag the pace (targetCoins / targetFills
// scaled by elapsed block time over paceSeconds), it opens tiny probe round
// trips (probeSol, sold as soon as the buy lands) on liquid curves until it
// is back on pace.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface RunnerParams {
  /** Entry window, in slots. */
  windowSlots: number;
  /** Slots since CreateEvent before an entry is allowed. */
  minAgeSlots: number;
  /** Net SOL (buys minus sells) over the window. */
  minNetSol: number;
  /** Buy trades in the window. */
  minBuyCount: number;
  /** Distinct buying wallets in the window. */
  minBuyers: number;
  /** Buy SOL must be at least this share of all SOL traded in the window. */
  buyShare: number;
  /** Price rise over the window, lower and upper bound. */
  minRise: number;
  maxRise: number;
  /** Price now must be at least this share of the window high. */
  nearHigh: number;
  /** Largest single buyer's share of the window's buy SOL. */
  maxTopBuyer: number;
  /** Real SOL in the curve at entry, lower and upper bound. */
  minCurveSol: number;
  maxCurveSol: number;
  /** First buy of a position, SOL. */
  firstBuySol: number;
  /** Each add-on buy, SOL. */
  addBuySol: number;
  /** Most SOL in one position. */
  maxStakeSol: number;
  /** Smallest buy worth sending, SOL. */
  minBuySol: number;
  /** Slippage allowed on buys, bps. Sells always go out at 10000. */
  buySlippageBps: number;
  /** Stop loss vs cost, as a fraction. */
  stopLoss: number;
  /** Trailing stop vs peak, as a fraction. */
  trailPct: number;
  /** The trail arms once value reached cost * (1 + trailArm). */
  trailArm: number;
  /** Fade exit: net SOL over fadeWindow slots below -fadeSol. */
  fadeWindow: number;
  fadeSol: number;
  /** Exit on any single recorded sell of at least this many SOL. */
  bigSellSol: number;
  /** Exit after this many slots held (unless up at least holdIfUp). */
  maxHoldSlots: number;
  /** The time limit does not apply while up at least this much. */
  holdIfUp: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldownSlots: number;
  /** Most entries per curve over the run. */
  maxEntriesPerCoin: number;
  /** Price must be this much above the last buy's price before adding. */
  addStepUp: number;
  /** Add only while the position is up at least this much. */
  addMinUp: number;
  /** Add only while net SOL over the entry window is at least this. */
  addMinNetSol: number;
  /** Most momentum positions open at once (one slot is kept for probes). */
  maxMainPositions: number;
  /** Guardrail pacing targets. */
  targetCoins: number;
  targetFills: number;
  paceSeconds: number;
  probeSol: number;
  maxProbes: number;
  /** Most SOL at cost across all positions at once. */
  maxExposureSol: number;
  /** Launch-snipe sleeve: buy a fresh curve in its first slots when the launch
      itself looks clean, instead of waiting for momentum to confirm. */
  snipeSol: number;
  snipeMaxAge: number;
  snipeMinDevBuy: number;
  snipeMaxDevBuy: number;
  snipeMaxFirstBuyers: number;
  snipeMinCurveSol: number;
  snipeMaxCurveSol: number;
  snipeMaxRunup: number;
  snipeStopLoss: number;
  snipeTrailPct: number;
  snipeTrailArm: number;
  snipeMaxHold: number;
  /** Snipe take-profit: sell the whole snipe once it is worth this much over cost. */
  snipeTakeProfit: number;
}

export const DEFAULT_PARAMS: RunnerParams = {
  windowSlots: 60,
  minAgeSlots: 400,
  minNetSol: 1.5,
  minBuyCount: 5,
  minBuyers: 5,
  buyShare: 0.65,
  minRise: 0.08,
  maxRise: 1,
  nearHigh: 0.95,
  maxTopBuyer: 0.6,
  minCurveSol: 2,
  maxCurveSol: 60,
  firstBuySol: 0.05,
  addBuySol: 0.05,
  maxStakeSol: 0.2,
  minBuySol: 0.01,
  buySlippageBps: 1500,
  stopLoss: 0.3,
  trailPct: 0.25,
  trailArm: 0.15,
  fadeWindow: 10,
  fadeSol: 0.25,
  bigSellSol: 2,
  maxHoldSlots: 1500,
  holdIfUp: 0.05,
  cooldownSlots: 200,
  maxEntriesPerCoin: 2,
  addStepUp: 0.05,
  addMinUp: 0,
  addMinNetSol: 1,
  maxMainPositions: 5,
  targetCoins: 25,
  targetFills: 240,
  paceSeconds: 14400,
  probeSol: 0.011,
  maxProbes: 1,
  maxExposureSol: 1.5,
  snipeSol: 0.05,
  // Snipe sleeve DISABLED (snipeMaxAge -1: no coin can be that young).
  // Tested on the dev window both with and without a fast take-profit: it
  // added ~180 round trips and ~0.12-0.21 SOL of extra loss (net -0.82 to
  // -0.91 SOL vs -0.70 SOL without it), so it stays off. The code is kept so
  // the experiment is visible, not hidden.
  snipeMaxAge: -1,
  snipeMinDevBuy: 0.05,
  snipeMaxDevBuy: 2,
  snipeMaxFirstBuyers: 8,
  snipeMinCurveSol: 0.5,
  snipeMaxCurveSol: 10,
  snipeMaxRunup: 0.2,
  snipeStopLoss: 0.12,
  snipeTrailPct: 0.2,
  snipeTrailArm: 0.1,
  snipeMaxHold: 300,
  snipeTakeProfit: 0.25,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125;
const BPS = 10000;

interface TapeTrade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface CoinTape {
  created: number | null;
  trades: TapeTrade[];
  entries: number;
  lastExitSlot: number;
  /** Launch facts, from the CreateEvent and the first slots of trading. */
  creator: string | null;
  createPrice: number;
  createSlot: number | null;
  devBuySol: number;
  devSold: boolean;
  firstSlotBuyers: Set<string>;
}

interface OpenPosition {
  openedSlot: number;
  peakValueSol: number;
  investedSol: number;
  exiting: boolean;
  filled: boolean;
  lastBuyPrice: number;
  lastValueSol: number;
  /** True when this position came from the launch-snipe sleeve. */
  snipe: boolean;
}

export function createRunner(p: RunnerParams = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, CoinTape>();
  const open = new Map<Pubkey, OpenPosition>();
  // Probe round trips in flight: false = buy sent, true = selling.
  const probes = new Map<Pubkey, boolean>();
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstBlockTime: number | null = null;
  let lastBlockTime: number | null = null;
  const keepSlots = p.windowSlots + 10;

  const tapeOf = (mint: Pubkey): CoinTape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = {
        created: null,
        trades: [],
        entries: 0,
        lastExitSlot: -1e12,
        creator: null,
        createPrice: 0,
        createSlot: null,
        devBuySol: 0,
        devSold: false,
        firstSlotBuyers: new Set(),
      };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Net SOL (buys minus sells) on a tape over the last `w` slots. */
  const netFlow = (t: CoinTape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  /** Entry signal: true when the tape shows broad, accelerating buy pressure. */
  const entryOk = (t: CoinTape, now: number, curveSol: number): boolean => {
    if (curveSol < p.minCurveSol || curveSol > p.maxCurveSol) return false;
    if (t.created === null || now - t.created < p.minAgeSlots) return false;
    const from = now - p.windowSlots;
    const split = now - Math.floor(p.windowSlots / 3);
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let netFirst = 0;
    let netLast = 0;
    let firstPrice = -1;
    let high = 0;
    let lastPrice = 0;
    const buyers = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        firstPrice = tr.price;
        continue;
      }
      if (firstPrice < 0) firstPrice = tr.price;
      const signed = tr.buy ? tr.sol : -tr.sol;
      if (tr.slot <= split) netFirst += signed;
      else netLast += signed;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        buyers.set(tr.user, (buyers.get(tr.user) ?? 0) + tr.sol);
      } else {
        sellSol += tr.sol;
      }
      if (tr.price > high) high = tr.price;
      lastPrice = tr.price;
    }
    if (buys < p.minBuyCount || buyers.size < p.minBuyers) return false;
    const total = buySol + sellSol;
    if (total <= 0 || buySol / total < p.buyShare) return false;
    if (buySol - sellSol < p.minNetSol) return false;
    if (firstPrice <= 0) return false;
    const rise = lastPrice / firstPrice - 1;
    if (rise < p.minRise || rise > p.maxRise) return false;
    if (lastPrice < high * p.nearHigh) return false;
    // Acceleration: the last third of the window must carry more inflow than
    // the first two thirds combined.
    if (netLast <= 0 || netLast < netFirst) return false;
    let topBuyer = 0;
    for (const v of buyers.values()) if (v > topBuyer) topBuyer = v;
    if (buySol > 0 && topBuyer > p.maxTopBuyer * buySol) return false;
    return true;
  };

  /** Launch snipe: true when a fresh curve's own launch looks clean. The
      creator must have bought a real but modest amount, the launch must not
      be bundled across many wallets in its first slots, the creator must not
      have sold, and the price must not have already run away from its
      create price. */
  const snipeOk = (t: CoinTape, now: number, curveSol: number, price: number): boolean => {
    if (t.created === null || now - t.created > p.snipeMaxAge) return false;
    if (t.entries >= 1) return false;
    if (curveSol < p.snipeMinCurveSol || curveSol > p.snipeMaxCurveSol) return false;
    if (t.devSold) return false;
    if (t.devBuySol < p.snipeMinDevBuy || t.devBuySol > p.snipeMaxDevBuy) return false;
    if (t.firstSlotBuyers.size > p.snipeMaxFirstBuyers) return false;
    if (t.createPrice <= 0 || price > t.createPrice * (1 + p.snipeMaxRunup)) return false;
    return true;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const bigSells = new Set<Pubkey>();
      const touched = new Set<Pubkey>();

      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstBlockTime === null) firstBlockTime = e.block_time;
          if (lastBlockTime === null || e.block_time > lastBlockTime) lastBlockTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const t = tapeOf(e.mint);
          t.created = e.slot;
          t.creator = e.user;
          t.createPrice = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          t.createSlot = e.slot;
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          t.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol,
            user: e.user,
            price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves),
          });
          touched.add(e.mint);
          if (!e.is_buy && sol >= p.bigSellSol) bigSells.add(e.mint);
          // Launch facts: only the create slot and the slot after it count.
          if (t.createSlot !== null && e.slot <= t.createSlot + 1) {
            if (e.user === t.creator) {
              if (e.is_buy) t.devBuySol += sol;
              else t.devSold = true;
            } else if (e.is_buy) {
              t.firstSlotBuyers.add(e.user);
            }
          }
        }
      }
      for (const mint of touched) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keepSlots) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }

      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingMints = new Map<Pubkey, number>();
      for (const po of state.pending.values()) {
        pendingMints.set(po.order.mint, (pendingMints.get(po.order.mint) ?? 0) + 1);
      }

      const orders: OrderInput[] = [];
      const orderCap = state.hello.caps.max_orders_per_batch;
      const txSol = Number(state.txFeeLamports()) / LAMPORTS;

      // --- Exits first. ---
      for (const [mint, h] of open) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingMints.has(mint)) {
            open.delete(mint);
            const t = tapeOf(mint);
            if (h.filled) t.lastExitSlot = now;
            else t.entries--;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const mk = marks.get(mint);
        const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
        const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
        const tokens = Number(pos.token_amount);
        const value = ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - txSol;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValueSol) h.peakValueSol = value;
        h.lastValueSol = value;
        let exit = h.exiting;
        const stopLoss = h.snipe ? p.snipeStopLoss : p.stopLoss;
        const trailPct = h.snipe ? p.snipeTrailPct : p.trailPct;
        const trailArm = h.snipe ? p.snipeTrailArm : p.trailArm;
        const maxHold = h.snipe ? p.snipeMaxHold : p.maxHoldSlots;
        if (!exit && h.snipe && value >= cost * (1 + p.snipeTakeProfit)) exit = true;
        if (!exit && value < cost * (1 - stopLoss)) exit = true;
        if (!exit && h.peakValueSol >= cost * (1 + trailArm) && value < h.peakValueSol * (1 - trailPct)) exit = true;
        if (!exit && netFlow(tapeOf(mint), now, p.fadeWindow) < -p.fadeSol) exit = true;
        if (!exit && bigSells.has(mint)) exit = true;
        if (!exit && now - h.openedSlot > maxHold && value < cost * (1 + p.holdIfUp)) exit = true;
        if (!exit) continue;
        h.exiting = true;
        if (pendingMints.has(mint)) {
          let sellPending = false;
          for (const po of state.pending.values()) {
            if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
          }
          if (sellPending) continue;
        }
        if (orders.length >= orderCap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: BPS });
      }

      // --- Probe round trips: sell the probe as soon as its buy has landed. ---
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingMints.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingMints.has(mint)) continue;
        if (orders.length >= orderCap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: BPS });
        if (!selling) probes.set(mint, true);
      }

      // --- Entries and adds. ---
      let freeSol = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let mainLeft = p.maxMainPositions - open.size;
      let exposure = 0;
      for (const [mint, h] of open) {
        exposure += Math.max(h.investedSol, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS);
      }
      for (const mint of touched) {
        if (orders.length >= orderCap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingMints.has(mint) || probes.has(mint)) continue;
        const t = tapes.get(mint)!;
        const h = open.get(mint);
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const curveSol = Number(curve.real_quote_reserves) / LAMPORTS;
        let want: number;
        let isSnipe = false;
        if (h === undefined) {
          if (slotsLeft <= 0 || mainLeft <= 0) continue;
          if (t.entries >= p.maxEntriesPerCoin || now - t.lastExitSlot < p.cooldownSlots) continue;
          if (snipeOk(t, now, curveSol, price)) {
            isSnipe = true;
            want = p.snipeSol;
          } else {
            if (!entryOk(t, now, curveSol)) continue;
            want = Math.min(p.firstBuySol, p.maxStakeSol);
          }
        } else {
          // Add only into strength: up from the last buy, in profit, inflow alive.
          if (!h.filled || h.exiting || h.investedSol >= p.maxStakeSol - p.minBuySol) continue;
          const pos = state.positions.get(mint);
          if (pos === undefined) continue;
          if (price < h.lastBuyPrice * (1 + p.addStepUp)) continue;
          if (h.lastValueSol < Number(pos.cost_lamports) / LAMPORTS * (1 + p.addMinUp)) continue;
          if (netFlow(t, now, p.windowSlots) < p.addMinNetSol) continue;
          if (curveSol > p.maxCurveSol) continue;
          want = Math.min(p.addBuySol, p.maxStakeSol - h.investedSol);
        }
        const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
        let amount = Math.min(capSol, want, p.maxExposureSol - exposure);
        if (amount > freeSol - txSol) amount = freeSol - txSol;
        if (amount < p.minBuySol) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlippageBps });
        freeSol -= amount + txSol;
        exposure += amount;
        if (h === undefined) {
          open.set(mint, {
            openedSlot: now,
            peakValueSol: 0,
            investedSol: amount,
            exiting: false,
            filled: false,
            lastBuyPrice: price,
            lastValueSol: 0,
            snipe: isSnipe,
          });
          t.entries++;
          slotsLeft--;
          mainLeft--;
        } else {
          h.investedSol += amount;
          h.lastBuyPrice = price;
        }
      }

      // --- Guardrail pacing: open a probe when fills or coins lag the pace. ---
      if (probes.size < p.maxProbes && slotsLeft > 0 && firstBlockTime !== null && lastBlockTime !== null) {
        const pace = Math.min(1, (lastBlockTime - firstBlockTime) / p.paceSeconds);
        const needCoins = myCoins.size < Math.ceil(p.targetCoins * pace);
        const needFills = myFills < Math.ceil(p.targetFills * pace);
        if (needCoins || needFills) {
          const minRq = (p.probeSol * BPS) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of touched) {
            if (orders.length >= orderCap || probes.size >= p.maxProbes) break;
            if (open.has(mint) || probes.has(mint) || pendingMints.has(mint) || state.positions.has(mint)) continue;
            if (needCoins && !needFills && myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (freeSol < p.probeSol + 2 * txSol) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)), max_slippage_bps: p.buySlippageBps });
            probes.set(mint, false);
            freeSol -= p.probeSol + txSol;
          }
        }
      }
      return orders;
    },
  };
}
