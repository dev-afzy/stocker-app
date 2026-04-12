#!/usr/bin/env node
import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { Order } from '../models/Order.js';

async function main(): Promise<void> {
  await connectDB();

  const runId = 'bt_agent_02_breakout_20260409_003';
  const orders = await Order.find({ backtestRunId: runId }).lean();

  // Group by exitReason
  const reasonCounts: Record<string, number> = {};
  for (const o of orders) {
    const r = o.exitReason ?? 'unknown';
    reasonCounts[r] = (reasonCounts[r] ?? 0) + 1;
  }

  console.log(`\n=== ${runId} exit reason breakdown ===`);
  for (const [reason, count] of Object.entries(reasonCounts)) {
    console.log(`  ${reason}: ${count}`);
  }
  console.log(`  Total: ${orders.length}`);

  // Show avg holding days per reason
  for (const reason of Object.keys(reasonCounts)) {
    const subset = orders.filter((o) => o.exitReason === reason);
    const avgHold = subset.reduce((s, o) => s + (o.holdingDays ?? 0), 0) / subset.length;
    console.log(`  ${reason} avgHoldDays: ${avgHold.toFixed(1)}`);
  }

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
