/**
 * Slippage utility.
 *
 * MASTER.md mandates: flat 5 basis points (0.05%) for live orders.
 * Backtest uses tier-aware slippage per sprint contract:
 *   Nifty 50 stocks:       3 bps  (0.03%)
 *   Nifty 51-100 stocks:  7.5 bps (0.075%)
 *
 * Always call applySlippage() before creating an Order document.
 * Always use effectiveEntryPrice for P&L — never raw entryPrice.
 */

const DEFAULT_SLIPPAGE_BPS = 5;
const NIFTY50_SLIPPAGE_BPS = 3;    // 0.03%
const NIFTY100_SLIPPAGE_BPS = 7.5; // 0.075%
const NIFTY500_SLIPPAGE_BPS = 12;  // 0.12% — midcap/smallcap wider spreads

function getSlippageRate(tier?: 'NIFTY50' | 'NIFTY100' | 'NIFTY500'): number {
  if (tier === 'NIFTY50') return NIFTY50_SLIPPAGE_BPS / 10000;
  if (tier === 'NIFTY100') return NIFTY100_SLIPPAGE_BPS / 10000;
  if (tier === 'NIFTY500') return NIFTY500_SLIPPAGE_BPS / 10000;
  // Live orders: env var override or default 5 bps
  const envBps = process.env.SLIPPAGE_BPS;
  const bps = envBps ? parseInt(envBps, 10) : DEFAULT_SLIPPAGE_BPS;
  return bps / 10000;
}

export interface SlippageResult {
  effectiveEntryPrice: number;
  slippageApplied: number;
}

/**
 * Apply slippage to an entry/exit price.
 * direction: 'BUY' adds slippage (worse fill), 'SELL' subtracts.
 * tier (optional): 'NIFTY50' | 'NIFTY100' | 'NIFTY500' — uses backtest tier-aware rates.
 *                  Omit for live orders (uses env var / default 5 bps).
 */
export function applySlippage(
  entryPrice: number,
  direction: 'BUY' | 'SELL' = 'BUY',
  tier?: 'NIFTY50' | 'NIFTY100' | 'NIFTY500'
): SlippageResult {
  const rate = getSlippageRate(tier);
  const multiplier = direction === 'BUY' ? 1 + rate : 1 - rate;
  return {
    effectiveEntryPrice: parseFloat((entryPrice * multiplier).toFixed(2)),
    slippageApplied: rate,
  };
}

/**
 * Compute P&L percentage using effective entry price.
 * Exit also incurs slippage (selling at a worse price).
 */
export function computePnl(
  effectiveEntry: number,
  exitPrice: number
): { effectiveExit: number; pnlPct: number } {
  const rate = getSlippageRate();
  const effectiveExit = parseFloat((exitPrice * (1 - rate)).toFixed(2));
  const pnlPct = ((effectiveExit - effectiveEntry) / effectiveEntry) * 100;
  return { effectiveExit, pnlPct };
}
