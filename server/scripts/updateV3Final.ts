#!/usr/bin/env node
/**
 * Final v3 param update for all three agents.
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { Agent } from '../models/Agent.js';

const FINAL_PARAMS: Record<string, Record<string, unknown>> = {
  agent_02_breakout: {
    consolidationDays: 5,
    consolidationPct: 0.06,
    breakoutVolumeMultiplier: 1.8,
    maxEntryChase: 0.008,
    minRR: 2.5,
    maxRSI: 60,
    positionSizePct: 0.1,
  },
  agent_07_oversold: {
    maxRSI: 35,
    minVolumeMultiplier: 1.5,
    maxSupportDistance: 0.03,
    stopDistancePct: 0.03,
    minRR: 2.0,
    minSupportTouches: 1,
    minHammerRatio: 0.35,
    positionSizePct: 0.1,
  },
  agent_11_range: {
    minZoneTouches: 4,
    targetProfitPct: 0.06,
    maxStopDistance: 0.025,
    zoneTolerance: 0.015,
    minRR: 2.0,
    minZoneAgeDays: 7,
    minLastTouchGap: 3,
    positionSizePct: 0.1,
  },
};

async function main(): Promise<void> {
  await connectDB();

  for (const [agentId, params] of Object.entries(FINAL_PARAMS)) {
    const agent = await Agent.findOne({ agentId });
    if (!agent) {
      console.error(`Agent '${agentId}' not found — skipping`);
      continue;
    }

    for (const [key, value] of Object.entries(params)) {
      agent.strategy.params.set(key, value);
    }

    await agent.save();
    console.log(`[final] ${agentId} v${agent.version}: params synced`);
  }

  await mongoose.disconnect();
  console.log('[final] Done.');
}

main().catch((err) => {
  console.error('[final] Fatal:', err);
  process.exit(1);
});
