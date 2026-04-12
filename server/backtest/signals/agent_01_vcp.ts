/**
 * agent_01_vcp — VCP Momentum Hunter
 * Pure function: no DB access, no side effects.
 * Returns Signal or null.
 *
 * Candle window needed: 60 daily candles minimum (plus 28 candle RSI warm-up)
 * Params: consolidationPct, volumeMultiplier, minContractions, rsiEntryMax, minRR
 */

import type { Signal, IBacktestCandle } from './types.js';
import { computeRSI, computeSMA } from './types.js';

export function detectSignal(
  candles: IBacktestCandle[],
  params: Record<string, unknown>
): Signal | null {
  // Need at least 61 candles: 60 for the VCP structure + today for the breakout check
  if (candles.length < 61) return null;

  const consolidationPct = (params['consolidationPct'] as number) ?? 0.07;
  const volumeMultiplier = (params['volumeMultiplier'] as number) ?? 1.5;
  const minContractions = (params['minContractions'] as number) ?? 2;
  const rsiEntryMax = (params['rsiEntryMax'] as number) ?? 65;
  const minRR = (params['minRR'] as number) ?? 2.0;

  const today = candles[candles.length - 1];
  // Exclude today from the lookback so the pivot is computed from prior candles only.
  // Without this, today ends up in lastWindow → pivot ≥ today.high ≥ today.close
  // → breakout condition is always false (the original bug).
  const lookback = candles.slice(-61, -1);

  // Step 1: Find the highest high in the lookback
  let overallHigh = -Infinity;
  let overallHighIdx = 0;
  for (let i = 0; i < lookback.length; i++) {
    const h = lookback[i].high ?? 0;
    if (h > overallHigh) {
      overallHigh = h;
      overallHighIdx = i;
    }
  }

  // Step 2: Get candles after the overall high
  const postHighCandles = lookback.slice(overallHighIdx + 1);
  if (postHighCandles.length < 10) return null;

  // Step 3: Divide post-high candles into windows of ~10 days each (at least 3 windows)
  const windowSize = Math.floor(postHighCandles.length / 3);
  if (windowSize < 3) return null;

  const contractions: Array<{ range: number; avgVol: number }> = [];
  for (let i = 0; i < 3; i++) {
    const window = postHighCandles.slice(i * windowSize, (i + 1) * windowSize);
    const highs = window.map((c) => c.high ?? 0);
    const lows = window.map((c) => c.low ?? 0);
    const maxH = Math.max(...highs);
    const minL = Math.min(...lows);
    const range = maxH > 0 ? (maxH - minL) / maxH : 0;
    const avgVol =
      window.reduce((s, c) => s + (c.volume ?? 0), 0) / window.length;
    contractions.push({ range, avgVol });
  }

  // Step 4: Verify contracting ranges AND volumes
  let validContractions = 0;
  for (let i = 1; i < contractions.length; i++) {
    if (contractions[i].range < contractions[i - 1].range) validContractions++;
    if (contractions[i].avgVol < contractions[i - 1].avgVol) validContractions++;
  }

  if (validContractions < minContractions) return null;

  // Step 5: Check today's candle is a breakout
  const lastWindow = postHighCandles.slice(-windowSize);
  const pivot = Math.max(...lastWindow.map((c) => c.high ?? 0));

  if ((today.close ?? 0) <= pivot) return null;

  // Step 6: Volume confirmation
  const avgVol20 =
    candles.slice(-20).reduce((s, c) => s + (c.volume ?? 0), 0) / 20;
  if ((today.volume ?? 0) < volumeMultiplier * avgVol20) return null;

  // Step 7: RSI check (warm-up enforced by computeRSI returning null)
  const closes = candles.map((c) => c.close ?? 0);
  const rsi = computeRSI(closes, 14);
  if (rsi === null) return null;
  if (rsi > rsiEntryMax) return null;

  // Step 8: Check consolidation depth — total pullback from overallHigh must not be too deep
  const lowestInPattern = Math.min(...postHighCandles.map((c) => c.low ?? 0));
  const pullbackPct = (overallHigh - lowestInPattern) / overallHigh;
  if (pullbackPct > consolidationPct * 3) return null;

  // Step 8a: Must be above 50 DMA (Minervini trend template)
  const sma50closes = candles.slice(-51, -1).map((c) => c.close ?? 0);
  if (sma50closes.length >= 50) {
    const sma50 = computeSMA(sma50closes, 50);
    if (!isNaN(sma50) && (today.close ?? 0) < sma50) return null;
  }

  // Step 9: Compute entry, stop, targets
  const entryPrice = today.close ?? 0;
  const stopLoss = Math.min(...lastWindow.map((c) => c.low ?? 0));
  const risk = entryPrice - stopLoss;
  if (risk <= 0) return null;

  const target1 = entryPrice + risk * minRR;
  const target2 = entryPrice + risk * minRR * 1.5;

  // Verify R:R — formula per AC31
  if ((target1 - entryPrice) / risk < minRR) return null;

  return {
    symbol: today.symbol,
    entryPrice,
    stopLoss,
    target1,
    target2,
    setup:
      'VCP breakout with ' +
      validContractions +
      ' contractions, volume ' +
      ((today.volume ?? 0) / avgVol20).toFixed(1) +
      'x avg',
    confidence: 0.72,
  };
}
