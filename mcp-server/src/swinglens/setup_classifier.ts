// ── Swing setup classifier — detects the 4 reliable Indian market setups ──────
// Setups (in priority order): VCP > Breakout > Bull Flag > Pullback to EMA
// Each detector returns null if the setup is not present or R:R < 1.5.
// The screener applies the final R:R ≥ 2.0 gate.

import type { Candle } from "../stocklens/types.js"
import { ema, atr, supportResistance } from "../stocklens/indicators.js"
import type { SwingSetup } from "./types.js"

// ── Shared helpers ────────────────────────────────────────────────────────────

function avg(arr: number[]): number {
  return arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : 0
}

function lastClose(candles: Candle[]): number {
  return candles[candles.length - 1].close
}

function avgVolume(candles: Candle[], n = 20): number {
  return avg(candles.slice(-n).map(c => c.volume))
}

// ── 1. Breakout from Consolidation ───────────────────────────────────────────
// Tight range 5–15 days (range width < 8%), volume declining during range,
// then price breaks above range high on volume ≥ 1.5× the 20-day average.

function detectBreakout(candles: Candle[]): SwingSetup | null {
  if (candles.length < 35) return null

  const current = lastClose(candles)
  const closes = candles.map(c => c.close)
  const ema20 = ema(closes, 20)
  const currentEma20 = ema20[ema20.length - 1]

  // Must be above 20 EMA — not in a deep downtrend
  if (current < currentEma20 * 0.94) return null

  // Consolidation window: 14 candles ending 1 candle ago
  const consol = candles.slice(-15, -1)
  const rangeHigh = Math.max(...consol.map(c => c.high))
  const rangeLow  = Math.min(...consol.map(c => c.low))
  const rangeWidth = (rangeHigh - rangeLow) / rangeHigh

  // Tight range required (< 8%)
  if (rangeWidth > 0.08) return null

  // Price must be at or above the range high (entering/in the breakout)
  if (current < rangeHigh * 0.99) return null

  const avgVol20 = avgVolume(candles, 21)
  const breakoutCandle = candles[candles.length - 1]
  const volRatio = avgVol20 > 0 ? breakoutCandle.volume / avgVol20 : 1
  const volConfirmed = volRatio >= 1.5

  // Healthy consolidation: volume declining during the range
  const consolVol = avg(consol.map(c => c.volume))
  const volContraction = consolVol < avgVol20 * 0.9

  const rangeHeight = rangeHigh - rangeLow
  const entry    = parseFloat((rangeHigh * 1.005).toFixed(2))
  const stopLoss = parseFloat((rangeLow  * 0.99).toFixed(2))
  const target1  = parseFloat((entry + rangeHeight).toFixed(2))
  const target2  = parseFloat((entry + rangeHeight * 2).toFixed(2))
  const risk     = entry - stopLoss
  const rr       = risk > 0 ? parseFloat(((target1 - entry) / risk).toFixed(2)) : 0

  if (rr < 1.5) return null

  const confidence = Math.min(1,
    0.55
    + (volConfirmed   ? 0.20 : 0)
    + (volContraction ? 0.10 : 0)
    + (rangeWidth < 0.05 ? 0.10 : 0)  // extra for very tight range
    - (rangeWidth > 0.07 ? 0.05 : 0)
  )

  return {
    type: "BREAKOUT",
    entryPrice: entry, stopLoss, target1, target2,
    riskReward: rr, confidence, volumeConfirmation: volConfirmed,
    notes: `Breakout above ${(rangeWidth * 100).toFixed(1)}%-wide consolidation (₹${rangeLow.toFixed(0)}–₹${rangeHigh.toFixed(0)}). `
      + (volConfirmed ? `Volume ${volRatio.toFixed(1)}× avg — confirmed. ` : `Volume ${volRatio.toFixed(1)}× avg — watch for retest. `)
      + (volContraction ? "Volume dried up during range — healthy base." : ""),
  }
}

// ── 2. Pullback to Rising EMA ─────────────────────────────────────────────────
// Stock in confirmed uptrend (above 50 EMA, 50 EMA > 200 EMA). Recent pullback
// touched 20 or 50 EMA on declining volume. Price now recovering.

function detectPullbackToEMA(candles: Candle[]): SwingSetup | null {
  if (candles.length < 60) return null

  const closes = candles.map(c => c.close)
  const ema20Arr = ema(closes, 20)
  const ema50Arr = ema(closes, 50)
  const ema200Arr = closes.length >= 200 ? ema(closes, 200) : null

  const ema20  = ema20Arr[ema20Arr.length - 1]
  const ema50  = ema50Arr[ema50Arr.length - 1]
  const ema200 = ema200Arr ? ema200Arr[ema200Arr.length - 1] : null
  const current = closes[closes.length - 1]

  // Uptrend: above 50 EMA, and 50 EMA above 200 EMA (or no 200 available)
  if (current < ema50) return null
  if (ema200 && ema50 < ema200 * 0.98) return null

  // Look for the pullback low in last 15 candles
  const window = candles.slice(-15)
  const lowInWindow = Math.min(...window.map(c => c.low))
  const lowIdx = window.findIndex(c => c.low === lowInWindow)

  // The low must have touched 20 EMA or 50 EMA (within 3%)
  const touchedEma20 = lowInWindow >= ema20 * 0.97 && lowInWindow <= ema20 * 1.03
  const touchedEma50 = lowInWindow >= ema50 * 0.97 && lowInWindow <= ema50 * 1.03

  if (!touchedEma20 && !touchedEma50) return null

  // Low must not be the last candle — we need a recovery
  if (lowIdx >= window.length - 1) return null

  // Current price must be clearly above the pullback low
  if (current <= lowInWindow * 1.01) return null

  // Volume: pullback on lower volume than the preceding trend
  const preTrendVol = avgVolume(candles.slice(0, -15), 20)
  const pullbackVol = avg(window.slice(0, lowIdx + 1).map(c => c.volume))
  const volDried = pullbackVol < preTrendVol * 0.85

  const testedEma  = touchedEma20 ? ema20 : ema50
  const emaName    = touchedEma20 ? "20 EMA" : "50 EMA"
  const { resistance } = supportResistance(candles, current)

  const entry    = parseFloat((current * 1.005).toFixed(2))
  const stopLoss = parseFloat((testedEma * 0.98).toFixed(2))
  const target1  = resistance > entry * 1.02 ? parseFloat(resistance.toFixed(2)) : parseFloat((entry * 1.08).toFixed(2))
  const target2  = parseFloat((target1 + (target1 - entry) * 0.5).toFixed(2))
  const risk     = entry - stopLoss
  const rr       = risk > 0 ? parseFloat(((target1 - entry) / risk).toFixed(2)) : 0

  if (rr < 1.5) return null

  const confidence = Math.min(1,
    0.55
    + (volDried ? 0.15 : 0)
    + (touchedEma20 && touchedEma50 ? 0.10 : 0)
    + (ema200 && current > ema200 ? 0.10 : 0)
    + (current > ema20 ? 0.05 : 0)
  )

  return {
    type: "PULLBACK_TO_EMA",
    entryPrice: entry, stopLoss, target1, target2,
    riskReward: rr, confidence, volumeConfirmation: volDried,
    notes: `Pullback to ${emaName} (₹${testedEma.toFixed(2)}) in confirmed uptrend. `
      + (volDried ? "Volume dried up on pullback — healthy correction. " : "Monitor for volume to dry up. ")
      + (ema200 && current > ema200 ? "Above 200 DMA — long-term trend intact." : ""),
  }
}

// ── 3. Bull Flag ──────────────────────────────────────────────────────────────
// Sharp up-move (pole ≥ 8% in 3–8 days), then shallow sideways/lower
// consolidation (flag) on declining volume retracing < 50% of the pole.

function detectBullFlag(candles: Candle[]): SwingSetup | null {
  if (candles.length < 35) return null

  // Find the pole: best 3–8 day window with gain ≥ 8% in last 35 candles
  let poleStart = -1, poleEnd = -1, poleGain = 0

  for (let ws = 3; ws <= 8; ws++) {
    for (let i = candles.length - 30; i < candles.length - ws - 4; i++) {
      const gain = (candles[i + ws].close - candles[i].close) / candles[i].close
      if (gain > poleGain) { poleGain = gain; poleStart = i; poleEnd = i + ws }
    }
  }

  if (poleGain < 0.08 || poleStart === -1) return null

  const poleSlice  = candles.slice(poleStart, poleEnd + 1)
  const poleTop    = Math.max(...poleSlice.map(c => c.high))
  const poleBottom = Math.min(...poleSlice.map(c => c.low))
  const poleHeight = poleTop - poleBottom
  const poleVol    = avg(poleSlice.map(c => c.volume))

  // Flag period: candles after the pole, must be 3–20 candles
  const flagCandles = candles.slice(poleEnd + 1)
  if (flagCandles.length < 3 || flagCandles.length > 20) return null

  const flagHigh = Math.max(...flagCandles.map(c => c.high))
  const flagLow  = Math.min(...flagCandles.map(c => c.low))

  // Flag must not retrace more than 50% of the pole
  if (flagLow < poleTop - poleHeight * 0.5) return null

  // Flag volume must be lower than pole volume
  const flagVol = avg(flagCandles.map(c => c.volume))
  const volContracted = flagVol < poleVol * 0.75

  // Price should still be inside the flag (not already broken out)
  const current = lastClose(candles)
  if (current > flagHigh * 1.02) return null

  const entry    = parseFloat((flagHigh * 1.005).toFixed(2))
  const stopLoss = parseFloat((flagLow  * 0.99).toFixed(2))
  const target1  = parseFloat((entry + poleHeight).toFixed(2))
  const target2  = parseFloat((entry + poleHeight * 1.5).toFixed(2))
  const risk     = entry - stopLoss
  const rr       = risk > 0 ? parseFloat(((target1 - entry) / risk).toFixed(2)) : 0

  if (rr < 1.5) return null

  const confidence = Math.min(1,
    0.55
    + (volContracted ? 0.20 : 0)
    + (poleGain > 0.12 ? 0.10 : 0)
    + (flagCandles.length >= 5 ? 0.05 : 0)
    + (flagLow > poleTop - poleHeight * 0.35 ? 0.05 : 0)  // shallow retrace bonus
  )

  return {
    type: "BULL_FLAG",
    entryPrice: entry, stopLoss, target1, target2,
    riskReward: rr, confidence, volumeConfirmation: volContracted,
    notes: `Bull flag: pole +${(poleGain * 100).toFixed(1)}% (₹${poleHeight.toFixed(0)} height) followed by ${flagCandles.length}-day flag. `
      + (volContracted ? `Volume contracted to ${((flagVol / poleVol) * 100).toFixed(0)}% of pole volume — textbook. ` : "Monitor for volume contraction. ")
      + `Retrace ${(((poleTop - flagLow) / poleHeight) * 100).toFixed(0)}% of pole.`,
  }
}

// ── 4. VCP — Volatility Contraction Pattern ───────────────────────────────────
// Three successive price range contractions over ~60 candles, each with lower
// volume. Price is in the tightest final contraction, near the pivot.

function detectVCP(candles: Candle[]): SwingSetup | null {
  if (candles.length < 65) return null

  const closes = candles.map(c => c.close)

  // Must be in long-term uptrend (above 200 EMA)
  if (closes.length < 200) return null
  const ema200Arr = ema(closes, 200)
  const ema200 = ema200Arr[ema200Arr.length - 1]
  if (closes[closes.length - 1] < ema200 * 0.97) return null

  // 3 segments of 20 candles each (oldest → newest)
  const seg1 = candles.slice(-60, -40)
  const seg2 = candles.slice(-40, -20)
  const seg3 = candles.slice(-20)

  const rangeOf = (s: Candle[]) => Math.max(...s.map(c => c.high)) - Math.min(...s.map(c => c.low))
  const volOf   = (s: Candle[]) => avg(s.map(c => c.volume))

  const r1 = rangeOf(seg1), r2 = rangeOf(seg2), r3 = rangeOf(seg3)
  const v1 = volOf(seg1),   v2 = volOf(seg2),   v3 = volOf(seg3)

  // Ranges must contract by at least 15% each step
  if (!(r1 > r2 * 1.15 && r2 > r3 * 1.15)) return null

  const volContracting = v1 > v2 && v2 > v3

  // Price in the upper half of the final contraction (near the pivot)
  const seg3High = Math.max(...seg3.map(c => c.high))
  const seg3Low  = Math.min(...seg3.map(c => c.low))
  const current  = closes[closes.length - 1]
  const posInSeg3 = seg3High > seg3Low ? (current - seg3Low) / (seg3High - seg3Low) : 0.5

  if (posInSeg3 < 0.5) return null

  const entry    = parseFloat((seg3High * 1.005).toFixed(2))  // pivot breakout
  const stopLoss = parseFloat((seg3Low  * 0.99).toFixed(2))
  const target1  = parseFloat((entry * 1.12).toFixed(2))      // typical VCP move 10–15%
  const target2  = parseFloat((entry * 1.20).toFixed(2))
  const risk     = entry - stopLoss
  const rr       = risk > 0 ? parseFloat(((target1 - entry) / risk).toFixed(2)) : 0

  if (rr < 1.5) return null

  const confidence = Math.min(1,
    0.60
    + (volContracting ? 0.20 : 0)
    + (posInSeg3 > 0.80 ? 0.10 : 0)
    + (r3 / r1 < 0.4   ? 0.05 : 0)  // very tight final base
  )

  return {
    type: "VCP",
    entryPrice: entry, stopLoss, target1, target2,
    riskReward: rr, confidence, volumeConfirmation: volContracting,
    notes: `VCP: 3 contracting bases ₹${r1.toFixed(0)} → ₹${r2.toFixed(0)} → ₹${r3.toFixed(0)} (${((r3 / r1) * 100).toFixed(0)}% of original range). `
      + (volContracting ? "Volume contracting — supply exhausting. " : "Volume pattern mixed. ")
      + `Price at ${(posInSeg3 * 100).toFixed(0)}% of final contraction. Pivot at ₹${seg3High.toFixed(2)}.`,
  }
}

// ── Liquidity filter ──────────────────────────────────────────────────────────

export function checkLiquidity(candles: Candle[]): { passes: boolean; avgTurnoverCr: number } {
  const avgVol = avgVolume(candles, 20)
  const price  = lastClose(candles)
  const turnoverCr = (avgVol * price) / 1e7
  return { passes: turnoverCr >= 5, avgTurnoverCr: parseFloat(turnoverCr.toFixed(2)) }
}

// ── Main classifier (VCP > Breakout > Flag > Pullback) ───────────────────────

export function classifySwingSetup(candles: Candle[]): SwingSetup {
  const vcp      = detectVCP(candles)
  if (vcp)      return vcp

  const breakout = detectBreakout(candles)
  if (breakout)  return breakout

  const flag     = detectBullFlag(candles)
  if (flag)      return flag

  const pullback = detectPullbackToEMA(candles)
  if (pullback)  return pullback

  return {
    type: "NONE",
    entryPrice: 0, stopLoss: 0, target1: 0, target2: 0,
    riskReward: 0, confidence: 0, volumeConfirmation: false,
    notes: "No recognisable swing setup in current price action.",
  }
}
