/**
 * agent_07_oversold — Oversold Bouncer
 * Pure function: no DB access, no side effects.
 *
 * Candle window needed: 31 daily candles minimum (30 for setup-day checks + 1 confirmation day)
 * Params (v4): maxRSI (35), minVolumeMultiplier (1.5), maxSupportDistance (0.03),
 *              minRR (2.0), stopDistancePct (0.03), minSupportTouches (1),
 *              minHammerRatio (0.35)
 * symbolTier: 'NIFTY50' | 'NIFTY100' — controls RSI threshold
 *
 * Two-day pattern:
 *   Setup day   (yesterday) — oversold RSI, volume spike, near support, hammer candle,
 *                             support touches, higher-lows structure.
 *   Confirmation day (today) — green candle (close > open), close > setup-day close,
 *                              RSI turning up (today RSI > yesterday RSI).
 *   Entry is at today's close; execution is at next day's open (runner handles this).
 */

import type { Signal, IBacktestCandle } from './types.js';
import { computeRSI, computeATR, computeSMA } from './types.js';

export function detectSignal(
  candles: IBacktestCandle[],
  params: Record<string, unknown>,
  symbolTier: 'NIFTY50' | 'NIFTY100' | 'NIFTY500' = 'NIFTY100'
): Signal | null {
  // Need at least 31 candles: 30 for setup-day lookback + 1 confirmation day
  if (candles.length < 31) return null;

  const maxRSIParam = (params['maxRSI'] as number) ?? 35;
  const minVolumeMultiplier = (params['minVolumeMultiplier'] as number) ?? 1.2; // Fix 2d: was 1.5
  const maxSupportDistance = (params['maxSupportDistance'] as number) ?? 0.05; // Fix 2c: was 0.03
  const minRR = (params['minRR'] as number) ?? 2.0;
  const stopDistancePct = (params['stopDistancePct'] as number) ?? 0.03;
  // minSupportTouches param read retained for backward compat but gate removed (Fix 2b)
  const minHammerRatio = (params['minHammerRatio'] as number) ?? 0.35;

  // today = confirmation candle candidate; yesterday = setup day candidate
  const today = candles[candles.length - 1];
  const yesterday = candles[candles.length - 2];

  // ---------------------------------------------------------------------------
  // Fix 2a: 200 DMA structural trend filter — reject falling-knife setups
  // Compute 200-day SMA of closes using all candles up to and including yesterday.
  // If the setup day's close is below the 200 DMA, skip — structural downtrend.
  // Requires at least 201 candles. If fewer available, bypass this filter.
  // ---------------------------------------------------------------------------
  const closesUpTo200 = candles.slice(0, candles.length - 1).map((c) => c.close ?? 0);
  if (closesUpTo200.length >= 201) {
    const sma200 = computeSMA(closesUpTo200, 200);
    if (!isNaN(sma200) && (yesterday.close ?? 0) < sma200) return null;
  }

  // ---------------------------------------------------------------------------
  // Setup day checks (applied to yesterday)
  // ---------------------------------------------------------------------------

  // Step 0b: Higher lows structure — last swing low must be higher than prior swing low
  // Use the window ending at yesterday (exclude today from structure check).
  const swingWindow = candles.slice(-42, -2); // 40-candle window ending at yesterday
  const swingLows: number[] = [];
  for (let i = 1; i < swingWindow.length - 1; i++) {
    const prev = swingWindow[i - 1].low ?? Infinity;
    const curr = swingWindow[i].low ?? Infinity;
    const next = swingWindow[i + 1].low ?? Infinity;
    if (curr < prev && curr < next) swingLows.push(curr);
  }
  // Need at least 3 swing lows with confirmed lower-low before rejecting as a falling knife.
  if (swingLows.length >= 3 && swingLows[swingLows.length - 1] <= swingLows[swingLows.length - 2]) {
    return null; // lower low = falling knife, not a bounce candidate
  }

  // Step 1: Setup day RSI must be below oversold threshold
  // Compute RSI using closes up to and including yesterday.
  const closesUpToYesterday = candles.slice(0, candles.length - 1).map((c) => c.close ?? 0);
  const setupRSI = computeRSI(closesUpToYesterday, 14);
  if (setupRSI === null) return null;

  // Nifty 50 stocks: use maxRSI param (default 30)
  // Nifty 100 non-Nifty50 stocks: use maxRSI - 5 (default 25)
  const oversoldThreshold = symbolTier === 'NIFTY50' ? maxRSIParam : maxRSIParam - 5;
  if (setupRSI >= oversoldThreshold) return null;

  // Step 2: Volume spike on setup day
  // 20-day average excluding setup day itself (candles[-22] to candles[-2])
  const volWindow = candles.slice(-22, -2); // 20 candles before yesterday
  const avgVol20 = volWindow.reduce((s, c) => s + (c.volume ?? 0), 0) / volWindow.length;
  if ((yesterday.volume ?? 0) < minVolumeMultiplier * avgVol20) return null;

  // Step 3: Setup day price near major support (lowest close in prior 20 candles)
  const support = Math.min(...volWindow.map((c) => c.close ?? Infinity));
  const distanceFromSupport = Math.abs((yesterday.close ?? 0) - support) / support;
  if (distanceFromSupport > maxSupportDistance) return null;

  // Step 3a: Hammer-like candle on setup day
  const setupOpen = yesterday.open ?? 0;
  const setupClose = yesterday.close ?? 0;
  const setupHigh = yesterday.high ?? 0;
  const setupLow = yesterday.low ?? 0;
  const setupRange = setupHigh - setupLow;
  if (setupRange <= 0) return null;
  const setupLowerWick = Math.min(setupOpen, setupClose) - setupLow;
  if (setupLowerWick / setupRange < minHammerRatio) return null;

  // Step 3b: Count support touches for setup description string.
  // Fix 2b: removed the minSupportTouches gate — a fresh support level is still valid.
  let supportTouches = 0;
  let lastTouchIdx = -10;
  const supportTolerance = 0.01;
  for (let i = 0; i < volWindow.length; i++) {
    const c = volWindow[i].close ?? 0;
    if (Math.abs(c - support) / support <= supportTolerance && i - lastTouchIdx >= 3) {
      supportTouches++;
      lastTouchIdx = i;
    }
  }

  // ---------------------------------------------------------------------------
  // Confirmation day checks (applied to today)
  // ---------------------------------------------------------------------------

  // Compute today's RSI using all closes up to and including today
  const allCloses = candles.map((c) => c.close ?? 0);
  const confirmRSI = computeRSI(allCloses, 14);
  if (confirmRSI === null) return null;

  const todayOpen = today.open ?? 0;
  const todayClose = today.close ?? 0;
  const yesterdayClose = yesterday.close ?? 0;

  // Condition A: Green candle (close > open)
  if (todayClose <= todayOpen) return null;

  // Condition B: Close higher than setup day's close (price recovering)
  if (todayClose <= yesterdayClose) return null;

  // Condition C: RSI turning up (today RSI > yesterday RSI)
  if (confirmRSI <= setupRSI) return null;

  // ---------------------------------------------------------------------------
  // Compute entry, stop, targets (based on confirmation day = today)
  // ---------------------------------------------------------------------------

  const entryPrice = todayClose;
  // ATR computed on full candle window
  const atr = computeATR(candles, 14);
  const atrStop = !isNaN(atr) ? entryPrice - 1.5 * atr : 0;
  const supportStop = support * (1 - stopDistancePct);
  // Use the wider of ATR-based stop and support-based stop (more room to breathe)
  const stopLoss = Math.min(atrStop, supportStop);
  const risk = entryPrice - stopLoss;
  if (risk <= 0) return null;
  // Don't take trades where risk > 5% (too volatile)
  if (risk / entryPrice > 0.05) return null;

  const target1 = entryPrice + risk * minRR;
  const target2 = entryPrice + risk * minRR * 2.0; // mean-reversion can go further

  if ((target1 - entryPrice) / risk < minRR) return null;

  return {
    symbol: today.symbol,
    entryPrice,
    stopLoss,
    target1,
    target2,
    setup:
      'Oversold bounce (confirmed reversal): setup RSI=' +
      setupRSI.toFixed(1) +
      ', confirm RSI=' +
      confirmRSI.toFixed(1) +
      ', volume ' +
      ((yesterday.volume ?? 0) / avgVol20).toFixed(1) +
      'x avg, support ' +
      support.toFixed(2) +
      ' (' + supportTouches + ' touches)',
    confidence: 0.65,
  };
}
