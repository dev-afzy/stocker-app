#!/usr/bin/env node
/**
 * updateAgentModes — patches agent modes for live trading awareness.
 *
 * Changes:
 *   agent_07_oversold:    strategy.params.paperOnly = true
 *                         (signal-monitor only; oversized wins inflate PF)
 *   agent_03_trend_rider: strategy.params.positionSizePct = 0.06
 *                         (half position: 6% instead of 12%; reduces exposure
 *                          in trending markets where ATR can be high)
 *
 * Usage:
 *   npx tsx server/scripts/updateAgentModes.ts
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { Agent } from '../models/Agent.js';

async function main(): Promise<void> {
  await connectDB();

  // Agent 07: set paperOnly flag
  const res07 = await Agent.updateOne(
    { agentId: 'agent_07_oversold' },
    {
      $set: {
        'strategy.params.paperOnly': true,
      },
    }
  );
  console.log(
    `[updateAgentModes] agent_07_oversold paperOnly=true — matched=${res07.matchedCount} modified=${res07.modifiedCount}`
  );

  // Agent 03: half position size (6% instead of 12%)
  const res03 = await Agent.updateOne(
    { agentId: 'agent_03_trend_rider' },
    {
      $set: {
        'strategy.params.positionSizePct': 0.06,
      },
    }
  );
  console.log(
    `[updateAgentModes] agent_03_trend_rider positionSizePct=0.06 — matched=${res03.matchedCount} modified=${res03.modifiedCount}`
  );

  // Verify
  const agent07 = await Agent.findOne({ agentId: 'agent_07_oversold' }).lean();
  const agent03 = await Agent.findOne({ agentId: 'agent_03_trend_rider' }).lean();

  if (agent07) {
    const params07 = (agent07 as { strategy: { params?: Map<string, unknown> } }).strategy.params;
    const paperOnly = params07 instanceof Map ? params07.get('paperOnly') : (params07 as Record<string, unknown> | undefined)?.['paperOnly'];
    console.log(`[updateAgentModes] agent_07_oversold.paperOnly verified: ${paperOnly}`);
  }
  if (agent03) {
    const params03 = (agent03 as { strategy: { params?: Map<string, unknown> } }).strategy.params;
    const sizePct = params03 instanceof Map ? params03.get('positionSizePct') : (params03 as Record<string, unknown> | undefined)?.['positionSizePct'];
    console.log(`[updateAgentModes] agent_03_trend_rider.positionSizePct verified: ${sizePct}`);
  }

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error('[updateAgentModes] Fatal error:', err);
  process.exit(1);
});
