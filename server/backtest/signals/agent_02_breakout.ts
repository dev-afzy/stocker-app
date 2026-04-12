/**
 * agent_02_breakout — Breakout Chaser
 * Pure function: no DB access, no side effects.
 *
 * Candle window needed: 30 daily candles minimum (plus 28 candle RSI warm-up)
 * Params (v3): consolidationDays (5), consolidationPct (0.06), breakoutVolumeMultiplier (1.8),
 *              maxEntryChase (0.008), minRR (2.5), maxRSI (60)
 */

import type { Signal, IBacktestCandle } from './types.js';
import { computeRSI } from './types.js';

export function detectSignal(
  candles: IBacktestCandle[],
  params: Record<string, unknown>
): Signal | null {
  if (candles.length < 30) return null;

  const consolidationDays = (params['consolidationDays'] as number) ?? 5;
  const consolidationPct = (params['consolidationPct'] as number) ?? 0.06;
  const breakoutVolumeMultiplier =
    (params['breakoutVolumeMultiplier'] as number) ?? 1.8;
  const maxEntryChase = (params['maxEntryChase'] as number) ?? 0.008;
  const minRR = (params['minRR'] as number) ?? 2.5;
  const maxRSI = (params['maxRSI'] as number) ?? 60;

  const today = candles[candles.length - 1];

  // Step 1: Identify tight consolidation base (last consolidationDays candles, excluding today)
  const basePeriod = candles.slice(
    -(consolidationDays + 1),
    -1
  );
  if (basePeriod.length < consolidationDays) return null;

  const baseHigh = Math.max(...basePeriod.map((c) => c.high ?? 0));
  const baseLow = Math.min(...basePeriod.map((c) => c.low ?? Infinity));
  const baseRange = baseHigh > 0 ? (baseHigh - baseLow) / baseHigh : 0;

  // Step 2: Base must be tight
  if (baseRange > consolidationPct) return null;

  // Step 3: Today must break above the base high
  const pivot = baseHigh;
  if ((today.close ?? 0) <= pivot) return null;

  // Step 4: Entry must be within maxEntryChase of pivot (not too extended)
  const chaseDistance = ((today.close ?? 0) - pivot) / pivot;
  if (chaseDistance > maxEntryChase) return null;

  // Step 5: Volume confirmation
  const avgVol20 =
    candles.slice(-21, -1).reduce((s, c) => s + (c.volume ?? 0), 0) / 20;
  if ((today.volume ?? 0) < breakoutVolumeMultiplier * avgVol20) return null;

  // Step 6: RSI warm-up check + overbought rejection
  const closes = candles.map((c) => c.close ?? 0);
  const rsi = computeRSI(closes, 14);
  if (rsi === null) return null;
  // Reject breakouts that are already overbought — these tend to be exhaustion moves
  if (rsi > maxRSI) return null;

  // Step 7: Compute entry, stop, targets
  const entryPrice = today.close ?? 0;
  const stopLoss = baseLow;
  const risk = entryPrice - stopLoss;
  if (risk <= 0) return null;

  // Cap stop distance at 4.5% of entry — if base is too wide, risk is too large
  const stopDistancePct = risk / entryPrice;
  if (stopDistancePct > 0.045) return null;

  const target1 = entryPrice + risk * minRR;
  const target2 = entryPrice + risk * minRR * 1.5;

  if ((target1 - entryPrice) / risk < minRR) return null;

  return {
    symbol: today.symbol,
    entryPrice,
    stopLoss,
    target1,
    target2,
    setup:
      'Breakout from ' +
      consolidationDays +
      '-day base (' +
      (baseRange * 100).toFixed(1) +
      '% range), volume ' +
      ((today.volume ?? 0) / avgVol20).toFixed(1) +
      'x avg, RSI=' +
      rsi.toFixed(0),
    confidence: 0.68,
  };
}
