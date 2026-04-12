#!/usr/bin/env node
import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { Order } from '../models/Order.js';
import { BacktestRun } from '../models/BacktestRun.js';

async function main(): Promise<void> {
  await connectDB();

  // Check prior runs (pre-sprint) for comparison
  const priorRuns = [
    'bt_agent_01_vcp_20260409_002',
    'bt_agent_02_breakout_20260409_002',
    'bt_agent_07_oversold_20260409_002',
  ];

  const newRuns = [
    'bt_agent_01_vcp_20260409_003',
    'bt_agent_02_breakout_20260409_004',
    'bt_agent_07_oversold_20260409_003',
  ];

  console.log('\n=== PRIOR RUNS (pre-sprint) ===');
  for (const runId of priorRuns) {
    const orders = await Order.find({ backtestRunId: runId }).lean();
    const run = await BacktestRun.findOne({ runId }).lean();
    const raw = run?.metrics?.raw as Record<string, unknown> | undefined;
    const reasonCounts: Record<string, number> = {};
    for (const o of orders) {
      const r = o.exitReason ?? 'unknown';
      reasonCounts[r] = (reasonCounts[r] ?? 0) + 1;
    }
    console.log(`\n${runId} (avgRR=${(raw?.avgRR as number | undefined)?.toFixed(3) ?? 'n/a'})`);
    for (const [r, c] of Object.entries(reasonCounts)) console.log(`  ${r}: ${c}`);
  }

  console.log('\n=== NEW RUNS (this sprint) ===');
  for (const runId of newRuns) {
    const orders = await Order.find({ backtestRunId: runId }).lean();
    const run = await BacktestRun.findOne({ runId }).lean();
    const raw = run?.metrics?.raw as Record<string, unknown> | undefined;
    const reasonCounts: Record<string, number> = {};
    for (const o of orders) {
      const r = o.exitReason ?? 'unknown';
      reasonCounts[r] = (reasonCounts[r] ?? 0) + 1;
    }
    console.log(`\n${runId} (avgRR=${(raw?.avgRR as number | undefined)?.toFixed(3) ?? 'n/a'})`);
    for (const [r, c] of Object.entries(reasonCounts)) console.log(`  ${r}: ${c}`);
  }

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => { console.error(err); process.exit(1); });
