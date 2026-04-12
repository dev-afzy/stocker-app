#!/usr/bin/env node
/**
 * seedAgent02Universe — Seeds universe='NIFTY500' on agent_02_breakout.
 *
 * Usage:
 *   npx tsx server/scripts/seedAgent02Universe.ts
 *
 * Idempotent: safe to run multiple times — overwrites with the same value.
 * This param is read by the backtest runner to load NIFTY500_SYMBOLS instead
 * of the default NIFTY100_SYMBOLS when running a backtest for agent_02_breakout.
 * All other agents are unaffected (they default to 'NIFTY100').
 *
 * Pre-requisite: candles for NIFTY500_EXTRA_SYMBOLS must be fetched first:
 *   npx tsx server/scripts/fetchCandles.ts --universe NIFTY500_EXTRA --days 1080
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { Agent } from '../models/Agent.js';

async function main(): Promise<void> {
  await connectDB();

  const agentId = 'agent_02_breakout';
  const agent = await Agent.findOne({ agentId });

  if (!agent) {
    console.error(`[seedAgent02Universe] Agent '${agentId}' not found — has it been seeded?`);
    await mongoose.disconnect();
    process.exit(1);
  }

  const current = agent.strategy.params.get('universe');
  agent.strategy.params.set('universe', 'NIFTY500');
  await agent.save();

  console.log(
    `[seedAgent02Universe] '${agentId}': universe set to 'NIFTY500' (was: ${current ?? 'not set'})`
  );

  await mongoose.disconnect();
  console.log('[seedAgent02Universe] Done.');
}

main().catch((err) => {
  console.error('[seedAgent02Universe] Fatal:', err);
  process.exit(1);
});
