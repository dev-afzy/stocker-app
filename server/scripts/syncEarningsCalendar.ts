#!/usr/bin/env node
/**
 * syncEarningsCalendar — CLI wrapper around refreshEarningsCalendar().
 *
 * Fetches the NSE event calendar and upserts upcoming RESULTS and BOARD_MEETING
 * events into the EarningsCalendar collection.
 *
 * Usage:
 *   npx tsx server/scripts/syncEarningsCalendar.ts
 *
 * Schedule: daily 06:00 IST (manual or system cron)
 * Lock name: syncEarningsCalendar
 */

import 'dotenv/config'
import mongoose from 'mongoose'
import { connectDB } from '../lib/db.js'
import { withLock } from '../lib/withLock.js'
import { refreshEarningsCalendar } from '../data/nse/eventCalendar.js'

async function main(): Promise<void> {
  await connectDB()

  await withLock('syncEarningsCalendar', async () => {
    console.log('[syncEarningsCalendar] Starting...')
    const count = await refreshEarningsCalendar()
    console.log(`[syncEarningsCalendar] Done — ${count} events upserted`)
  })

  await mongoose.disconnect()
  process.exit(0)
}

main().catch((err) => {
  console.error('[syncEarningsCalendar] Fatal error:', (err as Error).message)
  process.exit(1)
})
