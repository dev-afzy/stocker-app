/**
 * Shared types and indicator utilities for backtest signal detectors.
 * All signal detectors are pure functions — no DB access, no side effects.
 */

import type { IBacktestCandle } from '../../models/BacktestCandle.js';

// ---------------------------------------------------------------------------
// Signal interface — returned by every signal detector
// ---------------------------------------------------------------------------

export interface Signal {
  symbol: string;
  entryPrice: number;
  stopLoss: number;
  target1: number;
  target2: number;
  setup: string;
  confidence: number; // 0–1
}

// Re-export for convenience
export type { IBacktestCandle };

// ---------------------------------------------------------------------------
// RSI — Wilder's SMMA (canonical)
// Returns null if fewer than 2×period candles are available (warm-up enforcement).
// ---------------------------------------------------------------------------

export function computeRSI(closes: number[], period = 14): number | null {
  if (closes.length < period * 2) return null;

  const gains: number[] = [];
  const losses: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) {
      gains.push(diff);
      losses.push(0);
    } else {
      gains.push(0);
      losses.push(Math.abs(diff));
    }
  }

  // Seed with simple mean for first period
  let avgGain =
    gains.slice(0, period).reduce((s, v) => s + v, 0) / period;
  let avgLoss =
    losses.slice(0, period).reduce((s, v) => s + v, 0) / period;

  // Wilder's SMMA: α = 1/period
  for (let i = period; i < gains.length; i++) {
    avgGain = (avgGain * (period - 1) + gains[i]) / period;
    avgLoss = (avgLoss * (period - 1) + losses[i]) / period;
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

// ---------------------------------------------------------------------------
// ATR — Wilder's SMMA on true range
// Returns NaN if fewer than period+1 candles available.
// ---------------------------------------------------------------------------

export function computeATR(candles: IBacktestCandle[], period = 14): number {
  if (candles.length < period + 1) return NaN;

  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const tr = Math.max(
      (candles[i].high ?? 0) - (candles[i].low ?? 0),
      Math.abs((candles[i].high ?? 0) - (candles[i - 1].close ?? 0)),
      Math.abs((candles[i].low ?? 0) - (candles[i - 1].close ?? 0))
    );
    trs.push(tr);
  }

  // Seed with simple mean for first period
  let atr = trs.slice(0, period).reduce((s, v) => s + v, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return atr;
}

// ---------------------------------------------------------------------------
// EMA — standard exponential moving average (for trailing stop)
// Returns array of EMA values, same length as closes (first period-1 are NaN).
// ---------------------------------------------------------------------------

export function computeEMAArray(closes: number[], period: number): number[] {
  const result: number[] = new Array(closes.length).fill(NaN);
  if (closes.length < period) return result;

  const k = 2 / (period + 1);
  // Seed with SMA of first period values
  const seed =
    closes.slice(0, period).reduce((s, v) => s + v, 0) / period;
  result[period - 1] = seed;

  for (let i = period; i < closes.length; i++) {
    result[i] = closes[i] * k + result[i - 1] * (1 - k);
  }
  return result;
}

/**
 * Returns the last EMA value (single scalar), or NaN if insufficient data.
 * Used by the trailing-stop check in the runner.
 */
export function computeEMA(closes: number[], period: number): number {
  const arr = computeEMAArray(closes, period);
  return arr[arr.length - 1] ?? NaN;
}

// ---------------------------------------------------------------------------
// SMA — simple moving average (single scalar, last period values)
// Returns NaN if insufficient data.
// ---------------------------------------------------------------------------

export function computeSMA(values: number[], period: number): number {
  if (values.length < period) return NaN;
  const slice = values.slice(-period);
  return slice.reduce((s, v) => s + v, 0) / period;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}
