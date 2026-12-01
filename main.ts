// Momentum-continuation bot for CBBTC on 1-minute bars (bars-replay/v1).
// Idea: only ride moves that are already underway. A short burst must agree
// with the medium trend, entries are staged in tranches, and every position
// is protected by a trailing stop, a hard stop, a time stop and a cooldown.
// The disaster brake cuts exposure after an equity drawdown so one bad
// stretch cannot sink the whole 24 hour race. Fully deterministic: all
// state comes from hello, batch and orders data, never from the clock.
import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, OrderInput, Batch } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// --- tunables (fractions are unitless, bars are 1-minute bars) ---
const SHORT_WIN = 12; // short momentum window
const MID_WIN = 36; // medium trend window
const LONG_WIN = 90; // slow trend filter window
const SHORT_MIN = 0.0026; // short return must exceed 26 bps: fees eat weak bursts
const MID_MIN = 0.0016; // medium trend must be clearly with us, not just flat
const LONG_MIN = 0.0008; // slow trend must also be positive
const FIRST_FRACTION = 0.55; // first tranche: 55% of equity
const SECOND_FRACTION = 0.33; // second tranche: +33% of equity (88% total)
const ADD_AFTER = 15; // bars after entry before tranche two can fire
const ADD_MIN_GAIN = 0.0025; // position must be up 25 bps to add
const HARD_STOP = 0.0090; // disaster exit at -90 bps from entry
const TRAIL_ARM = 0.0120; // trailing stop arms after +120 bps: let winners run
const TRAIL_GIVE = 0.0100; // exit 100 bps below the peak close
const TIME_STOP = 720; // exit a stale position after 720 bars
const TIME_MIN_GAIN = 0.0020; // ... if it has not made 20 bps by then
const COOLDOWN = 60; // bars to wait after a round trip closes
const BRAKE_DD = 0.022; // equity drawdown that triggers the brake
const BRAKE_PAUSE = 300; // bars the brake pauses new entries
const LATE_SEQ = 1400; // no new entries at or after this seq (1440-bar window)
const SLIPPAGE_BPS = 120; // max_slippage_bps sent with every order

// --- running state ---
const closes: number[] = [];
let barsSeen = 0;
let totalBatches = -1; // unknown until done; late cutoff uses seq vs a guess
let entryBar = -1;
let entryPrice = 0;
let peakPrice = 0;
let tranches = 0;
let lastExitBar = -100000;
let equityPeak = 0;
let brakeUntil = -1;
let pendingEntryBar = -1;
let pendingEntryPrice = 0;

function ret(win: number): number {
  const n = closes.length;
  if (n <= win) return 0;
  const a = closes[n - 1 - win];
  const b = closes[n - 1];
  if (a <= 0) return 0;
  return b / a - 1;
}

function ema(win: number): number {
  const n = closes.length;
  if (n === 0) return 0;
  const k = 2 / (win + 1);
  let e = closes[0];
  for (let i = 1; i < n; i++) e = closes[i] * k + e * (1 - k);
  return e;
}

function heldQty(state: BarsState): bigint {
  const p = state.positions.get(SYMBOL);
  return p === undefined ? 0n : p.qty;
}

function sellAll(state: BarsState): OrderInput[] {
  const qty = heldQty(state);
  if (qty <= 0n) return [];
  return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: SLIPPAGE_BPS }];
}

function buyNotional(state: BarsState, fraction: number): bigint {
  const want = BigInt(Math.floor(Number(state.equity) * fraction));
  const cash = state.cash;
  const room = state.weightRoom(SYMBOL);
  let n = want;
  if (cash < n) n = cash;
  if (room < n) n = room;
  return n > 1000000n ? n : 0n;
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];
    const price = Number(bar.c);
    if (!(price > 0)) return [];
    closes.push(price);
    barsSeen++;
    const seq = state.seq;

    // Equity peak and disaster brake bookkeeping.
    const eq = Number(state.equity);
    if (eq > equityPeak) equityPeak = eq;
    if (equityPeak > 0 && eq > 0 && 1 - eq / equityPeak >= BRAKE_DD && seq > brakeUntil) {
      brakeUntil = seq + BRAKE_PAUSE;
    }

    const qty = heldQty(state);

    // A pending entry fills on the next batch: adopt it once qty appears.
    if (qty > 0n && entryBar < 0 && pendingEntryBar >= 0) {
      entryBar = pendingEntryBar;
      entryPrice = pendingEntryPrice;
      peakPrice = price;
      tranches = 1;
      pendingEntryBar = -1;
    }
    // Position closed (by our sell fill): reset the round trip.
    if (qty <= 0n && entryBar >= 0) {
      entryBar = -1;
      entryPrice = 0;
      peakPrice = 0;
      tranches = 0;
      lastExitBar = seq;
    }

    if (state.warmingUp) return [];

    // --- position management ---
    if (qty > 0n && entryBar >= 0) {
      if (price > peakPrice) peakPrice = price;
      const gain = entryPrice > 0 ? price / entryPrice - 1 : 0;
      const peakGain = entryPrice > 0 ? peakPrice / entryPrice - 1 : 0;
      const held = seq - entryBar;

      if (gain <= -HARD_STOP) return sellAll(state);
      if (peakGain >= TRAIL_ARM && price <= peakPrice * (1 - TRAIL_GIVE)) return sellAll(state);
      if (held >= TIME_STOP && gain < TIME_MIN_GAIN) return sellAll(state);
      // No early trend-break exit: on the dev window those exits kept cutting
      // the one long uptrend that pays for every fee. The hard stop and the
      // wide trailing stop are the only risk exits before the time stop.

      // Tranche two: add only into strength.
      if (tranches === 1 && held >= ADD_AFTER && gain >= ADD_MIN_GAIN && ret(SHORT_WIN) > 0) {
        const n = buyNotional(state, SECOND_FRACTION);
        if (n > 0n) {
          tranches = 2;
          return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: n, max_slippage_bps: SLIPPAGE_BPS }];
        }
      }
      return [];
    }

    // --- flat: look for an entry ---
    if (qty > 0n) return []; // position adopted late; wait a bar
    if (pendingEntryBar >= 0) return []; // entry order already in flight
    if (seq <= brakeUntil) return [];
    if (seq >= LATE_SEQ) return [];
    if (seq - lastExitBar < COOLDOWN) return [];
    if (closes.length < LONG_WIN + 2) return [];

    const rShort = ret(SHORT_WIN);
    const rMid = ret(MID_WIN);
    const rLong = ret(LONG_WIN);
    const slow = ema(60);
    const px = closes[closes.length - 1];

    // Breakout confirmation: the burst must close at a fresh 30-bar high,
    // which filters mid-range chop that only looks like momentum.
    let high30 = 0;
    for (let i = closes.length - 31; i < closes.length - 1; i++) {
      if (i >= 0 && closes[i] > high30) high30 = closes[i];
    }
    const breakout = high30 > 0 && px >= high30;

    const burst = rShort >= SHORT_MIN;
    const trendOk = rMid >= MID_MIN && rLong >= LONG_MIN;
    const aboveSlow = slow > 0 && px >= slow * 1.0008;
    if (!(burst && trendOk && aboveSlow && breakout)) return [];
    {
      const n = buyNotional(state, FIRST_FRACTION);
      if (n > 0n) {
        pendingEntryBar = seq + 1;
        pendingEntryPrice = px;
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: n, max_slippage_bps: SLIPPAGE_BPS }];
      }
    }
    return [];
  },
});
