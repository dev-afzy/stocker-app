/**
 * Shared trading constants used by both backtest runner and live dailyRunner.
 *
 * Extracted from server/backtest/runner.ts per sprint contract (Item 1 shared code extraction).
 */

// Total simulated capital base. Position sizing, heat, and risk calculations
// are all expressed as fractions of this value.
export const CAPITAL_BASE = 1_000_000; // Rs 10,00,000

// Maximum fraction of CAPITAL_BASE that can be simultaneously at risk across
// all open positions. Prevents catastrophic drawdown on correlated failures.
export const MAX_PORTFOLIO_HEAT = 0.06; // 6%

// Maximum fraction of CAPITAL_BASE risked on any single trade (stop-distance method).
export const MAX_RISK_PER_TRADE = 0.01; // 1%
