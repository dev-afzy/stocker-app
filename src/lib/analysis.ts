import type { OHLCVCandle } from './types'

// Alias so the rest of this file is unchanged
type Candle = Pick<OHLCVCandle, 'date' | 'open' | 'high' | 'low' | 'close' | 'volume'>

// ── Types ─────────────────────────────────────────────────────────────────────

export type SignalType = 'STRONG_BUY' | 'BUY' | 'NEUTRAL' | 'SELL' | 'STRONG_SELL'

export interface AnalysisReason {
  indicator: string
  signal: 'bullish' | 'bearish' | 'neutral'
  description: string
  weight: 'high' | 'medium' | 'low'
  score: number
}

export interface StockAnalysis {
  signal: SignalType
  score: number           // Normalised -10 to +10
  confidence: number      // 0–100%
  reasons: AnalysisReason[]
  pattern: string
  patternDescription: string
  isRightTimeToBuy: boolean
  timingNote: string
  targetPrice: number
  stopLoss: number
  riskReward: number
  currentPrice: number
  support: number
  resistance: number
  indicators: {
    rsi: number
    macd: number
    macdSignal: number
    macdHistogram: number
    ema20: number
    ema50: number
    ema200: number
    bbUpper: number
    bbMiddle: number
    bbLower: number
    atr: number
    volumeRatio: number
  }
  chartData: ChartPoint[]
}

export interface ChartPoint {
  date: string
  close: number
  open: number
  high: number
  low: number
  volume: number
  ema20: number | null
  ema50: number | null
  bbUpper: number | null
  bbLower: number | null
  bbMiddle: number | null
}

// ── Math helpers ──────────────────────────────────────────────────────────────

/** EMA starting from first valid SMA. Returns array same length as input, nulls before period. */
function emaAligned(values: number[], period: number): (number | null)[] {
  if (values.length < period) return values.map(() => null)
  const k = 2 / (period + 1)
  const result: (number | null)[] = Array(period - 1).fill(null)
  const firstSMA = values.slice(0, period).reduce((a, b) => a + b) / period
  result.push(firstSMA)
  for (let i = period; i < values.length; i++) {
    result.push(values[i] * k + (result[result.length - 1] as number) * (1 - k))
  }
  return result
}

/** Raw EMA array (no nulls, length = values.length - period + 1). */
function emaRaw(values: number[], period: number): number[] {
  if (values.length < period) return []
  const k = 2 / (period + 1)
  const out: number[] = [values.slice(0, period).reduce((a, b) => a + b) / period]
  for (let i = period; i < values.length; i++) {
    out.push(values[i] * k + out[out.length - 1] * (1 - k))
  }
  return out
}

function calcRSI(closes: number[], period = 14): number {
  if (closes.length < period + 1) return 50
  let avgGain = 0, avgLoss = 0
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1]
    if (diff > 0) avgGain += diff
    else avgLoss -= diff
  }
  avgGain /= period
  avgLoss /= period
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1]
    avgGain = (avgGain * (period - 1) + Math.max(0, diff)) / period
    avgLoss = (avgLoss * (period - 1) + Math.max(0, -diff)) / period
  }
  if (avgLoss === 0) return 100
  return 100 - 100 / (1 + avgGain / avgLoss)
}

function calcMACD(closes: number[]) {
  const ema12 = emaRaw(closes, 12)
  const ema26 = emaRaw(closes, 26)
  // macdArr[i] corresponds to closes index 25 + i
  const macdArr = ema26.map((e26, i) => ema12[i + 14] - e26)
  const signalArr = emaRaw(macdArr, 9)
  const histArr = signalArr.map((sig, i) => macdArr[i + 8] - sig)

  return {
    macd: macdArr[macdArr.length - 1] ?? 0,
    signal: signalArr[signalArr.length - 1] ?? 0,
    histogram: histArr[histArr.length - 1] ?? 0,
    prevHistogram: histArr[histArr.length - 2] ?? 0,
  }
}

function calcBB(closes: number[], period = 20, mult = 2) {
  if (closes.length < period) return null
  const slice = closes.slice(-period)
  const sma = slice.reduce((a, b) => a + b) / period
  const std = Math.sqrt(slice.map(c => (c - sma) ** 2).reduce((a, b) => a + b) / period)
  return { upper: sma + mult * std, middle: sma, lower: sma - mult * std }
}

function calcBBArray(closes: number[], period = 20, mult = 2): ({ upper: number; middle: number; lower: number } | null)[] {
  return closes.map((_, i) => {
    if (i < period - 1) return null
    const slice = closes.slice(i - period + 1, i + 1)
    const sma = slice.reduce((a, b) => a + b) / period
    const std = Math.sqrt(slice.map(c => (c - sma) ** 2).reduce((a, b) => a + b) / period)
    return { upper: sma + mult * std, middle: sma, lower: sma - mult * std }
  })
}

function calcATR(candles: Candle[], period = 14): number {
  if (candles.length < period + 1) return 0
  const trs = candles.slice(1).map((c, i) =>
    Math.max(c.high - c.low, Math.abs(c.high - candles[i].close), Math.abs(c.low - candles[i].close))
  )
  let atrVal = trs.slice(0, period).reduce((a, b) => a + b) / period
  for (let i = period; i < trs.length; i++) {
    atrVal = (atrVal * (period - 1) + trs[i]) / period
  }
  return atrVal
}

function calcSupportResistance(candles: Candle[], current: number) {
  const recent = candles.slice(-40)
  const lows = recent.map(c => c.low).filter(l => l < current * 0.999)
  const highs = recent.map(c => c.high).filter(h => h > current * 1.001)
  const support = lows.length > 0 ? Math.max(...lows) : Math.min(...recent.map(c => c.low))
  const resistance = highs.length > 0 ? Math.min(...highs) : Math.max(...recent.map(c => c.high))
  return { support, resistance }
}

// ── Main analysis ─────────────────────────────────────────────────────────────

export function analyseStock(candles: Candle[]): StockAnalysis {
  if (candles.length < 50) {
    throw new Error('Not enough historical data for analysis (need 50+ candles).')
  }

  const closes = candles.map(c => c.close)
  const volumes = candles.map(c => c.volume)
  const current = closes[closes.length - 1]

  // ── Indicators ──────────────────────────────────────────────────────────────
  const rsi = calcRSI(closes)
  const macdResult = calcMACD(closes)
  const bb = calcBB(closes) ?? { upper: current * 1.05, middle: current, lower: current * 0.95 }
  const atr = calcATR(candles)

  const ema20arr = emaAligned(closes, 20)
  const ema50arr = emaAligned(closes, 50)
  const ema200arr = emaAligned(closes, 200)
  const ema20 = (ema20arr[ema20arr.length - 1] ?? current) as number
  const ema50 = (ema50arr[ema50arr.length - 1] ?? current) as number
  const ema200 = candles.length >= 200
    ? (ema200arr[ema200arr.length - 1] ?? current) as number
    : ema50

  const prevEma50 = candles.length >= 51
    ? (ema50arr[ema50arr.length - 2] ?? ema50) as number
    : ema50
  const prevEma200 = candles.length >= 201
    ? (ema200arr[ema200arr.length - 2] ?? ema200) as number
    : ema200

  const avgVolume = volumes.slice(-20).reduce((a, b) => a + b) / 20
  const currentVolume = volumes[volumes.length - 1]
  const volumeRatio = currentVolume / avgVolume

  const { support, resistance } = calcSupportResistance(candles, current)

  // ── Scoring ─────────────────────────────────────────────────────────────────
  const reasons: AnalysisReason[] = []

  // RSI (max ±3)
  let rsiScore = 0
  if (rsi < 25) {
    rsiScore = 3
    reasons.push({ indicator: 'RSI', signal: 'bullish', weight: 'high', score: rsiScore, description: `RSI is deeply oversold at ${rsi.toFixed(1)} — strong mean-reversion setup.` })
  } else if (rsi < 35) {
    rsiScore = 2
    reasons.push({ indicator: 'RSI', signal: 'bullish', weight: 'high', score: rsiScore, description: `RSI oversold at ${rsi.toFixed(1)} — potential bounce zone.` })
  } else if (rsi < 45) {
    rsiScore = 1
    reasons.push({ indicator: 'RSI', signal: 'bullish', weight: 'medium', score: rsiScore, description: `RSI at ${rsi.toFixed(1)} — room to run upward.` })
  } else if (rsi <= 60) {
    rsiScore = 0
    reasons.push({ indicator: 'RSI', signal: 'neutral', weight: 'low', score: 0, description: `RSI at ${rsi.toFixed(1)} — neutral territory.` })
  } else if (rsi <= 70) {
    rsiScore = -1
    reasons.push({ indicator: 'RSI', signal: 'bearish', weight: 'medium', score: rsiScore, description: `RSI approaching overbought at ${rsi.toFixed(1)} — upside limited.` })
  } else if (rsi <= 80) {
    rsiScore = -2
    reasons.push({ indicator: 'RSI', signal: 'bearish', weight: 'high', score: rsiScore, description: `RSI overbought at ${rsi.toFixed(1)} — pullback likely.` })
  } else {
    rsiScore = -3
    reasons.push({ indicator: 'RSI', signal: 'bearish', weight: 'high', score: rsiScore, description: `RSI extremely overbought at ${rsi.toFixed(1)} — high correction risk.` })
  }

  // MACD (max ±3)
  let macdScore = 0
  const macdHistogram = macdResult.histogram
  const prevHistogram = macdResult.prevHistogram
  const macdCrossedUp = prevHistogram < 0 && macdHistogram > 0
  const macdCrossedDown = prevHistogram > 0 && macdHistogram < 0

  if (macdCrossedUp) {
    macdScore = 3
    reasons.push({ indicator: 'MACD', signal: 'bullish', weight: 'high', score: macdScore, description: 'MACD just crossed above signal line — fresh bullish momentum confirmed.' })
  } else if (macdCrossedDown) {
    macdScore = -3
    reasons.push({ indicator: 'MACD', signal: 'bearish', weight: 'high', score: macdScore, description: 'MACD just crossed below signal line — bearish momentum confirmed.' })
  } else if (macdHistogram > 0 && macdHistogram > prevHistogram) {
    macdScore = 2
    reasons.push({ indicator: 'MACD', signal: 'bullish', weight: 'medium', score: macdScore, description: `MACD histogram expanding (+${macdHistogram.toFixed(2)}) — bullish momentum building.` })
  } else if (macdHistogram > 0) {
    macdScore = 1
    reasons.push({ indicator: 'MACD', signal: 'bullish', weight: 'low', score: macdScore, description: `MACD above signal line — bullish bias maintained.` })
  } else if (macdHistogram < 0 && macdHistogram < prevHistogram) {
    macdScore = -2
    reasons.push({ indicator: 'MACD', signal: 'bearish', weight: 'medium', score: macdScore, description: `MACD histogram deepening (${macdHistogram.toFixed(2)}) — selling pressure increasing.` })
  } else {
    macdScore = -1
    reasons.push({ indicator: 'MACD', signal: 'bearish', weight: 'low', score: macdScore, description: `MACD below signal line — mild bearish bias.` })
  }

  // Moving Averages (max ±3)
  let maScore = 0
  const aboveEma20 = current > ema20
  const aboveEma50 = current > ema50
  const aboveEma200 = current > ema200
  const goldenCross = prevEma50 < prevEma200 && ema50 > ema200
  const deathCross = prevEma50 > prevEma200 && ema50 < ema200

  if (goldenCross) {
    maScore += 3
    reasons.push({ indicator: 'Moving Avg', signal: 'bullish', weight: 'high', score: 3, description: 'Golden Cross: 50 EMA just crossed above 200 EMA — major long-term bullish signal.' })
  } else if (deathCross) {
    maScore -= 3
    reasons.push({ indicator: 'Moving Avg', signal: 'bearish', weight: 'high', score: -3, description: 'Death Cross: 50 EMA just crossed below 200 EMA — major bearish signal.' })
  } else if (aboveEma20 && aboveEma50 && aboveEma200) {
    maScore += 2
    reasons.push({ indicator: 'Moving Avg', signal: 'bullish', weight: 'high', score: 2, description: 'Price above 20, 50 & 200 EMA — strong uptrend alignment across all timeframes.' })
  } else if (!aboveEma20 && !aboveEma50 && !aboveEma200) {
    maScore -= 2
    reasons.push({ indicator: 'Moving Avg', signal: 'bearish', weight: 'high', score: -2, description: 'Price below 20, 50 & 200 EMA — strong downtrend, avoid buying dips.' })
  } else if (aboveEma20 && aboveEma50) {
    maScore += 1
    reasons.push({ indicator: 'Moving Avg', signal: 'bullish', weight: 'medium', score: 1, description: 'Price above 20 & 50 EMA — medium-term trend is bullish.' })
  } else if (!aboveEma20 && !aboveEma50) {
    maScore -= 1
    reasons.push({ indicator: 'Moving Avg', signal: 'bearish', weight: 'medium', score: -1, description: 'Price below 20 & 50 EMA — medium-term trend is bearish.' })
  } else if (aboveEma20) {
    maScore += 0.5
    reasons.push({ indicator: 'Moving Avg', signal: 'neutral', weight: 'low', score: 0.5, description: 'Price above 20 EMA but below 50 EMA — short-term bullish, watch 50 EMA.' })
  } else {
    maScore -= 0.5
    reasons.push({ indicator: 'Moving Avg', signal: 'neutral', weight: 'low', score: -0.5, description: 'Price below 20 EMA but above 50 EMA — short-term bearish pullback in uptrend.' })
  }

  // Bollinger Bands (max ±2)
  let bbScore = 0
  const bbRange = bb.upper - bb.lower
  const bbWidth = bbRange / bb.middle
  const pricePosition = (current - bb.lower) / bbRange // 0 = lower band, 1 = upper band

  if (pricePosition <= 0.1) {
    bbScore = 2
    reasons.push({ indicator: 'Bollinger Bands', signal: 'bullish', weight: 'high', score: 2, description: 'Price at lower Bollinger Band — statistically oversold, mean-reversion buy zone.' })
  } else if (pricePosition <= 0.25) {
    bbScore = 1
    reasons.push({ indicator: 'Bollinger Bands', signal: 'bullish', weight: 'medium', score: 1, description: 'Price near lower Bollinger Band — approaching oversold territory.' })
  } else if (pricePosition >= 0.9) {
    bbScore = -2
    reasons.push({ indicator: 'Bollinger Bands', signal: 'bearish', weight: 'high', score: -2, description: 'Price at upper Bollinger Band — statistically overbought, caution advised.' })
  } else if (pricePosition >= 0.75) {
    bbScore = -1
    reasons.push({ indicator: 'Bollinger Bands', signal: 'bearish', weight: 'medium', score: -1, description: 'Price near upper Bollinger Band — overbought risk increasing.' })
  } else if (bbWidth < 0.04) {
    bbScore = 0.5
    reasons.push({ indicator: 'Bollinger Bands', signal: 'neutral', weight: 'low', score: 0.5, description: `BB squeeze detected (width: ${(bbWidth * 100).toFixed(1)}%) — low volatility, explosive breakout imminent.` })
  }

  // Volume (max ±1)
  let volScore = 0
  const priceUp = current > candles[candles.length - 2].close
  if (volumeRatio > 1.5 && priceUp) {
    volScore = 1
    reasons.push({ indicator: 'Volume', signal: 'bullish', weight: 'medium', score: 1, description: `${(volumeRatio).toFixed(1)}x average volume on up-day — institutional buying detected.` })
  } else if (volumeRatio > 1.5 && !priceUp) {
    volScore = -1
    reasons.push({ indicator: 'Volume', signal: 'bearish', weight: 'medium', score: -1, description: `${(volumeRatio).toFixed(1)}x average volume on down-day — distribution/selling pressure.` })
  } else if (volumeRatio < 0.6) {
    reasons.push({ indicator: 'Volume', signal: 'neutral', weight: 'low', score: 0, description: `Low volume (${(volumeRatio).toFixed(1)}x avg) — weak conviction in current price action.` })
  }

  // ── Total score ──────────────────────────────────────────────────────────────
  const rawScore = rsiScore + macdScore + maScore + bbScore + volScore
  // Max possible ≈ 12, normalise to ±10
  const score = Math.max(-10, Math.min(10, (rawScore / 12) * 10))
  const confidence = Math.min(95, Math.abs(score) * 9 + 10)

  let signal: SignalType
  if (score >= 5) signal = 'STRONG_BUY'
  else if (score >= 2) signal = 'BUY'
  else if (score <= -5) signal = 'STRONG_SELL'
  else if (score <= -2) signal = 'SELL'
  else signal = 'NEUTRAL'

  // ── Pattern detection ────────────────────────────────────────────────────────
  let pattern = 'No Clear Pattern'
  let patternDescription = 'Price is consolidating without a definitive chart pattern.'

  if (goldenCross) {
    pattern = 'Golden Cross'
    patternDescription = '50 EMA crossed above 200 EMA — historically one of the most reliable bullish signals.'
  } else if (deathCross) {
    pattern = 'Death Cross'
    patternDescription = '50 EMA crossed below 200 EMA — major bearish pattern signalling potential extended downtrend.'
  } else if (rsi < 35 && macdHistogram > prevHistogram) {
    pattern = 'Oversold Reversal'
    patternDescription = 'Price is oversold with MACD momentum turning — classic bottom-fishing setup.'
  } else if (aboveEma20 && aboveEma50 && aboveEma200 && macdHistogram > 0) {
    pattern = 'Uptrend Continuation'
    patternDescription = 'All trend indicators aligned bullishly — momentum likely to continue.'
  } else if (!aboveEma20 && current > ema50 && rsi < 50 && macdHistogram > prevHistogram) {
    pattern = 'Pullback to Support'
    patternDescription = 'Price pulled back to 50 EMA zone with MACD recovering — textbook swing buy opportunity.'
  } else if (bbWidth < 0.04) {
    pattern = 'Bollinger Squeeze'
    patternDescription = 'Volatility contracted to multi-week lows — a sharp directional move is imminent.'
  } else if (rsi > 70 && macdHistogram < prevHistogram) {
    pattern = 'Overbought Distribution'
    patternDescription = 'Price is extended with weakening momentum — distribution phase likely, avoid new entries.'
  } else if (!aboveEma20 && !aboveEma50 && rsi > 40) {
    pattern = 'Downtrend Bear Rally'
    patternDescription = 'Price in downtrend — any bounce is likely a bear market rally, not a reversal.'
  } else if (aboveEma20 && !aboveEma50 && macdHistogram > 0) {
    pattern = 'Potential Breakout'
    patternDescription = 'Price recovering above 20 EMA with bullish MACD — watching for 50 EMA reclaim.'
  }

  // ── Timing ───────────────────────────────────────────────────────────────────
  const isRightTimeToBuy = signal === 'STRONG_BUY' || signal === 'BUY'
  let timingNote = ''

  if (signal === 'STRONG_BUY') {
    timingNote = 'Multiple indicators align for entry. Risk is well-defined. This is a high-probability setup.'
  } else if (signal === 'BUY') {
    if (rsi > 55) timingNote = 'Signal is bullish but wait for a slight dip or confirmation close above resistance for better risk-reward.'
    else timingNote = 'Good entry zone. Consider scaling in rather than full position entry at once.'
  } else if (signal === 'NEUTRAL') {
    timingNote = 'Not the right time — wait for a clearer signal. Either a deeper pullback for better entry or a breakout for confirmation.'
  } else if (signal === 'SELL') {
    timingNote = 'Bearish setup — avoid buying. Wait for indicators to reset (RSI < 40, MACD bullish cross).'
  } else {
    timingNote = 'Strong sell signals across multiple indicators. Do not buy. Consider exiting existing positions.'
  }

  // ── Target & Stop Loss ───────────────────────────────────────────────────────
  const stopLoss = Math.max(support, current - 1.5 * atr)
  const risk = current - stopLoss
  const targetPrice = signal === 'STRONG_BUY' || signal === 'BUY'
    ? Math.min(resistance > current ? resistance : current + 3 * atr, current + 3 * risk)
    : current + 2 * risk
  const riskReward = risk > 0 ? parseFloat(((targetPrice - current) / risk).toFixed(2)) : 0

  // ── Chart data ───────────────────────────────────────────────────────────────
  const chartCandles = candles.slice(-80)
  const chartCloses = chartCandles.map(c => c.close)
  const chartEma20 = emaAligned(chartCloses, 20)
  const chartEma50 = emaAligned(chartCloses, 50)
  const chartBB = calcBBArray(chartCloses)

  const chartData: ChartPoint[] = chartCandles.map((c, i) => ({
    date: c.date,
    close: c.close,
    open: c.open,
    high: c.high,
    low: c.low,
    volume: c.volume,
    ema20: chartEma20[i] as number | null,
    ema50: chartEma50[i] as number | null,
    bbUpper: chartBB[i]?.upper ?? null,
    bbLower: chartBB[i]?.lower ?? null,
    bbMiddle: chartBB[i]?.middle ?? null,
  }))

  return {
    signal,
    score: parseFloat(score.toFixed(2)),
    confidence: parseFloat(confidence.toFixed(0)),
    reasons: reasons.sort((a, b) => Math.abs(b.score) - Math.abs(a.score)),
    pattern,
    patternDescription,
    isRightTimeToBuy,
    timingNote,
    targetPrice: parseFloat(targetPrice.toFixed(2)),
    stopLoss: parseFloat(stopLoss.toFixed(2)),
    riskReward,
    currentPrice: current,
    support: parseFloat(support.toFixed(2)),
    resistance: parseFloat(resistance.toFixed(2)),
    indicators: {
      rsi: parseFloat(rsi.toFixed(2)),
      macd: parseFloat(macdResult.macd.toFixed(4)),
      macdSignal: parseFloat(macdResult.signal.toFixed(4)),
      macdHistogram: parseFloat(macdResult.histogram.toFixed(4)),
      ema20: parseFloat(ema20.toFixed(2)),
      ema50: parseFloat(ema50.toFixed(2)),
      ema200: parseFloat(ema200.toFixed(2)),
      bbUpper: parseFloat(bb.upper.toFixed(2)),
      bbMiddle: parseFloat(bb.middle.toFixed(2)),
      bbLower: parseFloat(bb.lower.toFixed(2)),
      atr: parseFloat(atr.toFixed(2)),
      volumeRatio: parseFloat(volumeRatio.toFixed(2)),
    },
    chartData,
  }
}

/** Category-aware scoring for trending page */
export type TrendCategory = 'intraday' | 'short_term' | 'swing' | 'long_term'

export interface TrendingStock {
  symbol: string
  name: string
  analysis: StockAnalysis
  categoryScore: number
  potentialPct: number
}

export function scoreTrending(analysis: StockAnalysis, category: TrendCategory): number {
  const { indicators, score } = analysis
  const { rsi, macdHistogram, volumeRatio } = indicators

  switch (category) {
    case 'intraday':
      // High momentum, not overbought, volume spike
      return (
        (rsi >= 45 && rsi <= 65 ? 3 : 0) +
        (macdHistogram > 0 ? 2 : 0) +
        (volumeRatio > 1.3 ? 2 : 0) +
        Math.max(0, score)
      )
    case 'short_term':
      // Clean BUY signal, above EMAs, RSI < 65
      return (
        (rsi < 65 ? 2 : 0) +
        (indicators.ema20 < analysis.currentPrice ? 2 : 0) +
        (indicators.ema50 < analysis.currentPrice ? 1 : 0) +
        Math.max(0, score * 1.5)
      )
    case 'swing':
      // Pullback to support in uptrend, MACD recovering
      return (
        (rsi < 50 && rsi > 30 ? 3 : 0) +
        (macdHistogram > indicators.macdHistogram * 0.9 ? 2 : 0) +
        (indicators.ema50 < analysis.currentPrice ? 1 : 0) +
        Math.max(0, score)
      )
    case 'long_term':
      // Strong trend, above 200 EMA, consistent momentum
      return (
        (indicators.ema200 < analysis.currentPrice ? 3 : 0) +
        (indicators.ema50 < analysis.currentPrice ? 2 : 0) +
        (score > 2 ? 3 : 0) +
        Math.max(0, score)
      )
  }
}
