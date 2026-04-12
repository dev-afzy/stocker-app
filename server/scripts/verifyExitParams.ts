#!/usr/bin/env node
/**
 * Temporary verification script for SPRINT-20260410-exit-improvement QA checks.
 * Verifies ATR_TRAILING_STOP exits exist and min hold is respected.
 * Safe to delete after sprint QA.
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { Order } from '../models/Order.js';

const RUN_CONFIGS: Array<{ runId: string; minHoldDays: number }> = [
  { runId: 'bt_agent_01_vcp_20260409_003',       minHoldDays: 10 },
  { runId: 'bt_agent_02_breakout_20260409_004',  minHoldDays: 5  },
  { runId: 'bt_agent_07_oversold_20260409_003',  minHoldDays: 3  },
];

async function main(): Promise<void> {
  await connectDB();

  for (const { runId, minHoldDays } of RUN_CONFIGS) {
    const atrExits = await Order.find({
      backtestRunId: runId,
      exitReason: 'ATR_TRAILING_STOP',
    }).lean();

    const oldTrailExits = await Order.find({
      backtestRunId: runId,
      exitReason: 'TRAILING_STOP',
    }).lean();

    const violations = atrExits.filter((o) => (o.holdingDays ?? 0) < minHoldDays);

    console.log(`\n=== ${runId} ===`);
    console.log(`  ATR_TRAILING_STOP exits:  ${atrExits.length}`);
    console.log(`  Old TRAILING_STOP exits:  ${oldTrailExits.length}  (must be 0)`);
    console.log(`  Min hold violations:      ${violations.length}  (must be 0)`);

    if (atrExits.length > 0) {
      console.log(`  Sample ATR exit: symbol=${atrExits[0].symbol} holdingDays=${atrExits[0].holdingDays}`);
    }
    if (violations.length > 0) {
      for (const v of violations) {
        console.warn(`  VIOLATION: ${v.symbol} holdingDays=${v.holdingDays} < minHoldDays=${minHoldDays}`);
      }
    }
  }

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error('[verifyExitParams] Fatal:', err);
  process.exit(1);
});
