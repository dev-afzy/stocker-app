#!/usr/bin/env node
/**
 * syncSectorIndices — fetches and stores sector index daily candles.
 *
 * Live mode (no flags):
 *   Calls fetchSectorPerformance() from sectorIndices.ts (NSE primary / Groww fallback).
 *   Upserts a single candle per sector for today.
 *
 * Backfill mode (--backfill --start YYYY-MM-DD --end YYYY-MM-DD):
 *   Fetches daily OHLCV candles for sector ETFs via Groww historical candle API.
 *   Stores as SectorIndexCandle documents with the corresponding sector name.
 *
 * ETF → sector name mapping:
 *   BANKBEES  → 'NIFTY BANK'
 *   ITETF     → 'NIFTY IT'
 *   PHARMABEES → 'NIFTY PHARMA'
 *   SETFNIF50 → 'NIFTY 50'
 *
 * Usage:
 *   npx tsx server/scripts/syncSectorIndices.ts
 *   npx tsx server/scripts/syncSectorIndices.ts --backfill --start 2024-01-01 --end 2026-04-12
 *
 * Lock name: syncSectorIndices
 */

import 'dotenv/config'
import mongoose from 'mongoose'
import { connectDB } from '../lib/db.js'
import { withLock } from '../lib/withLock.js'
import { fetchSectorPerformance } from '../data/nse/sectorIndices.js'
import { growwFetch } from '../groww.js'
import { SectorIndexCandle } from '../models/SectorIndexCandle.js'

// ---------------------------------------------------------------------------
// ETF → sector name mapping (backfill only)
// GOLDBEES, MOM100, MAFANG skipped — not needed for the sector momentum filter.
// ---------------------------------------------------------------------------

const BACKFILL_ETFS: { symbol: string; sectorName: string }[] = [
  { symbol: 'BANKBEES',   sectorName: 'NIFTY BANK' },
  { symbol: 'ITETF',      sectorName: 'NIFTY IT' },
  { symbol: 'PHARMABEES', sectorName: 'NIFTY PHARMA' },
  { symbol: 'SETFNIF50',  sectorName: 'NIFTY 50' },
  // NOTE: The following sectors in SECTOR_TO_INDEX (runner.ts) have NO ETF backfill:
  //   METAL      → 'NIFTY METAL'  (no confirmed liquid ETF on Groww as of 2026-04)
  //   AUTO       → 'NIFTY AUTO'   (no confirmed liquid ETF on Groww as of 2026-04)
  //   AUTOANCIL  → 'NIFTY AUTO'   (same as AUTO)
  //   REALTY     → 'NIFTY REALTY' (no confirmed liquid ETF on Groww as of 2026-04)
  //   OILGAS     → 'NIFTY ENERGY' (no confirmed liquid ETF on Groww as of 2026-04)
  //   INFRA      → 'NIFTY INFRA'  (no confirmed liquid ETF on Groww as of 2026-04)
  //   POWER      → 'NIFTY INFRA'  (same as INFRA)
  // The sector momentum filter will be a no-op for stocks in these sectors.
  // To add coverage: identify valid NSE ETFs for those indices, verify they are
  // available via the Groww historical candle API, then add entries here.
]

// ---------------------------------------------------------------------------
// CLI argument parsing
// ---------------------------------------------------------------------------

interface Args {
  backfill: boolean
  start: string | null
  end: string | null
}

function parseArgs(): Args {
  const argv = process.argv.slice(2)
  let backfill = false
  let start: string | null = null
  let end: string | null = null

  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--backfill') {
      backfill = true
    } else if (argv[i] === '--start' && argv[i + 1]) {
      start = argv[i + 1]
      i++
    } else if (argv[i] === '--end' && argv[i + 1]) {
      end = argv[i + 1]
      i++
    }
  }

  return { backfill, start, end }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toGrowwDate(d: Date): string {
  // Groww expects IST datetime string: 'YYYY-MM-DD HH:MM:SS'
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000)
  return ist.toISOString().replace('T', ' ').substring(0, 19)
}

function toMidnightUTC(dateStr: string): Date {
  // LEARNINGS.md: always normalise to midnight UTC before insert
  return new Date(dateStr + 'T00:00:00Z')
}

// ---------------------------------------------------------------------------
// Backfill mode — fetch historical candles via Groww /v1/historical/candle/range
// ---------------------------------------------------------------------------

async function runBackfill(startStr: string, endStr: string): Promise<void> {
  const startDate = new Date(startStr + 'T00:00:00Z')
  const endDate = new Date(endStr + 'T23:59:59Z')

  console.log(`[syncSectorIndices] Backfill mode: ${startStr} → ${endStr}`)

  let totalUpserted = 0

  for (const { symbol, sectorName } of BACKFILL_ETFS) {
    try {
      console.log(`[syncSectorIndices] Fetching ${symbol} (${sectorName})...`)

      const payload = await growwFetch('/v1/historical/candle/range', {
        trading_symbol: symbol,
        exchange: 'NSE',
        segment: 'CASH',
        start_time: toGrowwDate(startDate),
        end_time: toGrowwDate(endDate),
        interval_in_minutes: '1440', // daily candles
      })

      const rawCandles = (
        payload['candles'] as [number, number, number, number, number, number][]
      ) ?? []

      if (rawCandles.length === 0) {
        console.warn(`[syncSectorIndices] No candles for ${symbol}`)
        continue
      }

      // Build normalised candles
      interface DailyCandle { dateStr: string; close: number }
      const dailyCandles: DailyCandle[] = rawCandles.map(([ts, , , , close]) => ({
        dateStr: new Date(ts * 1000).toISOString().substring(0, 10),
        close,
      }))

      // Compute change1D from consecutive close prices
      const bulkOps = dailyCandles.map((c, idx) => {
        const prevClose = idx > 0 ? dailyCandles[idx - 1].close : 0
        const change1D = prevClose > 0
          ? ((c.close - prevClose) / prevClose) * 100
          : 0

        return {
          updateOne: {
            filter: {
              sectorName,
              date: toMidnightUTC(c.dateStr),
            },
            update: {
              $set: {
                sectorName,
                date: toMidnightUTC(c.dateStr),
                close: c.close,
                change1D,
                source: 'GROWW' as const,
                fetchedAt: new Date(),
              },
            },
            upsert: true,
          },
        }
      })

      const result = await SectorIndexCandle.bulkWrite(bulkOps)
      const count = (result.upsertedCount ?? 0) + (result.modifiedCount ?? 0)
      totalUpserted += count
      console.log(
        `[syncSectorIndices] ${symbol} (${sectorName}): ` +
        `${rawCandles.length} candles fetched, ${count} upserted/updated`
      )
    } catch (err) {
      console.error(
        `[syncSectorIndices] Failed to fetch ${symbol}:`,
        (err as Error).message
      )
      // Continue with remaining ETFs — single failure must not abort all
    }
  }

  console.log(`[syncSectorIndices] Backfill complete — total upserted/updated: ${totalUpserted}`)

  // Coverage audit — warn about sector indices that have no candles after backfill.
  // This will flag the missing sectors listed in the BACKFILL_ETFS comment above.
  const allSectorNames = BACKFILL_ETFS.map(e => e.sectorName)
  for (const sectorName of allSectorNames) {
    try {
      const count = await SectorIndexCandle.countDocuments({ sectorName })
      if (count === 0) {
        console.warn(
          `[syncSectorIndices] WARNING: SectorIndexCandle has 0 candles for '${sectorName}'. ` +
          'Sector momentum filter will be a no-op for stocks in this sector.'
        )
      } else {
        console.log(`[syncSectorIndices] Coverage OK: '${sectorName}' — ${count} candles stored`)
      }
    } catch (auditErr) {
      console.warn(`[syncSectorIndices] Could not audit coverage for '${sectorName}':`, (auditErr as Error).message)
    }
  }
}

// ---------------------------------------------------------------------------
// Live mode — fetch today's sector performance via fetchSectorPerformance()
// ---------------------------------------------------------------------------

async function runLive(): Promise<void> {
  console.log('[syncSectorIndices] Live mode: fetching today\'s sector performance...')

  const result = await fetchSectorPerformance()

  if (result.source === 'UNAVAILABLE' || result.all.length === 0) {
    console.warn('[syncSectorIndices] Sector data unavailable — nothing to persist')
    return
  }

  const todayStr = new Date().toISOString().substring(0, 10)
  const todayDate = toMidnightUTC(todayStr)

  const bulkOps = result.all.map(entry => ({
    updateOne: {
      filter: {
        sectorName: entry.name,
        date: todayDate,
      },
      update: {
        $set: {
          sectorName: entry.name,
          date: todayDate,
          close: entry.price,
          change1D: entry.change1D,
          source: result.source === 'NSE' ? 'NSE' as const : 'GROWW' as const,
          fetchedAt: new Date(),
        },
      },
      upsert: true,
    },
  }))

  if (bulkOps.length === 0) {
    console.log('[syncSectorIndices] No sectors to upsert')
    return
  }

  const writeResult = await SectorIndexCandle.bulkWrite(bulkOps)
  console.log(
    `[syncSectorIndices] Live run complete — ` +
    `${result.all.length} sectors, source=${result.source}, ` +
    `upserted=${writeResult.upsertedCount}, modified=${writeResult.modifiedCount}`
  )
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const { backfill, start, end } = parseArgs()

  await connectDB()

  await withLock('syncSectorIndices', async () => {
    if (backfill) {
      if (!start || !end) {
        console.error('[syncSectorIndices] --backfill requires --start YYYY-MM-DD --end YYYY-MM-DD')
        process.exit(1)
      }
      await runBackfill(start, end)
    } else {
      await runLive()
    }
  })

  await mongoose.disconnect()
  process.exit(0)
}

main().catch((err) => {
  console.error('[syncSectorIndices] Fatal error:', (err as Error).message)
  process.exit(1)
})
