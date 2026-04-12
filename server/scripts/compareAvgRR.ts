#!/usr/bin/env node
/**
 * Compare avgRR across backtest runs for the 3 sprint agents.
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { BacktestRun } from '../models/BacktestRun.js';

async function main(): Promise<void> {
  await connectDB();

  const agents = ['agent_01_vcp', 'agent_02_breakout', 'agent_07_oversold'];

  for (const agentId of agents) {
    // Get all completed runs sorted by completion time
    const runs = await BacktestRun.find({ agentId, status: 'COMPLETED' })
      .sort({ completedAt: -1 })
      .limit(4)
      .lean();

    console.log(`\n=== ${agentId} ===`);
    for (const run of runs) {
      const raw = run.metrics?.raw as Record<string, unknown> | undefined;
      const avgRR = raw?.avgRR as number | undefined;
      const totalTrades = raw?.totalTrades as number | undefined;
      const winRate = raw?.winRate as number | undefined;
      console.log(`  ${run.runId}: totalTrades=${totalTrades} winRate=${(winRate ?? 0).toFixed(1)}% avgRR=${avgRR != null ? (avgRR as number).toFixed(3) : 'n/a'}`);
    }
  }

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
