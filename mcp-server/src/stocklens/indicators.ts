// ── Technical indicator computations ─────────────────────────────────────────
// Pure functions — no LLM, no I/O

import type { Candle } from "./types.js"

// ── EMA ───────────────────────────────────────────────────────────────────────

export function ema(values: number[], period: number): number[] {
  if (values.length < period) return []
  const k = 2 / (period + 1)
  const result: number[] = [values.slice(0, period).reduce((a, b) => a + b) / period]
  for (let i = period; i < values.length; i++) {
    result.push(values[i] * k + result[result.length - 1] * (1 - k))
  }
  return result
}

export function lastEma(values: number[], period: number): number | null {
  const e = ema(values, period)
  return e.length > 0 ? e[e.length - 1] : null
}

// ── RSI ───────────────────────────────────────────────────────────────────────

export function rsi(closes: number[], period = 14): number {
  if (closes.length < period + 1) return 50
  let avgGain = 0, avgLoss = 0
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1]
    if (diff > 0) avgGain += diff; else avgLoss -= diff
  }
  avgGain /= period; avgLoss /= period
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1]
    avgGain = (avgGain * (period - 1) + Math.max(0, diff)) / period
    avgLoss = (avgLoss * (period - 1) + Math.max(0, -diff)) / period
  }
  if (avgLoss === 0) return 100
  return 100 - 100 / (1 + avgGain / avgLoss)
}

// ── MACD ──────────────────────────────────────────────────────────────────────

export function macd(closes: number[]): { macd: number; signal: number; histogram: number; prevHistogram: number } {
  const e12 = ema(closes, 12)
  const e26 = ema(closes, 26)
  if (e26.length < 9) return { macd: 0, signal: 0, histogram: 0, prevHistogram: 0 }
  const macdLine = e26.map((v, i) => e12[i + 14] - v)
  const signalLine = ema(macdLine, 9)
  const hist = signalLine.map((s, i) => macdLine[i + 8] - s)
  return {
    macd: macdLine[macdLine.length - 1] ?? 0,
    signal: signalLine[signalLine.length - 1] ?? 0,
    histogram: hist[hist.length - 1] ?? 0,
    prevHistogram: hist[hist.length - 2] ?? 0,
  }
}

// ── Bollinger Bands ───────────────────────────────────────────────────────────

export function bollingerBands(closes: number[], period = 20, mult = 2): { upper: number; middle: number; lower: number; width: number; position: number } | null {
  if (closes.length < period) return null
  const slice = closes.slice(-period)
  const sma = slice.reduce((a, b) => a + b) / period
  const std = Math.sqrt(slice.map(c => (c - sma) ** 2).reduce((a, b) => a + b) / period)
  const upper = sma + mult * std
  const lower = sma - mult * std
  const current = closes[closes.length - 1]
  const width = (upper - lower) / sma
  const position = upper !== lower ? (current - lower) / (upper - lower) : 0.5
  return { upper, middle: sma, lower, width, position }
}

// ── ATR ───────────────────────────────────────────────────────────────────────

export function atr(candles: Candle[], period = 14): number {
  if (candles.length < period + 1) return 0
  const trs = candles.slice(1).map((c, i) =>
    Math.max(c.high - c.low, Math.abs(c.high - candles[i].close), Math.abs(c.low - candles[i].close))
  )
  let val = trs.slice(0, period).reduce((a, b) => a + b) / period
  for (let i = period; i < trs.length; i++) val = (val * (period - 1) + trs[i]) / period
  return val
}

// ── OBV ───────────────────────────────────────────────────────────────────────

export function obv(candles: Candle[]): number[] {
  const result: number[] = [0]
  for (let i = 1; i < candles.length; i++) {
    const prev = result[result.length - 1]
    if (candles[i].close > candles[i - 1].close) result.push(prev + candles[i].volume)
    else if (candles[i].close < candles[i - 1].close) result.push(prev - candles[i].volume)
    else result.push(prev)
  }
  return result
}

// ── Support / Resistance ──────────────────────────────────────────────────────

export function supportResistance(candles: Candle[], current: number): { support: number; resistance: number } {
  const recent = candles.slice(-40)
  const lows = recent.map(c => c.low).filter(l => l < current * 0.999)
  const highs = recent.map(c => c.high).filter(h => h > current * 1.001)
  return {
    support: lows.length > 0 ? Math.max(...lows) : Math.min(...recent.map(c => c.low)),
    resistance: highs.length > 0 ? Math.min(...highs) : Math.max(...recent.map(c => c.high)),
  }
}

// ── Volume analysis ───────────────────────────────────────────────────────────

export function volumeAnalysis(candles: Candle[]): { ratio: number; upDayAvg: number; downDayAvg: number; obvTrend: "rising" | "falling" | "flat" } {
  const last20 = candles.slice(-20)
  const avgVol = last20.reduce((a, c) => a + c.volume, 0) / 20
  const currentVol = candles[candles.length - 1].volume
  const ratio = avgVol > 0 ? currentVol / avgVol : 1

  const upDays = last20.filter((c, i) => i > 0 && c.close > last20[i - 1].close)
  const downDays = last20.filter((c, i) => i > 0 && c.close < last20[i - 1].close)
  const upDayAvg = upDays.length ? upDays.reduce((a, c) => a + c.volume, 0) / upDays.length : 0
  const downDayAvg = downDays.length ? downDays.reduce((a, c) => a + c.volume, 0) / downDays.length : 0

  const obvValues = obv(candles)
  const obvSlice = obvValues.slice(-20)
  const obvEma5 = ema(obvSlice, 5)
  const obvNow = obvEma5[obvEma5.length - 1] ?? 0
  const obvPrev = obvEma5[Math.max(0, obvEma5.length - 6)] ?? 0
  const obvTrend = obvNow > obvPrev * 1.001 ? "rising" : obvNow < obvPrev * 0.999 ? "falling" : "flat"

  return { ratio, upDayAvg, downDayAvg, obvTrend }
}

// ── All-in-one price analysis ─────────────────────────────────────────────────

export interface PriceAnalysisResult {
  // Current values
  current: number
  ema20: number
  ema50: number
  ema200: number
  rsiVal: number
  macdVal: ReturnType<typeof macd>
  bbVal: ReturnType<typeof bollingerBands>
  atrVal: number
  support: number
  resistance: number
  volAnalysis: ReturnType<typeof volumeAnalysis>

  // Signals
  goldenCross: boolean
  deathCross: boolean
  aboveEma20: boolean
  aboveEma50: boolean
  aboveEma200: boolean

  // Score components (-1 to +1)
  trendScore: number
  momentumScore: number
  patternScore: number
  volumeScore: number

  // Flags
  flags: string[]
  patternName: string
  patternDesc: string
}

export function analysePriceData(candles: Candle[]): PriceAnalysisResult | null {
  if (candles.length < 50) return null

  const closes = candles.map(c => c.close)
  const current = closes[closes.length - 1]

  const e20 = ema(closes, 20); const ema20 = e20[e20.length - 1] ?? current
  const e50 = ema(closes, 50); const ema50 = e50[e50.length - 1] ?? current
  const e200 = closes.length >= 200 ? ema(closes, 200) : e50
  const ema200 = e200[e200.length - 1] ?? current

  const prevEma50 = e50.length >= 2 ? e50[e50.length - 2] : ema50
  const prevEma200 = e200.length >= 2 ? e200[e200.length - 2] : ema200

  const rsiVal = rsi(closes)
  const macdVal = macd(closes)
  const bbVal = bollingerBands(closes)
  const atrVal = atr(candles)
  const { support, resistance } = supportResistance(candles, current)
  const volAnalysis = volumeAnalysis(candles)

  const goldenCross = prevEma50 < prevEma200 && ema50 > ema200
  const deathCross = prevEma50 > prevEma200 && ema50 < ema200
  const aboveEma20 = current > ema20
  const aboveEma50 = current > ema50
  const aboveEma200 = current > ema200

  const flags: string[] = []
  if (goldenCross) flags.push("GOLDEN_CROSS")
  if (deathCross) flags.push("DEATH_CROSS")
  if (rsiVal < 30) flags.push("OVERSOLD")
  if (rsiVal > 70) flags.push("OVERBOUGHT")
  if (aboveEma20 && aboveEma50 && aboveEma200) flags.push("STRONG_UPTREND")
  if (!aboveEma20 && !aboveEma50 && !aboveEma200) flags.push("STRONG_DOWNTREND")
  if (bbVal && bbVal.width < 0.04) flags.push("BB_SQUEEZE")
  if (volAnalysis.ratio > 2 && current > candles[candles.length - 2].close) flags.push("VOLUME_BREAKOUT")
  const weekHigh = Math.max(...candles.slice(-5).map(c => c.high))
  if (current >= weekHigh * 0.99) flags.push("52W_BREAKOUT_ZONE")

  // Trend score (-1 to +1)
  let trendScore = 0
  if (goldenCross) trendScore = 1
  else if (deathCross) trendScore = -1
  else if (aboveEma20 && aboveEma50 && aboveEma200) trendScore = 0.7
  else if (!aboveEma20 && !aboveEma50 && !aboveEma200) trendScore = -0.7
  else if (aboveEma20 && aboveEma50) trendScore = 0.4
  else if (!aboveEma20 && !aboveEma50) trendScore = -0.4
  else trendScore = aboveEma20 ? 0.1 : -0.1

  // Momentum score (-1 to +1)
  let momentumScore = 0
  const hist = macdVal.histogram
  const prevHist = macdVal.prevHistogram
  if (hist > 0 && prevHist < 0) momentumScore = 1
  else if (hist < 0 && prevHist > 0) momentumScore = -1
  else if (hist > 0 && hist > prevHist) momentumScore = 0.6
  else if (hist > 0) momentumScore = 0.3
  else if (hist < 0 && hist < prevHist) momentumScore = -0.6
  else momentumScore = -0.3

  // RSI component into momentum
  if (rsiVal < 30) momentumScore = Math.max(momentumScore, 0.4)
  else if (rsiVal > 70) momentumScore = Math.min(momentumScore, -0.4)

  // Pattern score from BB
  let patternScore = 0
  if (bbVal) {
    if (bbVal.position <= 0.1) patternScore = 0.8
    else if (bbVal.position <= 0.25) patternScore = 0.4
    else if (bbVal.position >= 0.9) patternScore = -0.8
    else if (bbVal.position >= 0.75) patternScore = -0.4
    else if (bbVal.width < 0.04) patternScore = 0.2  // squeeze = potential
  }

  // Volume score
  const priceUp = current > candles[candles.length - 2].close
  let volumeScore = 0
  if (volAnalysis.ratio > 1.5 && priceUp) volumeScore = 0.7
  else if (volAnalysis.ratio > 1.5 && !priceUp) volumeScore = -0.7
  else if (volAnalysis.obvTrend === "rising" && aboveEma50) volumeScore = 0.4
  else if (volAnalysis.obvTrend === "falling" && !aboveEma50) volumeScore = -0.4

  // Pattern name
  let patternName = "No Clear Pattern"
  let patternDesc = "Price consolidating without a clear directional pattern."
  if (goldenCross) { patternName = "Golden Cross"; patternDesc = "50 EMA crossed above 200 EMA — major long-term bullish signal." }
  else if (deathCross) { patternName = "Death Cross"; patternDesc = "50 EMA crossed below 200 EMA — major bearish warning." }
  else if (rsiVal < 35 && hist > prevHist) { patternName = "Oversold Reversal"; patternDesc = "Oversold with MACD recovering — potential bounce setup." }
  else if (aboveEma20 && aboveEma50 && aboveEma200 && hist > 0) { patternName = "Uptrend Continuation"; patternDesc = "All EMAs aligned bullishly with positive MACD." }
  else if (bbVal && bbVal.width < 0.04) { patternName = "Bollinger Squeeze"; patternDesc = "Volatility contracted — sharp move imminent." }
  else if (!aboveEma20 && current > ema50 && rsiVal < 50 && hist > prevHist) { patternName = "Pullback to 50 EMA"; patternDesc = "Textbook pullback to 50 EMA with MACD recovering." }
  else if (rsiVal > 70 && hist < prevHist) { patternName = "Overbought Distribution"; patternDesc = "Overbought with weakening momentum — caution." }

  return {
    current, ema20, ema50, ema200, rsiVal, macdVal, bbVal, atrVal, support, resistance, volAnalysis,
    goldenCross, deathCross, aboveEma20, aboveEma50, aboveEma200,
    trendScore, momentumScore, patternScore, volumeScore,
    flags, patternName, patternDesc,
  }
}
