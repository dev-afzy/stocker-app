#!/usr/bin/env node
/**
 * reviewTrades — Trade Reviewer
 * Reads backtest orders and produces a winner/loser feature comparison.
 *
 * Usage:
 *   npx tsx server/scripts/reviewTrades.ts
 *   npx tsx server/scripts/reviewTrades.ts --agent agent_01_vcp --runId bt_xxx
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { Order, IOrder } from '../models/Order.js';

function parseArgs(): { agentId: string | undefined; runId: string | undefined } {
  const args = process.argv.slice(2);
  let agentId: string | undefined;
  let runId: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--agent' && args[i + 1]) { agentId = args[i + 1]; i++; }
    if (args[i] === '--runId' && args[i + 1]) { runId = args[i + 1]; i++; }
  }
  return { agentId, runId };
}

function mean(arr: number[]): number {
  return arr.length > 0 ? arr.reduce((s, v) => s + v, 0) / arr.length : 0;
}

function formatPct(n: number): string {
  return (n * 100).toFixed(1) + '%';
}

async function main(): Promise<void> {
  const { agentId, runId } = parseArgs();
  await connectDB();

  const query: Record<string, unknown> = { isHistorical: true, dataSource: 'BACKTEST' };
  if (agentId) query['agentId'] = agentId;
  if (runId) query['backtestRunId'] = runId;

  const orders = await Order.find(query).lean() as IOrder[];

  if (orders.length === 0) {
    console.log('No orders found matching the query.');
    await mongoose.disconnect();
    return;
  }

  // Group by agentId
  const byAgent = new Map<string, IOrder[]>();
  for (const o of orders) {
    const key = o.agentId;
    if (!byAgent.has(key)) byAgent.set(key, []);
    byAgent.get(key)!.push(o);
  }

  for (const [agent, agentOrders] of byAgent.entries()) {
    const winners = agentOrders.filter(o => (o.pnlPct ?? 0) > 0);
    const losers = agentOrders.filter(o => (o.pnlPct ?? 0) <= 0);
    const winRate = agentOrders.length > 0 ? winners.length / agentOrders.length : 0;

    const avgWinAbs = mean(winners.map(o => o.pnlPct ?? 0));
    const avgLossAbs = mean(losers.map(o => Math.abs(o.pnlPct ?? 0)));
    const profitFactor = losers.length > 0 && avgLossAbs > 0
      ? (avgWinAbs * winners.length) / (avgLossAbs * losers.length)
      : Infinity;

    console.log(`\n${'='.repeat(60)}`);
    console.log(`AGENT: ${agent}  |  Total trades: ${agentOrders.length}  |  Win rate: ${formatPct(winRate)}  |  PF: ${isFinite(profitFactor) ? profitFactor.toFixed(2) : 'Inf'}`);
    console.log(`${'='.repeat(60)}`);

    // Exit reason breakdown
    const exitReasons = new Map<string, number>();
    for (const o of agentOrders) {
      const r = o.exitReason ?? 'UNKNOWN';
      exitReasons.set(r, (exitReasons.get(r) ?? 0) + 1);
    }
    console.log('\nExit reason breakdown:');
    for (const [reason, count] of [...exitReasons.entries()].sort((a, b) => b[1] - a[1])) {
      const tradesWithReason = agentOrders.filter(o => o.exitReason === reason);
      const avgPnl = mean(tradesWithReason.map(o => o.pnlPct ?? 0));
      console.log(`  ${reason.padEnd(20)} ${count} trades  avg P&L: ${avgPnl.toFixed(2)}%`);
    }

    if (winners.length > 0 && losers.length > 0) {
      console.log('\nWinner vs Loser comparison:');
      console.log(`  ${'Feature'.padEnd(25)} ${'Winners'.padEnd(15)} ${'Losers'.padEnd(15)}`);
      console.log(`  ${'-'.repeat(55)}`);
      console.log(`  ${'Avg P&L'.padEnd(25)} ${mean(winners.map(o => o.pnlPct ?? 0)).toFixed(2).padEnd(15)}% ${mean(losers.map(o => o.pnlPct ?? 0)).toFixed(2).padEnd(15)}%`);
      console.log(`  ${'Avg hold days'.padEnd(25)} ${mean(winners.map(o => o.holdingDays ?? 0)).toFixed(1).padEnd(15)} ${mean(losers.map(o => o.holdingDays ?? 0)).toFixed(1).padEnd(15)}`);
      console.log(`  ${'Avg position size'.padEnd(25)} ${formatPct(mean(winners.map(o => o.positionSizePct ?? 0))).padEnd(15)} ${formatPct(mean(losers.map(o => o.positionSizePct ?? 0))).padEnd(15)}`);

      // Setup string patterns — extract volume ratio if present (e.g. "volume 2.3x avg")
      const volPattern = /volume ([\d.]+)x/;
      const winnerVols = winners
        .map(o => { const m = volPattern.exec(o.setup ?? ''); return m ? parseFloat(m[1]) : null; })
        .filter((v): v is number => v !== null);
      const loserVols = losers
        .map(o => { const m = volPattern.exec(o.setup ?? ''); return m ? parseFloat(m[1]) : null; })
        .filter((v): v is number => v !== null);
      if (winnerVols.length > 0) {
        console.log(`  ${'Avg vol ratio (from setup)'.padEnd(25)} ${mean(winnerVols).toFixed(2).padEnd(15)}x ${loserVols.length > 0 ? mean(loserVols).toFixed(2) + 'x' : 'n/a'}`);
      }
    }

    // Holding days distribution
    type BucketKey = '1-5d' | '6-10d' | '11-20d' | '21+d';
    const holdBuckets: Record<BucketKey, number> = { '1-5d': 0, '6-10d': 0, '11-20d': 0, '21+d': 0 };
    for (const o of agentOrders) {
      const d = o.holdingDays ?? 0;
      if (d <= 5) holdBuckets['1-5d']++;
      else if (d <= 10) holdBuckets['6-10d']++;
      else if (d <= 20) holdBuckets['11-20d']++;
      else holdBuckets['21+d']++;
    }
    console.log('\nHolding days distribution:');
    const bucketEntries: Array<[BucketKey, number]> = Object.entries(holdBuckets) as Array<[BucketKey, number]>;
    for (const [bucket, count] of bucketEntries) {
      const tradesInBucket = agentOrders.filter(o => {
        const d = o.holdingDays ?? 0;
        if (bucket === '1-5d') return d <= 5;
        if (bucket === '6-10d') return d > 5 && d <= 10;
        if (bucket === '11-20d') return d > 10 && d <= 20;
        return d > 20;
      });
      const avgPnl = mean(tradesInBucket.map(o => o.pnlPct ?? 0));
      const winR = tradesInBucket.length > 0
        ? tradesInBucket.filter(o => (o.pnlPct ?? 0) > 0).length / tradesInBucket.length
        : 0;
      console.log(`  ${bucket.padEnd(8)} ${count} trades  avg P&L: ${avgPnl.toFixed(2)}%  win rate: ${formatPct(winR)}`);
    }
  }

  await mongoose.disconnect();
}

main().catch(err => {
  console.error('[reviewTrades] Fatal:', err);
  process.exit(1);
});
