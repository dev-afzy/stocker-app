#!/usr/bin/env node
/**
 * seedAgent01RSRank — Seeds minRSRank=70 on agent_01_vcp.
 *
 * Usage:
 *   npx tsx server/scripts/seedAgent01RSRank.ts
 *
 * Idempotent: safe to run multiple times — overwrites with the same value.
 * This param is read by the backtest runner to pre-filter VCP signals
 * to top-30% relative strength stocks only (sprint SPRINT-20260410-agent01-partial-rs).
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { Agent } from '../models/Agent.js';

async function main(): Promise<void> {
  await connectDB();

  const agentId = 'agent_01_vcp';
  const agent = await Agent.findOne({ agentId });

  if (!agent) {
    console.error(`[seedAgent01RSRank] Agent '${agentId}' not found — has it been seeded?`);
    await mongoose.disconnect();
    process.exit(1);
  }

  const current = agent.strategy.params.get('minRSRank');
  agent.strategy.params.set('minRSRank', 70);
  await agent.save();

  console.log(
    `[seedAgent01RSRank] '${agentId}': minRSRank set to 70 (was: ${current ?? 'not set'})`
  );

  await mongoose.disconnect();
  console.log('[seedAgent01RSRank] Done.');
}

main().catch((err) => {
  console.error('[seedAgent01RSRank] Fatal:', err);
  process.exit(1);
});
