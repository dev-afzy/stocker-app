#!/usr/bin/env node
/**
 * updateAgent03Fixes — applies two fixes to agent_03_trend_rider:
 *
 * Fix 1a: holdingDays.max → 30  (was 20)
 *         Allows trend trades to run the full trend instead of being capped at 20 days.
 *
 * Fix 1b: atrTrailMultiplier → 3.0
 *         Wider ATR trail gives the trend room to breathe without premature ATR-trail exits.
 *         minHoldDays → 10
 *         Suppresses ALL non-hard-stop exits (including ATR trail) for the first 10 days.
 *
 * Usage:
 *   npx tsx server/scripts/updateAgent03Fixes.ts
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { Agent } from '../models/Agent.js';

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('[updateAgent03Fixes] MONGODB_URI not set'); process.exit(1); }

  await mongoose.connect(uri);
  console.log('[updateAgent03Fixes] Connected to MongoDB');

  const res = await Agent.updateOne(
    { agentId: 'agent_03_trend_rider' },
    {
      $set: {
        'holdingDays.max': 30,
        'strategy.params.atrTrailMultiplier': 3.0,
        'strategy.params.minHoldDays': 10,
      },
    }
  );

  if (res.matchedCount === 0) {
    console.error('[updateAgent03Fixes] agent_03_trend_rider not found in DB — run seedAgent03.ts first');
    await mongoose.disconnect();
    process.exit(1);
  }

  console.log(
    `[updateAgent03Fixes] matched=${res.matchedCount} modified=${res.modifiedCount}`
  );
  console.log('[updateAgent03Fixes] Applied:');
  console.log('  holdingDays.max       = 30');
  console.log('  atrTrailMultiplier    = 3.0');
  console.log('  minHoldDays           = 10');

  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error('[updateAgent03Fixes] Error:', err);
  process.exit(1);
});
