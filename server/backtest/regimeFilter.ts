/**
 * Market regime detection for the backtest runner.
 *
 * Runs sequentially before all agent signal detection on each trading day.
 *
 * 5-state regime model (priority order):
 *   1. HIGH_VOL    — vixProxy > 0.022 (ATR(14)/close as VIX proxy)
 *   2. BEAR        — close < SMA(200)
 *   3. CORRECTION  — close < SMA(50) && close >= SMA(200)
 *   4. RANGE_BOUND — advance/decline ratio < 0.4
 *   5. BULL        — default
 *
 * Agent activation matrix:
 *   | Regime      | VCP | Breakout | Oversold | Range | Gap |
 *   |-------------|-----|----------|----------|-------|-----|
 *   | BULL        |  Y  |    Y     |    N     |   N   |  Y  |
 *   | RANGE_BOUND |  N  |    N     |    Y     |   Y*  |  Y  |
 *   | CORRECTION  |  N  |    N     |    Y     |   N   |  N  |
 *   | BEAR        |  N  |    N     |    N     |   N   |  N  |
 *   | HIGH_VOL    |  N  |    N     |    Y     |   N   |  N  |
 *
 *   * agent_11_range active in RANGE_BOUND only — thresholds loosened in v4.
 *
 * Position size multiplier by regime:
 *   BULL: 1.0, RANGE_BOUND: 0.75, CORRECTION: 0.5, BEAR/HIGH_VOL: 0
 */

import type { IBacktestCandle } from '../models/BacktestCandle.js';
import { computeATR, computeSMA } from './signals/types.js';

export type Regime =
  | 'BULL'
  | 'RANGE_BOUND'
  | 'CORRECTION'
  | 'BEAR'
  | 'HIGH_VOL';

export interface RegimeResult {
  regime: Regime;
  positionSizeMultiplier: number;
}

/**
 * Detect the market regime for a given date.
 *
 * @param niftyCandles - All Nifty index candles sorted oldest-first.
 *                       Must contain at least candles up to `date`.
 * @param date         - The trading date being evaluated.
 * @param universeCandles - Optional: map of symbol -> sorted candles, used for
 *                          advance/decline proxy when nifty candles alone are
 *                          insufficient.
 */
export function detectRegime(
  niftyCandles: IBacktestCandle[],
  date: Date,
  universeCandles?: Map<string, IBacktestCandle[]>
): Regime {
  // Get all nifty candles up to and including this date
  const dateTs = date.getTime();
  const history = niftyCandles.filter((c) => c.date.getTime() <= dateTs);

  if (history.length < 15) {
    // Not enough data — default to BULL (conservative: don't suppress signals)
    return 'BULL';
  }

  const today = history[history.length - 1];
  const todayClose = today.close ?? 0;

  // ── Priority 1: HIGH_VOL — vixProxy > 0.022 ──────────────────────────
  // Need at least 15 candles for ATR(14)
  const atr = computeATR(history, 14);
  const vixProxy = todayClose > 0 && !isNaN(atr) ? atr / todayClose : 0;
  if (vixProxy > 0.022) return 'HIGH_VOL';

  // ── Priority 2: BEAR — close < SMA(200) ───────────────────────────────
  const closes = history.map((c) => c.close ?? 0);
  const sma200 = computeSMA(closes, 200);
  if (!isNaN(sma200) && todayClose < sma200) return 'BEAR';

  // ── Priority 3: CORRECTION — close < SMA(50) && close >= SMA(200) ────
  // Need at least 50 candles for SMA(50). If < 50, skip correction check.
  if (closes.length >= 50) {
    const sma50 = computeSMA(closes, 50);
    if (!isNaN(sma50) && todayClose < sma50) return 'CORRECTION';
  }

  // ── Priority 4: RANGE_BOUND — advance/decline ratio < 0.4 ────────────
  // Proxy: count universe stocks where today's close > yesterday's close
  if (universeCandles && universeCandles.size > 0) {
    let advances = 0;
    let total = 0;

    for (const [, candles] of universeCandles) {
      const todayIdx = candles.findIndex(
        (c) => c.date.getTime() === dateTs
      );
      if (todayIdx <= 0) continue; // no prev candle
      const todayC = candles[todayIdx];
      const prevC = candles[todayIdx - 1];
      if (!todayC || !prevC) continue;
      total++;
      if ((todayC.close ?? 0) > (prevC.close ?? 0)) advances++;
    }

    if (total >= 20) {
      const adRatio = advances / total;
      if (adRatio < 0.4) return 'RANGE_BOUND';
    }
  }

  return 'BULL';
}

/**
 * Returns the position size multiplier for a given regime.
 * BULL: 1.0, RANGE_BOUND: 0.75, CORRECTION: 0.5, BEAR/HIGH_VOL: 0
 */
export function getPositionSizeMultiplier(regime: Regime): number {
  switch (regime) {
    case 'BULL':
      return 1.0;
    case 'RANGE_BOUND':
      return 0.75;
    case 'CORRECTION':
      return 0.5;
    case 'BEAR':
    case 'HIGH_VOL':
      return 0;
  }
}

/**
 * Returns true if the given agent should produce signals under the current regime.
 *
 * Agent activation matrix:
 *   BULL        → VCP + Breakout
 *   RANGE_BOUND → Oversold + Range
 *   CORRECTION  → Oversold only
 *   HIGH_VOL    → Oversold only
 *   BEAR        → none
 */
export function isAgentActiveUnderRegime(
  agentId: string,
  regime: Regime
): boolean {
  // agent_06_cash is always active (measures opportunity cost)
  if (agentId === 'agent_06_cash') return true;

  switch (regime) {
    case 'BULL':
      return (
        agentId === 'agent_01_vcp' ||
        agentId === 'agent_02_breakout' ||
        agentId === 'agent_03_trend_rider' ||
        agentId === 'agent_12_gap'
      );
    case 'RANGE_BOUND':
      return agentId === 'agent_07_oversold' || agentId === 'agent_11_range' || agentId === 'agent_12_gap';
    case 'CORRECTION':
      return agentId === 'agent_07_oversold';
    case 'HIGH_VOL':
      return agentId === 'agent_07_oversold';
    case 'BEAR':
      return false;
  }
}
