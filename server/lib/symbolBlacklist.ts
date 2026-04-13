/**
 * SYMBOL_BLACKLIST — globally blacklisted symbols derived from backtest analysis.
 *
 * These stocks consistently lose across all agents due to structural reasons.
 * Shared by both the backtest runner and the live dailyRunner.
 *
 * Extracted from server/backtest/runner.ts per sprint contract (Item 1 shared code extraction).
 */

export const SYMBOL_BLACKLIST = new Set([
  'INDUSINDBK', // 85 trades, 29% win, -₹1.57L — private bank, governance/gap risk
  'VBL',        // 61 trades, 21% win, -₹1.30L — FMCG, slow-moving, false breakouts
  'DLF',        // 72 trades, 13% win, -₹1.10L — real estate, event-driven volatility
  'NHPC',       // 42 trades, 12% win, -₹0.77L — PSU utility, policy-driven, no clean patterns
  'DMART',      // 83 trades, 20% win, -₹0.87L — retail, illiquid breakouts
  'BRITANNIA',  // 77 trades, 42% win, -₹0.98L — FMCG, flat trends, no momentum
  'DIVISLAB',   // 71 trades, 23% win, -₹0.70L — pharma, choppy after news
  'HDFCLIFE',   // 66 trades, 20% win, -₹0.71L — insurance, range-bound
  'GODREJPROP', // 64 trades, 33% win, -₹0.70L — real estate, same issue as DLF
  'CONCOR',     // 29 trades, 28% win, -₹0.69L — logistics, slow trend + big stops
  // Financial sector — gap-down prone on RBI/regulatory/governance news
  'AXISBANK',   // 64 trades, 33% win, -₹66.1 pnl — private bank, regulatory gap risk
  'KOTAKBANK',  // 64 trades, 44% win, -₹6.5 pnl  — private bank, governance/gap risk
  'SBIN',       // 15 trades,  7% win, -₹32.8 pnl  — PSU bank, policy-driven gaps
  'ICICIBANK',  // 56 trades, 59% win, -₹9.8 pnl   — private bank, wins but negative P&L overall
  // Wave 2 blacklist — confirmed by 2026-04-11 full report analysis
  'RECLTD',     // 61 trades, 25% win, -₹0.90L — PSU NBFC, policy-driven, range-bound
  'AMBUJACEM',  // 70 trades, 26% win, -₹0.87L — cement, commodity noise, no momentum
  'CANBK',      // 61 trades, 33% win, -₹0.80L + 23 gap events avg -8.35% — PSU bank, gap-down prone
  'TORNTPHARM', // 84 trades, 35% win, -₹0.72L — pharma, news-driven, choppy
  'ESCORTS',    // 10 gap events, avg -11.70% per gap — highest gap severity in system
  'WIPRO',      // 15 gap events, avg -9.88% per gap — IT services, earnings gap risk
]);
