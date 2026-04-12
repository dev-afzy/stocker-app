#!/usr/bin/env node
import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { Order } from '../models/Order.js';
import { BacktestRun } from '../models/BacktestRun.js';

const RUNS: Array<{ runId: string; minHoldDays: number; prevRunId: string }> = [
  { runId: 'bt_agent_01_vcp_20260409_003',       minHoldDays: 10, prevRunId: 'bt_agent_01_vcp_20260409_002'       },
  { runId: 'bt_agent_02_breakout_20260409_006',  minHoldDays: 5,  prevRunId: 'bt_agent_02_breakout_20260409_002'  },
  { runId: 'bt_agent_07_oversold_20260409_005',  minHoldDays: 3,  prevRunId: 'bt_agent_07_oversold_20260409_002'  },
];

async function main(): Promise<void> {
  await connectDB();
  for (const { runId, minHoldDays, prevRunId } of RUNS) {
    const orders = await Order.find({ backtestRunId: runId }).lean();
    const atr = orders.filter(o => o.exitReason === 'ATR_TRAILING_STOP');
    const old = orders.filter(o => o.exitReason === 'TRAILING_STOP');
    const viol = atr.filter(o => (o.holdingDays ?? 0) < minHoldDays);

    const newRun = await BacktestRun.findOne({ runId }).lean();
    const prevRun = await BacktestRun.findOne({ runId: prevRunId }).lean();
    const newAvgRR = (newRun?.metrics?.raw as Record<string, unknown> | undefined)?.avgRR as number | undefined;
    const prevAvgRR = (prevRun?.metrics?.raw as Record<string, unknown> | undefined)?.avgRR as number | undefined;

    const reasonCounts: Record<string, number> = {};
    for (const o of orders) { const r = o.exitReason ?? 'unknown'; reasonCounts[r] = (reasonCounts[r] ?? 0) + 1; }

    console.log(`\n=== ${runId} ===`);
    console.log(`  ATR_TRAILING_STOP: ${atr.length}  |  old TRAILING_STOP: ${old.length} (must 0)  |  violations: ${viol.length} (must 0)`);
    console.log(`  avgRR: prev=${prevAvgRR?.toFixed(3) ?? 'n/a'}  new=${newAvgRR?.toFixed(3) ?? 'n/a'}  ${(newAvgRR ?? 0) > (prevAvgRR ?? 0) ? 'IMPROVED' : 'NOT IMPROVED'}`);
    for (const [r, c] of Object.entries(reasonCounts)) console.log(`    ${r}: ${c}`);
  }
  await mongoose.disconnect();
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
