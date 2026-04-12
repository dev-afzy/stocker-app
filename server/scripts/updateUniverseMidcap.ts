#!/usr/bin/env node
/**
 * updateUniverseMidcap — switches agent_01_vcp and agent_02_breakout to MIDCAP150 universe.
 *
 * Usage:
 *   npx tsx server/scripts/updateUniverseMidcap.ts
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { Agent } from '../models/Agent.js';

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI not set'); process.exit(1); }

  await mongoose.connect(uri);

  for (const agentId of ['agent_01_vcp', 'agent_02_breakout', 'agent_07_oversold']) {
    const res = await Agent.updateOne(
      { agentId },
      { $set: { 'strategy.params.universe': 'MIDCAP150' } }
    );
    console.log(`[updateUniverseMidcap] ${agentId}: matched=${res.matchedCount} modified=${res.modifiedCount}`);
  }

  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => { console.error(err); process.exit(1); });
