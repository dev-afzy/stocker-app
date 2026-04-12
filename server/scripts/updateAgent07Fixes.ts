#!/usr/bin/env node
/**
 * updateAgent07Fixes — updates agent_07_oversold DB params:
 *
 * Fix 2c: maxSupportDistance → 0.05  (was 0.03 — widens the support zone filter)
 * Fix 2d: minVolumeMultiplier → 1.2   (was 1.5 — lowers the volume bar for entry)
 *
 * Usage:
 *   npx tsx server/scripts/updateAgent07Fixes.ts
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { Agent } from '../models/Agent.js';

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('[updateAgent07Fixes] MONGODB_URI not set'); process.exit(1); }

  await mongoose.connect(uri);
  console.log('[updateAgent07Fixes] Connected to MongoDB');

  const res = await Agent.updateOne(
    { agentId: 'agent_07_oversold' },
    {
      $set: {
        'strategy.params.maxSupportDistance': 0.05,
        'strategy.params.minVolumeMultiplier': 1.2,
      },
    }
  );

  if (res.matchedCount === 0) {
    console.error('[updateAgent07Fixes] agent_07_oversold not found in DB');
    await mongoose.disconnect();
    process.exit(1);
  }

  console.log(
    `[updateAgent07Fixes] matched=${res.matchedCount} modified=${res.modifiedCount}`
  );
  console.log('[updateAgent07Fixes] Applied:');
  console.log('  maxSupportDistance  = 0.05  (was 0.03)');
  console.log('  minVolumeMultiplier = 1.2   (was 1.5)');

  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error('[updateAgent07Fixes] Error:', err);
  process.exit(1);
});
