#!/usr/bin/env node
/**
 * seedExitParams — one-time script to set atrTrailMultiplier and minHoldDays
 * on the 3 target agents.
 *
 * Usage:
 *   npx tsx server/scripts/seedExitParams.ts
 *
 * Sprint: SPRINT-20260410-exit-improvement
 * AC13 / AC14: uses Mongoose .set() on strategy.params (Mongoose Map)
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { Agent } from '../models/Agent.js';

interface AgentSeed {
  agentId: string;
  atrTrailMultiplier: number;
  minHoldDays: number;
}

const SEEDS: AgentSeed[] = [
  { agentId: 'agent_01_vcp',       atrTrailMultiplier: 2.5, minHoldDays: 10 },
  { agentId: 'agent_02_breakout',  atrTrailMultiplier: 2.0, minHoldDays: 5  },
  { agentId: 'agent_07_oversold',  atrTrailMultiplier: 2.0, minHoldDays: 3  },
];

async function main(): Promise<void> {
  await connectDB();

  for (const seed of SEEDS) {
    const agent = await Agent.findOne({ agentId: seed.agentId });
    if (!agent) {
      console.error(`[seedExitParams] Agent '${seed.agentId}' not found — skipping`);
      continue;
    }

    // strategy.params is a Mongoose Map — always use .get()/.set() (MASTER.md)
    agent.strategy.params.set('atrTrailMultiplier', seed.atrTrailMultiplier);
    agent.strategy.params.set('minHoldDays', seed.minHoldDays);
    await agent.save();

    console.log(
      `[seedExitParams] ${seed.agentId}: ` +
      `atrTrailMultiplier=${agent.strategy.params.get('atrTrailMultiplier')} ` +
      `minHoldDays=${agent.strategy.params.get('minHoldDays')} ✓`
    );
  }

  await mongoose.disconnect();
  console.log('[seedExitParams] Done.');
  process.exit(0);
}

main().catch((err) => {
  console.error('[seedExitParams] Fatal error:', err);
  process.exit(1);
});
