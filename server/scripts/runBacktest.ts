#!/usr/bin/env node
/**
 * runBacktest — CLI script for manual backtest invocation.
 *
 * Usage:
 *   npx tsx server/scripts/runBacktest.ts --agent agent_01_vcp --start 2024-01-01 --end 2025-12-31
 *
 * Creates a BacktestRun document, runs the backtest, prints a summary.
 * AC21
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { BacktestRun } from '../models/BacktestRun.js';
import { Agent } from '../models/Agent.js';
import { runBacktest } from '../backtest/runner.js';

// ---------------------------------------------------------------------------
// Parse CLI arguments
// ---------------------------------------------------------------------------

interface CliArgs {
  agentId: string;
  start: string;
  end: string;
}

function parseArgs(): CliArgs {
  const args = process.argv.slice(2);
  let agentId = '';
  let start = '';
  let end = '';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--agent' && args[i + 1]) {
      agentId = args[i + 1];
      i++;
    } else if (args[i] === '--start' && args[i + 1]) {
      start = args[i + 1];
      i++;
    } else if (args[i] === '--end' && args[i + 1]) {
      end = args[i + 1];
      i++;
    }
  }

  if (!agentId || !start || !end) {
    console.error(
      'Usage: npx tsx server/scripts/runBacktest.ts --agent <agentId> --start <YYYY-MM-DD> --end <YYYY-MM-DD>'
    );
    process.exit(1);
  }

  return { agentId, start, end };
}

// ---------------------------------------------------------------------------
// Generate run ID (mirrors logic in backtestRuns route)
// ---------------------------------------------------------------------------

async function generateRunId(agentId: string, dateStr: string): Promise<string> {
  const prefix = `bt_${agentId}_${dateStr}_`;
  const latest = await BacktestRun.findOne(
    { runId: { $regex: `^${prefix.replace(/_/g, '\\_')}` } },
    { runId: 1 },
    { sort: { runId: -1 } }
  ).lean();

  let nextSeq = 1;
  if (latest) {
    const parts = (latest as { runId: string }).runId.split('_');
    const lastPart = parts[parts.length - 1];
    const parsed = parseInt(lastPart, 10);
    if (!isNaN(parsed)) nextSeq = parsed + 1;
  }
  return `${prefix}${String(nextSeq).padStart(3, '0')}`;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const { agentId, start, end } = parseArgs();
  const startDate = new Date(start + 'T00:00:00Z');
  const endDate = new Date(end + 'T00:00:00Z');

  if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
    console.error('[runBacktest] Invalid date format. Use YYYY-MM-DD.');
    process.exit(1);
  }
  if (startDate >= endDate) {
    console.error('[runBacktest] start must be before end.');
    process.exit(1);
  }

  await connectDB();

  const agent = await Agent.findOne({ agentId });
  if (!agent) {
    console.error(`[runBacktest] Agent '${agentId}' not found in DB.`);
    process.exit(1);
  }

  // Build params snapshot from Mongoose Map
  const paramsSnapshot: Record<string, unknown> = {};
  if (agent.strategy.params) {
    for (const [k, v] of agent.strategy.params.entries()) {
      paramsSnapshot[k] = v;
    }
  }

  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
  const runId = await generateRunId(agentId, dateStr);

  const survivorshipNote =
    'Backtest results are subject to survivorship bias. Only stocks that existed ' +
    'and were liquid during the test period are included. Past performance does ' +
    'not guarantee future results.';

  const run = new BacktestRun({
    runId,
    agentId,
    agentName: agent.name,
    agentVersion: agent.version,
    agentParamsSnapshot: paramsSnapshot,
    strategyDescriptionSnapshot: agent.strategy.description,
    dateRange: { start: startDate, end: endDate },
    description: `CLI run for ${agentId} ${start} → ${end}`,
    status: 'RUNNING',
    survivorshipNote,
    startedAt: new Date(),
  });

  await run.save();
  console.log(`[runBacktest] Created run ${runId}`);
  console.log(`[runBacktest] Running ${agentId} from ${start} to ${end}...`);

  try {
    const completed = await runBacktest(
      agentId,
      { start: startDate, end: endDate },
      undefined,
      runId
    );

    const raw = completed.metrics?.raw;
    console.log('\n=== Backtest Summary ===');
    console.log(`Run ID:          ${completed.runId}`);
    console.log(`Agent:           ${completed.agentId}`);
    console.log(`Status:          ${completed.status}`);
    console.log(`Duration:        ${((completed.durationMs ?? 0) / 1000).toFixed(1)}s`);
    console.log(`Total trades:    ${raw?.totalTrades ?? 0}`);
    console.log(`Win rate:        ${(raw?.winRate ?? 0).toFixed(1)}%`);
    console.log(`Profit factor:   ${raw?.profitFactor != null ? (isFinite(raw.profitFactor) ? raw.profitFactor.toFixed(2) : 'Inf') : '0'}`);
    console.log(`Max drawdown:    ${(raw?.maxDrawdown ?? 0).toFixed(2)}%`);
    console.log(`Sharpe ratio:    ${(raw?.sharpeRatio ?? 0).toFixed(2)}`);
    console.log(`Avg hold days:   ${(raw?.avgHoldDays ?? 0).toFixed(1)}`);
    console.log(`Avg win:         ${(raw?.avgWinPct ?? 0).toFixed(2)}%`);
    console.log(`Avg loss:        -${(raw?.avgLossPct ?? 0).toFixed(2)}%`);
    console.log(`Max consec loss: ${raw?.maxConsecutiveLosses ?? 0}`);

    const adj = completed.metrics?.adjusted;
    console.log('\n--- Adjusted (40% haircut) ---');
    console.log(`Win rate (adj):       ${(adj?.winRate ?? 0).toFixed(1)}%`);
    console.log(`Profit factor (adj):  ${adj?.profitFactor != null ? (isFinite(adj.profitFactor) ? adj.profitFactor.toFixed(2) : 'Inf') : '0'}`);
  } catch (err) {
    console.error('[runBacktest] Run failed:', (err as Error).message);
    process.exit(1);
  }

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error('[runBacktest] Fatal error:', err);
  process.exit(1);
});
