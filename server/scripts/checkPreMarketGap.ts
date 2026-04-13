#!/usr/bin/env node
/**
 * checkPreMarketGap — standalone CLI wrapper for the pre-market gap check.
 *
 * Designed to run at 09:10 IST via cron (before the 09:30 agent dispatch).
 * The core logic lives in server/cron/preMarketGapJob.ts (runPreMarketGapCheck).
 * This script is the entry point for direct `npx tsx` invocations.
 *
 * Usage:
 *   npx tsx server/scripts/checkPreMarketGap.ts
 *
 * Lock name: preMarketCheck
 */

import 'dotenv/config'
import mongoose from 'mongoose'
import { connectDB } from '../lib/db.js'
import { runPreMarketGapCheck } from '../cron/preMarketGapJob.js'

async function main(): Promise<void> {
  await connectDB()
  await runPreMarketGapCheck()
  await mongoose.disconnect()
  process.exit(0)
}

main().catch((err) => {
  console.error('[checkPreMarketGap] Fatal error:', (err as Error).message)
  process.exit(1)
})
