/**
 * universes.ts — Shared symbol universe lists.
 *
 * Single source of truth for NIFTY100 and MIDCAP150 symbol arrays,
 * re-exported from groww.ts so both the backtest runner and the live
 * candle fetch pipeline use the identical lists.
 *
 * NOTE: Do NOT remove the originals from groww.ts yet — groww.ts is
 * the authoritative source. This file re-exports them for convenience.
 * In a future sprint, groww.ts can import from here instead.
 */

export { NIFTY100_SYMBOLS, NIFTY_MIDCAP_150_ALL_SYMBOLS as MIDCAP150_SYMBOLS } from '../groww.js';
import { NIFTY100_SYMBOLS, NIFTY_MIDCAP_150_ALL_SYMBOLS } from '../groww.js';

/**
 * Union of NIFTY100 and MIDCAP150 symbols, deduplicated.
 * ~250 symbols total (some symbols appear in both lists).
 */
export const ALL_UNIVERSE_SYMBOLS: string[] = [
  ...new Set([...NIFTY100_SYMBOLS, ...NIFTY_MIDCAP_150_ALL_SYMBOLS]),
];
