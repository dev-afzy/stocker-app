/**
 * agent_11_range — Range Trader
 * Pure function: no DB access, no side effects.
 *
 * Candle window needed: 60 daily candles minimum
 * Params (v4): minZoneTouches (3), maxStopDistance (0.025), targetProfitPct (0.06),
 *              minRR (2.0), zoneTolerance (0.020), minZoneAgeDays (5), minLastTouchGap (2),
 *              minVolumeMultiplier (1.3), maxRSIAtSupport (50)
 */

import type { Signal, IBacktestCandle } from './types.js';
import { computeRSI } from './types.js';

export function detectSignal(
  candles: IBacktestCandle[],
  params: Record<string, unknown>
): Signal | null {
  if (candles.length < 61) return null;

  const minZoneTouches = (params['minZoneTouches'] as number) ?? 3;
  const maxStopDistance = (params['maxStopDistance'] as number) ?? 0.025;
  const targetProfitPct = (params['targetProfitPct'] as number) ?? 0.06;
  const minRR = (params['minRR'] as number) ?? 2.0;
  const zoneTolerance = (params['zoneTolerance'] as number) ?? 0.020;
  const minZoneAgeDays = (params['minZoneAgeDays'] as number) ?? 5;
  const minLastTouchGap = (params['minLastTouchGap'] as number) ?? 2;
  const minVolumeMultiplier = (params['minVolumeMultiplier'] as number) ?? 1.3;
  const maxRSIAtSupport = (params['maxRSIAtSupport'] as number) ?? 50;

  const today = candles[candles.length - 1];
  // Exclude today from lookback so today's close doesn't inflate its own zone's touch count.
  const lookback = candles.slice(-61, -1);

  // Step 1: Cluster closes into zones — tolerance is param-driven (default 1.5%)
  // IMPORTANT: We need to track original candle indices for zone-age calculation.
  const indexedCloses = lookback.map((c, i) => ({ close: c.close ?? 0, idx: i }));
  indexedCloses.sort((a, b) => a.close - b.close);

  interface Zone {
    level: number;
    touches: number;
    prices: number[];
    indices: number[]; // original lookback indices for age calculation
  }

  const zones: Zone[] = [];
  let currentZone: Zone = {
    level: indexedCloses[0].close,
    touches: 1,
    prices: [indexedCloses[0].close],
    indices: [indexedCloses[0].idx],
  };

  for (let i = 1; i < indexedCloses.length; i++) {
    if (
      Math.abs(indexedCloses[i].close - currentZone.level) / currentZone.level <=
      zoneTolerance
    ) {
      currentZone.touches++;
      currentZone.prices.push(indexedCloses[i].close);
      currentZone.indices.push(indexedCloses[i].idx);
      currentZone.level =
        currentZone.prices.reduce((s, v) => s + v, 0) /
        currentZone.prices.length;
    } else {
      if (currentZone.touches >= minZoneTouches) {
        zones.push(currentZone);
      }
      currentZone = {
        level: indexedCloses[i].close,
        touches: 1,
        prices: [indexedCloses[i].close],
        indices: [indexedCloses[i].idx],
      };
    }
  }
  // Don't forget last zone
  if (currentZone.touches >= minZoneTouches) {
    zones.push(currentZone);
  }

  if (zones.length < 2) return null; // need at least support + resistance

  const todayClose = today.close ?? 0;
  const lookbackLen = lookback.length; // 60

  // Step 2: Filter zones by quality — zone age and last-touch gap
  const qualityZones = zones.filter((z) => {
    const minIdx = Math.min(...z.indices);
    const maxIdx = Math.max(...z.indices);
    // Zone must span at least minZoneAgeDays (formed over time, not clustered)
    const zoneSpan = maxIdx - minIdx;
    if (zoneSpan < minZoneAgeDays) return false;
    // Last touch of this zone must be at least minLastTouchGap candles ago (not yesterday)
    const lastTouch = maxIdx;
    if (lookbackLen - 1 - lastTouch < minLastTouchGap) return false;
    return true;
  });

  if (qualityZones.length < 2) return null;

  // Step 3: Find nearest support (below today's close) and resistance (above)
  const supportZones = qualityZones.filter((z) => z.level < todayClose);
  const resistanceZones = qualityZones.filter((z) => z.level > todayClose);

  if (supportZones.length === 0 || resistanceZones.length === 0) return null;

  const bestSupport = supportZones[supportZones.length - 1]; // highest support below
  const support = bestSupport.level;
  const resistance = resistanceZones[0].level; // lowest resistance above

  // Step 4: Today's close must be near support (within 2.0% above, or not below by more than 0.5%)
  const distanceFromSupport = (todayClose - support) / support;
  if (distanceFromSupport > 0.020 || distanceFromSupport < -0.005) return null;

  // Step 4a: Volume confirmation at support touch
  // Today's volume must be >= minVolumeMultiplier × 20-day average volume.
  // Excludes today from the average window (use lookback last 20 candles).
  const volWindow20 = lookback.slice(-20);
  const avgVolume20 =
    volWindow20.reduce((s, c) => s + (c.volume ?? 0), 0) / volWindow20.length;
  const todayVolume = today.volume ?? 0;
  // Skip conservatively if volume data unavailable
  if (avgVolume20 <= 0 || todayVolume <= 0) return null;
  if (todayVolume < minVolumeMultiplier * avgVolume20) return null;

  // Step 4b: RSI(14) at support touch must be below maxRSIAtSupport (default 50)
  // Ensures stock is in pullback/oversold territory, not extended upward.
  const allCloses = candles.map((c) => c.close ?? 0);
  const rsiAtSupport = computeRSI(allCloses, 14);
  if (rsiAtSupport === null) return null;
  if (rsiAtSupport >= maxRSIAtSupport) return null;

  // Step 5: Range must be wide enough for targetProfitPct
  const rangeSize = (resistance - support) / support;
  if (rangeSize < targetProfitPct) return null;

  // Step 6: Compute entry, stop, targets
  const entryPrice = todayClose;
  const stopLoss = support * (1 - maxStopDistance); // 2.5% below support
  const risk = entryPrice - stopLoss;
  if (risk <= 0) return null;

  const target1 = entryPrice * (1 + targetProfitPct); // 6% above entry
  const target2 = resistance; // full range target

  const actualRR = (target1 - entryPrice) / risk;
  if (actualRR < minRR) return null;

  return {
    symbol: today.symbol,
    entryPrice,
    stopLoss,
    target1,
    target2,
    setup:
      'Range trade: support=' +
      support.toFixed(2) +
      ' (' +
      bestSupport.touches +
      ' touches, span ' +
      (Math.max(...bestSupport.indices) - Math.min(...bestSupport.indices)) +
      'd), resistance=' +
      resistance.toFixed(2) +
      ', range=' +
      (rangeSize * 100).toFixed(1) +
      '%, vol=' +
      (todayVolume / avgVolume20).toFixed(1) +
      'x avg, RSI=' +
      rsiAtSupport.toFixed(1),
    confidence: 0.65,
  };
}
