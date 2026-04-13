// ── Market context — Nifty structure check via NIFTYBEES ETF ─────────────────
// NIFTYBEES (Nippon India Nifty BeES) tracks Nifty 50 with ~99.9% correlation.
// Using it as equity lets us pull historical OHLCV from Groww without a separate
// index API — trend signals are identical to the actual Nifty index.

import { fetchGrowwHistory } from "../stocklens/data.js"
import { ema } from "../stocklens/indicators.js"
import type { MarketContext, MarketBias, MarketRecommendation } from "./types.js"

// ── F&O expiry helpers ────────────────────────────────────────────────────────

function lastThursdayOfMonth(year: number, month: number): Date {
  // month is 0-indexed; Date(year, month+1, 0) = last calendar day of `month`
  const d = new Date(year, month + 1, 0)
  while (d.getDay() !== 4) d.setDate(d.getDate() - 1)
  return d
}

function checkFnoExpiry(): { isFnoExpiryWeek: boolean; isWeeklyExpiryDay: boolean } {
  const today = new Date()
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate())

  const monthlyExpiry = lastThursdayOfMonth(today.getFullYear(), today.getMonth())
  const e = new Date(monthlyExpiry.getFullYear(), monthlyExpiry.getMonth(), monthlyExpiry.getDate())

  // Expiry week = Mon through Thu of the expiry week
  const m = new Date(e)
  m.setDate(e.getDate() - 3)

  return {
    isFnoExpiryWeek: t >= m && t <= e,
    isWeeklyExpiryDay: today.getDay() === 4,
  }
}

// ── Main export ───────────────────────────────────────────────────────────────

export async function getMarketContext(): Promise<MarketContext> {
  const { isFnoExpiryWeek, isWeeklyExpiryDay } = checkFnoExpiry()

  try {
    const candles = await fetchGrowwHistory("NIFTYBEES", "NSE", 420)

    if (candles.length < 220) {
      return buildUnknown(isFnoExpiryWeek, isWeeklyExpiryDay)
    }

    const closes = candles.map(c => c.close)
    const ema20Arr = ema(closes, 20)
    const ema200Arr = ema(closes, 200)

    const current = closes[closes.length - 1]
    const ema20 = ema20Arr[ema20Arr.length - 1]
    const ema200 = ema200Arr[ema200Arr.length - 1]

    const above20 = current > ema20
    const above200 = current > ema200

    let niftyBias: MarketBias
    let recommendation: MarketRecommendation
    let contextNote: string

    if (above20 && above200) {
      niftyBias = "BULLISH"
      if (isFnoExpiryWeek) {
        recommendation = "BE_SELECTIVE"
        contextNote = "Nifty in uptrend (above 20 & 200 DMA) but F&O expiry week — reduce position size, only high-conviction setups."
      } else {
        recommendation = "TAKE_LONGS"
        contextNote = "Nifty above 20 DMA and 200 DMA. Ideal conditions for long swing setups."
      }
    } else if (!above20 && !above200) {
      niftyBias = "BEARISH"
      recommendation = "STAY_IN_CASH"
      contextNote = "Nifty below both 20 DMA and 200 DMA. High-risk environment — avoid new long positions."
    } else if (above200 && !above20) {
      niftyBias = "NEUTRAL"
      recommendation = "BE_SELECTIVE"
      contextNote = "Nifty above 200 DMA but below 20 DMA — correcting within a larger uptrend. Wait for 20 DMA reclaim before adding longs."
    } else {
      niftyBias = "NEUTRAL"
      recommendation = "BE_SELECTIVE"
      contextNote = "Nifty above 20 DMA but below 200 DMA — long-term trend uncertain. Only A+ setups with very tight stops."
    }

    return {
      indexProxy: "NIFTYBEES",
      niftyBias,
      niftyAbove20DMA: above20,
      niftyAbove200DMA: above200,
      isFnoExpiryWeek,
      isWeeklyExpiryDay,
      recommendation,
      contextNote,
    }
  } catch {
    return buildUnknown(isFnoExpiryWeek, isWeeklyExpiryDay)
  }
}

function buildUnknown(isFnoExpiryWeek: boolean, isWeeklyExpiryDay: boolean): MarketContext {
  return {
    indexProxy: "NIFTYBEES",
    niftyBias: "UNKNOWN",
    niftyAbove20DMA: false,
    niftyAbove200DMA: false,
    isFnoExpiryWeek,
    isWeeklyExpiryDay,
    recommendation: "BE_SELECTIVE",
    contextNote: "Could not fetch NIFTYBEES data. Check GROWW_API_KEY. Proceeding with caution — verify market conditions manually.",
  }
}
