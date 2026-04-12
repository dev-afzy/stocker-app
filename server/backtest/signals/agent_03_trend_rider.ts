/**
 * agent_03_trend_rider — Trend Rider
 * Pure function: no DB access, no side effects.
 *
 * Strategy: Pullback to rising 20 EMA in a confirmed uptrend.
 *
 * Candle window needed: 210 daily candles minimum
 *   (200 EMA warmup = 200 candles + 10 buffer)
 *
 * Params:
 *   ema20Period (20), ema50Period (50), ema200Period (200),
 *   minFitScore (60), minRR (2.0), maxRSI (65), minRSI (40),
 *   emaProximityPct (0.02), emaHoldPct (0.99), emaSlopeLookback (5),
 *   minVolumePct (0.8), positionSizePct (0.12), minRSRank (60)
 */

import type { Signal, IBacktestCandle } from './types.js';
import { computeEMAArray, computeRSI, computeATR } from './types.js';

export function detectSignal(
  candles: IBacktestCandle[],
  params: Record<string, unknown>
): Signal | null {
  // Minimum candles: 200 EMA warmup + buffer
  if (candles.length < 210) return null;

  // ── Extract params ──────────────────────────────────────────────────────
  const ema20Period = (params['ema20Period'] as number) ?? 20;
  const ema50Period = (params['ema50Period'] as number) ?? 50;
  const ema200Period = (params['ema200Period'] as number) ?? 200;
  const minFitScore = (params['minFitScore'] as number) ?? 60;
  const minRR = (params['minRR'] as number) ?? 2.0;
  const maxRSI = (params['maxRSI'] as number) ?? 65;
  const minRSI = (params['minRSI'] as number) ?? 40;
  const emaProximityPct = (params['emaProximityPct'] as number) ?? 0.02;
  const emaHoldPct = (params['emaHoldPct'] as number) ?? 0.99;
  const emaSlopeLookback = (params['emaSlopeLookback'] as number) ?? 5;
  const minVolumePct = (params['minVolumePct'] as number) ?? 0.8;
  const stopAtrMultiplier = (params['stopAtrMultiplier'] as number) ?? 1.0;

  const today = candles[candles.length - 1];
  const todayClose = today.close ?? 0;
  const todayOpen = today.open ?? 0;
  const todayLow = today.low ?? 0;
  const todayHigh = today.high ?? 0;
  const todayVolume = today.volume ?? 0;

  if (todayClose <= 0) return null;

  // ── Compute EMA arrays over the full candle history ─────────────────────
  const closes = candles.map((c) => c.close ?? 0);

  const ema20Arr = computeEMAArray(closes, ema20Period);
  const ema50Arr = computeEMAArray(closes, ema50Period);
  const ema200Arr = computeEMAArray(closes, ema200Period);

  const lastIdx = closes.length - 1;
  const ema20Today = ema20Arr[lastIdx];
  const ema50Today = ema50Arr[lastIdx];
  const ema200Today = ema200Arr[lastIdx];

  // All three EMAs must be valid (non-NaN) before we can proceed
  if (isNaN(ema20Today) || isNaN(ema50Today) || isNaN(ema200Today)) return null;

  // ── Trend confirmation: uptrend structure ───────────────────────────────

  // 20 EMA above 50 EMA
  if (ema20Today <= ema50Today) return null;

  // Close above 50 EMA (price has not broken down through the trend)
  if (todayClose < ema50Today) return null;

  // 20 EMA slope check: today's EMA20 must be above its value emaSlopeLookback days ago
  const slopeIdx = lastIdx - emaSlopeLookback;
  if (slopeIdx < 0) return null;
  const ema20SlopeDaysAgo = ema20Arr[slopeIdx];
  if (isNaN(ema20SlopeDaysAgo)) return null;
  if (ema20Today <= ema20SlopeDaysAgo) return null;

  // ── Pullback condition: touched EMA but did not break it ────────────────

  // Today's low came within emaProximityPct (2%) of EMA20 (touched or near-touched)
  if (todayLow > ema20Today * (1 + emaProximityPct)) return null;

  // Close held above emaHoldPct (99%) of EMA20 (did not close far below)
  if (todayClose < ema20Today * emaHoldPct) return null;

  // Green candle: close > open (held EMA and recovered intraday)
  if (todayClose <= todayOpen) return null;

  // ── Volume condition ─────────────────────────────────────────────────────

  // Average volume over last 20 candles (excluding today to avoid lookahead)
  const vol20 = candles.slice(-21, -1).map((c) => c.volume ?? 0);
  const avgVolume20 = vol20.length > 0
    ? vol20.reduce((s, v) => s + v, 0) / vol20.length
    : 0;

  if (avgVolume20 <= 0) return null;
  if (todayVolume < minVolumePct * avgVolume20) return null;

  // ── RSI condition: healthy pullback zone ────────────────────────────────

  const rsi = computeRSI(closes, 14);
  if (rsi === null) return null;
  if (rsi < minRSI || rsi > maxRSI) return null;

  // ── Fit score ───────────────────────────────────────────────────────────

  let fitScore = 0;

  // EMA slope strong: EMA20 today > EMA20 10 days ago (+20)
  const slope10Idx = lastIdx - 10;
  if (slope10Idx >= 0 && !isNaN(ema20Arr[slope10Idx])) {
    if (ema20Today > ema20Arr[slope10Idx]) fitScore += 20;
  }

  // RSI in 45-55 sweet spot (+15)
  if (rsi >= 45 && rsi <= 55) fitScore += 15;

  // Volume >= 1x avg on the pullback candle (+15)
  if (todayVolume >= avgVolume20) fitScore += 15;

  // Close in upper half of today's day range (+15)
  const dayRange = todayHigh - todayLow;
  if (dayRange > 0 && todayClose >= todayLow + dayRange * 0.5) fitScore += 15;

  // Stock above 200 EMA (+20)
  if (todayClose > ema200Today) fitScore += 20;

  // Prior swing high clearance room — use highest high in last 20 candles vs today's close (+15)
  // If there is at least 3% headroom above today's close to the recent swing high, reward it
  const last20Highs = candles.slice(-21, -1).map((c) => c.high ?? 0);
  const recentSwingHigh = last20Highs.length > 0 ? Math.max(...last20Highs) : 0;
  if (recentSwingHigh > 0) {
    const clearanceRoom = (recentSwingHigh - todayClose) / todayClose;
    // Positive clearance means room to run before hitting prior resistance
    if (clearanceRoom > 0.03) fitScore += 15;
  }

  if (fitScore < minFitScore) return null;

  // ── Entry, stop loss, targets ───────────────────────────────────────────

  const entryPrice = todayClose;

  // ATR-based stop: below EMA20 by stopAtrMultiplier × ATR14
  // This makes 1R a meaningful move and prevents hairline stops on EMA wicks
  const atr14 = computeATR(candles, 14);
  if (atr14 <= 0) return null;
  const stopLoss = ema20Today - stopAtrMultiplier * atr14;
  const stopDistance = entryPrice - stopLoss;

  if (stopDistance <= 0) return null;

  // R:R check
  const target1 = entryPrice + 1.5 * stopDistance;
  const target2 = entryPrice + 2.5 * stopDistance;

  // ── Build setup description ─────────────────────────────────────────────

  const setupDescription =
    'Pullback to rising EMA20 (' +
    ema20Today.toFixed(2) +
    '). EMA20>EMA50, close above 50 EMA. RSI=' +
    rsi.toFixed(0) +
    ', vol=' +
    (todayVolume / avgVolume20).toFixed(1) +
    'x avg, ATR14=' +
    atr14.toFixed(2) +
    ', fitScore=' +
    fitScore;

  return {
    symbol: today.symbol,
    entryPrice,
    stopLoss,
    target1,
    target2,
    setup: setupDescription,
    confidence: Math.min(0.55 + fitScore / 200, 0.85),
  };
}
