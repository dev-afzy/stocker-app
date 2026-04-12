/**
 * Slippage utility.
 *
 * MASTER.md mandates: flat 5 basis points (0.05%) for all stocks.
 * Always call applySlippage() before creating an Order document.
 * Always use effectiveEntryPrice for P&L — never raw entryPrice.
 */
const DEFAULT_SLIPPAGE_BPS = 5;
function getSlippageRate() {
    const envBps = process.env.SLIPPAGE_BPS;
    const bps = envBps ? parseInt(envBps, 10) : DEFAULT_SLIPPAGE_BPS;
    return bps / 10000; // 5 bps = 0.0005
}
/**
 * Apply slippage to an entry price.
 * direction: 'BUY' adds slippage (worse fill), 'SELL' subtracts.
 */
export function applySlippage(entryPrice, direction = 'BUY') {
    const rate = getSlippageRate();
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
export function computePnl(effectiveEntry, exitPrice) {
    const rate = getSlippageRate();
    const effectiveExit = parseFloat((exitPrice * (1 - rate)).toFixed(2));
    const pnlPct = ((effectiveExit - effectiveEntry) / effectiveEntry) * 100;
    return { effectiveExit, pnlPct };
}
