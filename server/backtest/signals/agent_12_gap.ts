/**
 * agent_12_gap — Gap Analysis Agent
 * Trades two types of gaps in Indian equity markets:
 *   BREAKAWAY — gap above multi-week resistance on high volume
 *   CONTINUATION — uptrend stock gaps up (post-results / news)
 *
 * Candle window needed: 45 candles minimum
 * Params: minGapPct (0.02), breakawayVolumeMultiplier (2.0), continuationVolumeMultiplier (1.5),
 *         minRR (2.0), maxPriorRunup (0.30), rsiMax (75)
 */

import type { Signal, IBacktestCandle } from './types.js';
import { computeRSI, computeSMA } from './types.js';

export function detectSignal(
  candles: IBacktestCandle[],
  params: Record<string, unknown>
): Signal | null {
  if (candles.length < 45) return null;

  const minGapPct = (params['minGapPct'] as number) ?? 0.02;
  const breakawayVolMultiplier = (params['breakawayVolumeMultiplier'] as number) ?? 2.0;
  const continuationVolMultiplier = (params['continuationVolumeMultiplier'] as number) ?? 1.5;
  const minRR = (params['minRR'] as number) ?? 2.0;
  const maxPriorRunup = (params['maxPriorRunup'] as number) ?? 0.30;

  const today = candles[candles.length - 1];
  const yesterday = candles[candles.length - 2];

  const todayOpen = today.open ?? 0;
  const todayClose = today.close ?? 0;
  const prevClose = yesterday.close ?? 0;
  if (prevClose <= 0 || todayOpen <= 0) return null;

  // Step 1: Compute gap — only upward gaps >= minGapPct
  const gapPct = (todayOpen - prevClose) / prevClose;
  if (gapPct < minGapPct) return null;

  // Step 2: Gap must hold — close must be at or above open (buyers sustained the move)
  if (todayClose < todayOpen * 0.99) return null;

  // Step 3: Volume spike check — compute 20-day avg volume from the prior 20 candles (no today)
  const lookback = candles.slice(-21, -1);
  const avgVol20 = lookback.reduce((s, c) => s + (c.volume ?? 0), 0) / lookback.length;
  const todayVol = today.volume ?? 0;

  // Step 4: Resistance check for BREAKAWAY — highest high in prior 20 days (excluding today)
  const priorHighs = lookback.map(c => c.high ?? 0);
  const resistance20d = Math.max(...priorHighs);

  // Step 5: Prior runup check — reject exhaustion gaps
  // 20-day return before today's gap (lookback[0] is the oldest candle in the 20d window)
  const priorRunup = lookback.length >= 20
    ? ((prevClose - (lookback[0].close ?? prevClose)) / (lookback[0].close ?? prevClose))
    : 0;
  if (priorRunup > maxPriorRunup) return null;

  // Step 6: RSI — reject if overbought
  const closes = candles.map(c => c.close ?? 0);
  const rsi = computeRSI(closes, 14);
  if (rsi === null) return null;
  const rsiMax = (params['rsiMax'] as number) ?? 75;
  if (rsi > rsiMax) return null;

  // Step 7: Classify the gap
  let gapType: 'BREAKAWAY' | 'CONTINUATION' | null = null;

  // BREAKAWAY: opens above the 20d resistance AND has very high volume
  if (todayOpen > resistance20d && todayVol >= breakawayVolMultiplier * avgVol20) {
    gapType = 'BREAKAWAY';
  }

  // CONTINUATION: in uptrend (prevClose > SMA20) AND decent volume
  // (used when not a breakaway but still a clean upward gap)
  if (!gapType) {
    const sma20closes = candles.slice(-21, -1).map(c => c.close ?? 0);
    const sma20 = computeSMA(sma20closes, 20);
    const inUptrend = !isNaN(sma20) && prevClose > sma20;
    if (inUptrend && todayVol >= continuationVolMultiplier * avgVol20) {
      gapType = 'CONTINUATION';
    }
  }

  if (!gapType) return null;

  // Step 8: Entry, stop, targets
  // Stop: below the gap fill level (yesterday's close) or 1.5% below today's open — whichever is tighter.
  // If the gap fills, the thesis is broken.
  const gapFillLevel = prevClose;
  const stopLoss = Math.min(todayOpen * 0.985, gapFillLevel * 0.995);
  const entryPrice = todayClose;
  const risk = entryPrice - stopLoss;
  if (risk <= 0) return null;

  // Stop must be within 6% of entry to cap position risk
  if (risk / entryPrice > 0.06) return null;

  const target1 = entryPrice + risk * minRR;
  const target2 = entryPrice + risk * minRR * 2.0;

  return {
    symbol: today.symbol,
    entryPrice,
    stopLoss,
    target1,
    target2,
    setup: `${gapType} gap: +${(gapPct * 100).toFixed(1)}%, volume ${avgVol20 > 0 ? (todayVol / avgVol20).toFixed(1) : 'n/a'}x avg, RSI=${rsi.toFixed(0)}`,
    confidence: gapType === 'BREAKAWAY' ? 0.72 : 0.65,
  };
}
