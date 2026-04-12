#!/usr/bin/env node
/**
 * checkPreMarketGap — pre-market NIFTY50 circuit breaker check.
 *
 * Designed to run at 09:10 IST via cron (before the 09:30 agent dispatch).
 * Reads the NIFTY50 quote from Groww, computes the gap vs previous close,
 * and writes the circuit breaker flag to today's DailyRunState document.
 *
 * If the gap is < -1.5%, sets marketCircuitBreaker=true.
 * Also stores niftyPrevClose on today's document (for tomorrow's reference).
 *
 * Graceful fallback chain:
 *   1. Try NIFTY 50 (index symbol) via Groww quote API
 *   2. Fall back to NIFTYBEES (ETF proxy)
 *   3. Previous close: yesterday's DailyRunState.niftyPrevClose
 *   4. Fall back to yesterday's BacktestCandle for NIFTYBEES
 *   5. If no prev close found: log warning and exit without setting circuit breaker
 *
 * Usage:
 *   npx tsx server/scripts/checkPreMarketGap.ts
 *
 * Lock name: preMarketCheck
 */

import 'dotenv/config'
import mongoose from 'mongoose'
import dayjs from 'dayjs'
import { connectDB } from '../lib/db.js'
import { withLock } from '../lib/withLock.js'
import { growwFetch } from '../groww.js'
import { DailyRunState } from '../models/DailyRunState.js'
import { BacktestCandle } from '../models/BacktestCandle.js'

// ---------------------------------------------------------------------------
// Groww quote fetch — returns last_price, 0 on failure
// ---------------------------------------------------------------------------

async function fetchGrowwPrice(tradingSymbol: string): Promise<number> {
  try {
    const data = await growwFetch('/v1/live-data/quote', {
      trading_symbol: tradingSymbol,
      exchange: 'NSE',
      segment: 'CASH',
    })
    const price = (data['last_price'] as number) ?? 0
    return price > 0 ? price : 0
  } catch (err) {
    console.warn(`[checkPreMarketGap] Groww quote failed for ${tradingSymbol}:`, (err as Error).message)
    return 0
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  await connectDB()

  await withLock('preMarketCheck', async () => {
    const todayKey = dayjs().format('YYYY-MM-DD')
    const yesterdayKey = dayjs().subtract(1, 'day').format('YYYY-MM-DD')

    // Step 1: Get or create today's DailyRunState
    let todayState = await DailyRunState.findOne({ todayKey })
    if (!todayState) {
      todayState = await DailyRunState.create({ todayKey })
    }

    // Step 2: Fetch current NIFTY price — try index symbol first, fall back to NIFTYBEES
    let currentPrice = await fetchGrowwPrice('NIFTY 50')
    let priceSource = 'NIFTY 50'

    if (currentPrice <= 0) {
      console.warn('[checkPreMarketGap] NIFTY 50 quote unavailable — trying NIFTYBEES fallback')
      currentPrice = await fetchGrowwPrice('NIFTYBEES')
      priceSource = 'NIFTYBEES'
    }

    if (currentPrice <= 0) {
      console.warn('[checkPreMarketGap] Both NIFTY 50 and NIFTYBEES quotes unavailable — aborting')
      return
    }

    console.log(`[checkPreMarketGap] Current ${priceSource} price: ${currentPrice}`)

    // Step 3: Get previous close from yesterday's DailyRunState
    let prevClose: number | null = null

    const yesterdayState = await DailyRunState.findOne({ todayKey: yesterdayKey }).lean()
    if (yesterdayState?.niftyPrevClose && yesterdayState.niftyPrevClose > 0) {
      prevClose = yesterdayState.niftyPrevClose
      console.log(`[checkPreMarketGap] Prev close from DailyRunState (${yesterdayKey}): ${prevClose}`)
    }

    // Step 4: Fall back to yesterday's BacktestCandle for NIFTYBEES
    if (!prevClose) {
      const yesterday = dayjs().subtract(1, 'day').toDate()
      const twoDaysAgo = dayjs().subtract(3, 'day').toDate() // buffer for weekends/holidays
      const niftyCandle = await BacktestCandle.findOne({
        symbol: { $in: ['NIFTY', 'NIFTYBEES'] },
        interval: 'DAILY',
        date: { $gte: twoDaysAgo, $lte: yesterday },
      })
        .sort({ date: -1 })
        .lean()

      if (niftyCandle && (niftyCandle as { close?: number }).close) {
        prevClose = (niftyCandle as { close: number }).close
        console.log(`[checkPreMarketGap] Prev close from BacktestCandle: ${prevClose}`)
      }
    }

    // Step 5: If no prev close found, exit without setting circuit breaker
    if (!prevClose || prevClose <= 0) {
      console.warn(
        '[checkPreMarketGap] No previous close found (DailyRunState or BacktestCandle) — ' +
        'circuit breaker NOT set. Run fetchCandles first to populate historical data.'
      )
      return
    }

    // Step 6: Compute gap
    const gapPct = ((currentPrice - prevClose) / prevClose) * 100
    console.log(
      `[checkPreMarketGap] Gap: ${gapPct.toFixed(2)}% ` +
      `(current=${currentPrice}, prevClose=${prevClose})`
    )

    // Step 7: Write circuit breaker state
    if (gapPct < -1.5) {
      const reason = `NIFTY gap ${gapPct.toFixed(2)}%`
      await DailyRunState.updateOne(
        { todayKey },
        {
          $set: {
            marketCircuitBreaker: true,
            circuitBreakerReason: reason,
            niftyPrevClose: currentPrice, // store today's price for tomorrow's reference
          },
        },
        { upsert: true }
      )
      console.log(`[checkPreMarketGap] CIRCUIT BREAKER ACTIVATED: ${reason}`)
    } else {
      await DailyRunState.updateOne(
        { todayKey },
        {
          $set: {
            marketCircuitBreaker: false,
            circuitBreakerReason: '',
            niftyPrevClose: currentPrice, // store today's price for tomorrow's reference
          },
        },
        { upsert: true }
      )
      console.log(`[checkPreMarketGap] Circuit breaker clear. Gap: ${gapPct.toFixed(2)}%`)
    }
  })

  await mongoose.disconnect()
  process.exit(0)
}

main().catch((err) => {
  console.error('[checkPreMarketGap] Fatal error:', (err as Error).message)
  process.exit(1)
})
