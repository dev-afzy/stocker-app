/**
 * Metric computation for the backtest runner.
 * Computes raw metrics, equity curves, and delegates adjusted metrics
 * to computeAdjustedMetrics (extracted from backtestRuns route).
 */

import type { IOrder } from '../models/Order.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RawMetrics {
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  profitFactor: number;
  maxDrawdown: number;
  sharpeRatio: number;
  avgHoldDays: number;
  avgRR: number;
  avgWinPct: number;
  avgLossPct: number;
  maxConsecutiveLosses: number;
}

export interface AdjustedMetrics {
  winRate: number;
  profitFactor: number;
  maxDrawdown?: number;
  sharpeRatio?: number;
  avgHoldDays?: number;
  avgRR?: number;
}

export interface EquityPoint {
  date: Date;
  cumulativePnlPct: number;
}

export interface CompoundedPoint {
  date: Date;
  portfolioValue: number;
}

// ---------------------------------------------------------------------------
// computeRawMetrics
// ---------------------------------------------------------------------------

export function computeRawMetrics(
  orders: IOrder[],
  equityCurve: EquityPoint[]
): RawMetrics {
  const totalTrades = orders.length;
  if (totalTrades === 0) {
    return {
      totalTrades: 0,
      wins: 0,
      losses: 0,
      winRate: 0,
      profitFactor: 0,
      maxDrawdown: 0,
      sharpeRatio: 0,
      avgHoldDays: 0,
      avgRR: 0,
      avgWinPct: 0,
      avgLossPct: 0,
      maxConsecutiveLosses: 0,
    };
  }

  const wins = orders.filter((o) => (o.pnlPct ?? 0) > 0).length;
  const losses = totalTrades - wins;
  const winRate = (wins / totalTrades) * 100;

  const grossWins = orders
    .filter((o) => (o.pnlPct ?? 0) > 0)
    .reduce((s, o) => s + (o.pnlPct ?? 0), 0);
  const grossLosses = Math.abs(
    orders
      .filter((o) => (o.pnlPct ?? 0) <= 0)
      .reduce((s, o) => s + (o.pnlPct ?? 0), 0)
  );

  let profitFactor = 0;
  if (grossLosses > 0) profitFactor = grossWins / grossLosses;
  else if (grossWins > 0) profitFactor = Infinity;

  const holdDays = orders.map((o) => o.holdingDays ?? 0);
  const avgHoldDays =
    holdDays.length > 0
      ? holdDays.reduce((s, v) => s + v, 0) / holdDays.length
      : 0;

  const winPcts = orders
    .filter((o) => (o.pnlPct ?? 0) > 0)
    .map((o) => o.pnlPct ?? 0);
  const lossPcts = orders
    .filter((o) => (o.pnlPct ?? 0) <= 0)
    .map((o) => Math.abs(o.pnlPct ?? 0));

  const avgWinPct =
    winPcts.length > 0
      ? winPcts.reduce((s, v) => s + v, 0) / winPcts.length
      : 0;
  const avgLossPct =
    lossPcts.length > 0
      ? lossPcts.reduce((s, v) => s + v, 0) / lossPcts.length
      : 0;

  // Average R:R
  const rrValues = orders
    .map((o) => {
      const entry = o.effectiveEntryPrice ?? 0;
      const stop = o.stopLoss ?? 0;
      if (entry <= 0 || stop <= 0 || entry <= stop) return 0;
      const riskPct = ((entry - stop) / entry) * 100;
      return riskPct > 0 ? Math.abs(o.pnlPct ?? 0) / riskPct : 0;
    })
    .filter((v) => v > 0);
  const avgRR =
    rrValues.length > 0
      ? rrValues.reduce((s, v) => s + v, 0) / rrValues.length
      : 0;

  // Max consecutive losses — sorted by exitDate
  const sortedOrders = [...orders].sort((a, b) => {
    const da = a.exitDate?.getTime() ?? 0;
    const db = b.exitDate?.getTime() ?? 0;
    return da - db;
  });
  let maxConsecutiveLosses = 0;
  let currentStreak = 0;
  for (const o of sortedOrders) {
    if ((o.pnlPct ?? 0) <= 0) {
      currentStreak++;
      if (currentStreak > maxConsecutiveLosses)
        maxConsecutiveLosses = currentStreak;
    } else {
      currentStreak = 0;
    }
  }

  const maxDrawdown = computeMaxDrawdown(equityCurve);
  const sharpeRatio = computeSharpeRatio(equityCurve);

  return {
    totalTrades,
    wins,
    losses,
    winRate,
    profitFactor,
    maxDrawdown,
    sharpeRatio,
    avgHoldDays,
    avgRR,
    avgWinPct,
    avgLossPct,
    maxConsecutiveLosses,
  };
}

// ---------------------------------------------------------------------------
// computeAdjustedMetrics — same formula as backtestRuns.ts route
// Extracted here per AC37 so runner can call it directly.
// ---------------------------------------------------------------------------

export function computeAdjustedMetrics(
  raw: {
    winRate?: number;
    profitFactor?: number;
    maxDrawdown?: number;
    sharpeRatio?: number;
    avgHoldDays?: number;
    avgRR?: number;
    avgWinPct?: number;
    avgLossPct?: number;
  },
  haircutPct: number
): AdjustedMetrics {
  const rawWinRate = raw.winRate ?? 0;
  const adjustedWinRate = rawWinRate * (1 - haircutPct / 100);

  let adjustedProfitFactor = 0;
  const avgWin = raw.avgWinPct ?? 0;
  const avgLoss = raw.avgLossPct ?? 0;
  if (avgLoss > 0) {
    const winFraction = adjustedWinRate / 100;
    const lossFraction = 1 - winFraction;
    if (lossFraction > 0) {
      adjustedProfitFactor = (winFraction * avgWin) / (lossFraction * avgLoss);
    }
  }

  return {
    winRate: adjustedWinRate,
    profitFactor: adjustedProfitFactor,
    maxDrawdown: raw.maxDrawdown,
    sharpeRatio: raw.sharpeRatio,
    avgHoldDays: raw.avgHoldDays,
    avgRR: raw.avgRR,
  };
}

// ---------------------------------------------------------------------------
// computeMaxDrawdown
// Max peak-to-trough decline on cumulative PnL equity curve, as a percentage.
// ---------------------------------------------------------------------------

export function computeMaxDrawdown(equityCurve: EquityPoint[]): number {
  let peak = 0;
  let maxDD = 0;
  for (const point of equityCurve) {
    if (point.cumulativePnlPct > peak) peak = point.cumulativePnlPct;
    const drawdown = peak - point.cumulativePnlPct;
    if (drawdown > maxDD) maxDD = drawdown;
  }
  return maxDD;
}

// ---------------------------------------------------------------------------
// computeSharpeRatio
// Annualised Sharpe: (meanReturn - riskFreeDaily) / stdDev * sqrt(252)
// riskFreeDaily = 6.5% / 252 (India)
// ---------------------------------------------------------------------------

export function computeSharpeRatio(equityCurve: EquityPoint[]): number {
  if (equityCurve.length < 2) return 0;

  const dailyReturns: number[] = [];
  for (let i = 1; i < equityCurve.length; i++) {
    dailyReturns.push(
      equityCurve[i].cumulativePnlPct - equityCurve[i - 1].cumulativePnlPct
    );
  }

  const riskFreeDaily = 0.065 / 252;
  const n = dailyReturns.length;
  const meanReturn = dailyReturns.reduce((s, v) => s + v, 0) / n;

  const variance =
    dailyReturns.reduce((s, v) => s + Math.pow(v - meanReturn, 2), 0) / n;
  const stdDev = Math.sqrt(variance);

  if (stdDev === 0) return 0;
  return ((meanReturn - riskFreeDaily) / stdDev) * Math.sqrt(252);
}

// ---------------------------------------------------------------------------
// generateSurvivorshipNote — exported so runner can use it
// ---------------------------------------------------------------------------

export function generateSurvivorshipNote(universe?: 'NIFTY100' | 'NIFTY500'): string {
  const base =
    'Backtest results are subject to survivorship bias. Only stocks that existed ' +
    'and were liquid during the test period are included. Past performance does ' +
    'not guarantee future results.';
  if (universe === 'NIFTY500') {
    return (
      base +
      ' NIFTY 500 membership is applied retrospectively using the current constituent list — ' +
      'this introduces additional look-ahead bias beyond the standard Nifty 100 caveat: ' +
      'stocks that failed and were removed from the index are not included in the backtest universe.'
    );
  }
  return base;
}
