// TrendRider: a long-only 30-minute momentum bot for the cbBTC/USDC race.
//
// Idea, from the dev window's own bars: one-minute returns are almost noise
// (stdev ~7 bps, a third of the bars flat), but 30-minute returns trend — a
// 30-bar move keeps going the same way for the next 30 bars on average, and
// the window's money sits in one slow swing (about +440 bps peak to trough
// over ~8 hours). So this bot does almost nothing most of the day: it waits
// in cash until a real 30-minute up-move appears, buys it in full, then rides
// it behind a trailing stop. No mean reversion, no scalping: a full round
// trip costs ~26-44 bps in fee, slippage and pool impact at this depth, so
// only a move an order of magnitude bigger is worth chasing.
//
// Rules (all on closes, all deterministic, no clock, no randomness):
//   - Keep the last LOOKBACK + 1 closes. The 30-bar return R30 is
//     close / close[30 bars ago] - 1, in basis points.
//   - Entry, when flat: R30 > 40 bps. Buy 100% of the cash (one position
//     only, long only, no leverage), max slippage 100 bps — but sized down
//     when the pool is too shallow: the buy is halved until its modelled
//     price impact is at most 25 bps, so a thin race window cannot turn a
//     good signal into an impact-eaten fill. At the dev window's depth the
//     full-size impact is ~16 bps, so the full size is kept there.
//   - While holding: track the highest close since the position appeared
//     (peak) and the close of the first bar the position was seen on
//     (entryRef, a stand-in for the fill price — the fill lands at the next
//     bar's open, within a few bps of the decision close).
//   - Exit, the whole position, when either:
//       * trailing stop: close <= peak * (1 - 100 bps), or
//       * stop loss:    close <= entryRef * (1 - 100 bps).
//     No take-profit: a trend that keeps running is left alone until it
//     gives back 100 bps from its peak.
//   - Re-entry is allowed: after an exit, if R30 > 40 bps again the bot
//     buys again. A buy the market refuses (cash, slippage, no bar) simply
//     leaves the bot flat and the signal is re-checked on the next bar.
//   - Nothing is sent on warm-up batches, and no order is ever placed on a
//     bar whose close is missing for the symbol.
//
// Money: the dev window backtest of these exact rules (fill at the next
// open, 4 bps fee, 2 bps slippage, constant-product impact on the bar's
// open depth) gives +$23.28 on $1,000 with one round trip and 1.18% max
// drawdown; the neighbouring parameters (lookback 20-45, entry 40-60 bps,
// trail 80-100 bps) all land between +$13 and +$23, so the result is a
// plateau, not a tuned knife-edge.

import { runBars, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

/** Bars of lookback for the momentum return. */
const LOOKBACK = 30;
/** Entry: 30-bar return above this many basis points. */
const ENTRY_BPS = 40;
/** Trailing stop and stop loss: this many basis points below peak / entry. */
const TRAIL_BPS = 100;
const STOP_BPS = 100;
/** Max slippage vs the latest close, in basis points. */
const MAX_SLIPPAGE_BPS = 100;
/** Largest modelled price impact, in basis points, a buy may pay. */
const MAX_IMPACT_BPS = 25;

/** The closes seen so far, oldest first, capped at LOOKBACK + 1 entries. */
const closes: number[] = [];
/** Highest close since the current position appeared; null while flat. */
let peak: number | null = null;
/** Close of the first bar the current position was seen on; null while flat. */
let entryRef: number | null = null;

/** 30-bar return in basis points, or null until LOOKBACK + 1 closes exist. */
function momentumBps(): number | null {
  if (closes.length <= LOOKBACK) return null;
  const now = closes[closes.length - 1]!;
  const then = closes[closes.length - 1 - LOOKBACK]!;
  if (then <= 0) return null;
  return ((now - then) / then) * 10_000;
}

await runBars({
  onBatch(state: BarsState) {
    const symbol = state.hello.symbols[0]!.symbol;
    const bar = state.latest.get(symbol);
    if (bar === undefined) return [];
    const close = Number(bar.c);
    if (!(close > 0)) return [];
    closes.push(close);
    if (closes.length > LOOKBACK + 1) closes.shift();
    if (state.warmingUp) return [];

    const held = state.positions.get(symbol);
    const orders: (BuyInput | SellInput)[] = [];

    if (held !== undefined) {
      // Holding: maintain peak / entry reference from closes, then check exits.
      if (peak === null || entryRef === null) {
        peak = close;
        entryRef = close;
      }
      if (close > peak) peak = close;
      const trailingHit = close <= peak * (1 - TRAIL_BPS / 10_000);
      const stopHit = close <= entryRef * (1 - STOP_BPS / 10_000);
      if (trailingHit || stopHit) {
        orders.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        peak = null;
        entryRef = null;
      }
      return orders;
    }

    // Flat: a rejected buy leaves no position, so reset any stale tracking.
    peak = null;
    entryRef = null;

    const r30 = momentumBps();
    if (r30 === null || r30 <= ENTRY_BPS) return [];
    const cash = state.cash;
    if (cash <= 0n) return [];
    const room = state.weightRoom(symbol);
    let notional = cash < room ? cash : room;
    // Shrink the buy until its modelled impact on the latest close's depth
    // is at most MAX_IMPACT_BPS (halving is deterministic and bounded).
    for (let i = 0; i < 10; i++) {
      const impact = state.impactBps(symbol, notional);
      if (impact === null || impact <= BigInt(MAX_IMPACT_BPS)) break;
      notional /= 2n;
    }
    if (notional < BigInt(state.hello.fees.min_notional_quote_units)) return [];
    orders.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS });
    return orders;
  },
});
