#!/usr/bin/env node
/**
 * revertUniverseNifty100 — reverts agent_01_vcp, agent_02_breakout, and agent_07_oversold
 * back to NIFTY100 universe after midcap experiment showed worse results.
 *
 * Usage:
 *   npx tsx server/scripts/revertUniverseNifty100.ts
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
      { $set: { 'strategy.params.universe': 'NIFTY100' } }
    );
    console.log(`[revertUniverse] ${agentId}: matched=${res.matchedCount} modified=${res.modifiedCount}`);
  }

  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => { console.error(err); process.exit(1); });
