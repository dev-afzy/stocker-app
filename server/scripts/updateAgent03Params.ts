#!/usr/bin/env node
/**
 * updateAgent03Params — patches agent_03_trend_rider with ATR-based stop params.
 *
 * Changes:
 *   - stopAtrMultiplier: 1.0  (stop = EMA20 - 1×ATR14)
 *   - usePartialExit: false   (let trend run to T2 instead of booking early at 1R)
 *
 * Usage:
 *   npx tsx server/scripts/updateAgent03Params.ts
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { Agent } from '../models/Agent.js';

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI not set'); process.exit(1); }

  await mongoose.connect(uri);

  const res = await Agent.updateOne(
    { agentId: 'agent_03_trend_rider' },
    {
      $set: {
        'strategy.params.stopAtrMultiplier': 1.0,
        'strategy.params.usePartialExit': false,
      },
    }
  );

  console.log(`[updateAgent03Params] matched=${res.matchedCount} modified=${res.modifiedCount}`);
  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => { console.error(err); process.exit(1); });
