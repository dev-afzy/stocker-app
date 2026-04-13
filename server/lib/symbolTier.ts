/**
 * getSymbolTier — classifies a symbol into a tier for slippage computation.
 *
 * Extracted from server/backtest/runner.ts per sprint contract (Item 1 shared code extraction).
 * Used by both the backtest runner and the live dailyRunner.
 */

import { NIFTY50_SYMBOLS, NIFTY500_EXTRA_SYMBOLS, NIFTY_MIDCAP_150_SYMBOLS } from '../groww.js';

export function getSymbolTier(symbol: string): 'NIFTY50' | 'NIFTY100' | 'NIFTY500' {
  if (NIFTY50_SYMBOLS.includes(symbol)) return 'NIFTY50';
  if (NIFTY500_EXTRA_SYMBOLS.includes(symbol)) return 'NIFTY500';
  // Midcap 150 symbols that are not in Nifty 100 or Nifty 500 Extra use NIFTY500 tier
  // (12 bps slippage — midcap spreads are similar to Nifty 500 extra symbols).
  if (NIFTY_MIDCAP_150_SYMBOLS.includes(symbol)) return 'NIFTY500';
  return 'NIFTY100';
}
