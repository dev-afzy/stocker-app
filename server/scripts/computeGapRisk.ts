#!/usr/bin/env node
/**
 * computeGapRisk — Identifies symbols with high gap-down frequency from BacktestCandle data.
 *
 * A gap-down is defined as: open < prior_close × 0.97 (gap down > 3%)
 * Gap frequency = gap_count / total_trading_days (candles with a prior candle)
 *
 * Suggested blacklist threshold: gap frequency > 12%
 *
 * Usage:
 *   npx tsx server/scripts/computeGapRisk.ts
 *   npx tsx server/scripts/computeGapRisk.ts --threshold 0.12 --days 365
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { BacktestCandle } from '../models/BacktestCandle.js';
import { Order } from '../models/Order.js';
import { GapRiskScore } from '../models/GapRiskScore.js';

// ---------------------------------------------------------------------------
// Parse CLI args
// ---------------------------------------------------------------------------

function parseArgs(): { threshold: number; days: number } {
  const args = process.argv.slice(2);
  let threshold = 0.12;
  let days = 365;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--threshold' && args[i + 1]) {
      threshold = parseFloat(args[i + 1]);
      i++;
    } else if (args[i] === '--days' && args[i + 1]) {
      days = parseInt(args[i + 1], 10);
      i++;
    }
  }
  return { threshold, days };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const { threshold, days } = parseArgs();
  await connectDB();
  try {

  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  console.log(`[computeGapRisk] Fetching DAILY candles since ${cutoff.toISOString().slice(0, 10)}...`);

  // Fetch all DAILY candles in range, sorted by symbol + date
  const candles = await BacktestCandle.find({
    interval: 'DAILY',
    exchange: 'NSE',
    date: { $gte: cutoff },
  })
    .sort({ symbol: 1, date: 1 })
    .select('symbol date open close')
    .lean();

  console.log(`[computeGapRisk] Loaded ${candles.length} candle records across symbols.`);

  // Group candles by symbol
  const bySymbol = new Map<string, Array<{ date: Date; open: number; close: number }>>();
  for (const c of candles) {
    const sym = (c as { symbol: string; date: Date; open?: number; close?: number }).symbol;
    const open = (c as { open?: number }).open ?? 0;
    const close = (c as { close?: number }).close ?? 0;
    const date = (c as { date: Date }).date;
    if (!bySymbol.has(sym)) bySymbol.set(sym, []);
    bySymbol.get(sym)!.push({ date, open, close });
  }

  // Compute gap-down frequency and average magnitude per symbol
  interface GapStats {
    symbol: string;
    totalDays: number;      // candles with a prior candle
    gapDowns: number;
    gapFreq: number;
    avgGapMagnitude: number; // average |gap pct| for gap-down events (>3%)
  }

  const stats: GapStats[] = [];

  for (const [symbol, symbolCandles] of bySymbol.entries()) {
    if (symbolCandles.length < 5) continue; // too few candles — skip
    let totalDays = 0;
    let gapDowns = 0;
    let totalGapMagnitude = 0;
    for (let i = 1; i < symbolCandles.length; i++) {
      const priorClose = symbolCandles[i - 1].close;
      const todayOpen = symbolCandles[i].open;
      if (priorClose <= 0 || todayOpen <= 0) continue;
      totalDays++;
      const gapPct = (todayOpen - priorClose) / priorClose * 100;
      if (gapPct < -3) { // gap down > 3%
        gapDowns++;
        totalGapMagnitude += Math.abs(gapPct);
      }
    }
    if (totalDays < 20) continue; // insufficient sample
    stats.push({
      symbol,
      totalDays,
      gapDowns,
      gapFreq: gapDowns / totalDays,
      avgGapMagnitude: gapDowns > 0 ? totalGapMagnitude / gapDowns : 0,
    });
  }

  // Sort by gap frequency descending
  stats.sort((a, b) => b.gapFreq - a.gapFreq);

  // Compute normalized scores (AC9)
  // Both dimensions normalised relative to the max in the current dataset.
  const maxGapFrequency = stats.length > 0 ? Math.max(...stats.map(s => s.gapFreq)) : 1;
  const maxAvgGapMagnitude = stats.length > 0 ? Math.max(...stats.map(s => s.avgGapMagnitude)) : 1;

  const statsWithScore = stats.map(s => {
    const gapFreqNorm = maxGapFrequency > 0 ? Math.min(s.gapFreq / maxGapFrequency * 100, 100) : 0;
    const avgMagNorm = maxAvgGapMagnitude > 0 ? Math.min(s.avgGapMagnitude / maxAvgGapMagnitude * 100, 100) : 0;
    const score = Math.round(gapFreqNorm * 0.6 + avgMagNorm * 0.4);
    return { ...s, score };
  });

  // Print full table
  console.log('\n=== Gap-Down Frequency Table (>3% gap from prior close) ===');
  console.log(
    `${'Symbol'.padEnd(16)} ${'TotalDays'.padEnd(10)} ${'GapDowns'.padEnd(10)} ${'GapFreq%'.padEnd(10)} ${'AvgGapMag%'.padEnd(12)} ${'Score'.padEnd(8)}`
  );
  console.log('-'.repeat(72));
  for (const s of statsWithScore) {
    const flag = s.gapFreq > threshold ? ' <-- BLACKLIST CANDIDATE' : '';
    console.log(
      `${s.symbol.padEnd(16)} ${String(s.totalDays).padEnd(10)} ${String(s.gapDowns).padEnd(10)} ${(s.gapFreq * 100).toFixed(2).padEnd(10)} ${s.avgGapMagnitude.toFixed(2).padEnd(12)} ${String(s.score).padEnd(8)}${flag}`
    );
  }

  // Persist scores to GapRiskScore collection (AC9)
  if (statsWithScore.length > 0) {
    try {
      const bulkOps = statsWithScore.map(s => ({
        updateOne: {
          filter: { symbol: s.symbol },
          update: {
            $set: {
              symbol: s.symbol,
              gapFrequency: s.gapFreq,
              avgGapMagnitude: s.avgGapMagnitude,
              score: s.score,
              tradingDays: s.totalDays,
              gapCount: s.gapDowns,
              computedAt: new Date(),
            },
          },
          upsert: true,
        },
      }));
      const result = await GapRiskScore.bulkWrite(bulkOps);
      console.log(
        `[computeGapRisk] Persisted ${statsWithScore.length} scores to GapRiskScore collection ` +
        `(upserted: ${result.upsertedCount}, modified: ${result.modifiedCount})`
      );
    } catch (persistErr) {
      console.error('[computeGapRisk] Failed to persist scores:', (persistErr as Error).message);
    }
  }

  // Identify candidates above threshold
  const candidates = statsWithScore.filter((s) => s.gapFreq > threshold);
  console.log(`\n=== Suggested Blacklist (gap frequency > ${(threshold * 100).toFixed(0)}%) ===`);
  console.log(`Found ${candidates.length} candidates.`);

  if (candidates.length === 0) {
    console.log('No symbols exceed the threshold.');
    return; // finally block will disconnect
  }

  // Verify against MongoDB P&L for each candidate
  console.log('\n=== P&L Verification for Candidates ===');
  console.log(
    `${'Symbol'.padEnd(16)} ${'GapFreq%'.padEnd(12)} ${'Trades'.padEnd(8)} ${'WinRate'.padEnd(10)} ${'TotalPnlAbs'.padEnd(14)} ${'Verdict'}`
  );
  console.log('-'.repeat(75));

  const confirmedBlacklist: string[] = [];

  for (const cand of candidates) {
    const orders = await Order.find({
      isHistorical: true,
      dataSource: 'BACKTEST',
      symbol: cand.symbol,
      status: { $ne: 'OPEN' },
    })
      .select('pnlAbsolute pnlPct')
      .lean();

    const totalTrades = orders.length;
    if (totalTrades === 0) {
      console.log(
        `${cand.symbol.padEnd(16)} ${(cand.gapFreq * 100).toFixed(2).padEnd(12)} ${'0'.padEnd(8)} ${'N/A'.padEnd(10)} ${'N/A'.padEnd(14)} SKIP (no trades)`
      );
      continue;
    }

    const wins = orders.filter((o) => ((o as { pnlAbsolute?: number }).pnlAbsolute ?? 0) > 0).length;
    const winRate = wins / totalTrades;
    const totalPnlAbs = orders.reduce(
      (sum, o) => sum + ((o as { pnlAbsolute?: number }).pnlAbsolute ?? 0),
      0
    );

    // Confirm for blacklist: negative or near-zero total P&L (< ₹500 positive)
    const shouldBlacklist = totalPnlAbs < 500;
    const verdict = shouldBlacklist ? 'ADD TO BLACKLIST' : 'SKIP (positive P&L)';
    if (shouldBlacklist) confirmedBlacklist.push(cand.symbol);

    console.log(
      `${cand.symbol.padEnd(16)} ${(cand.gapFreq * 100).toFixed(2).padEnd(12)} ${String(totalTrades).padEnd(8)} ${(winRate * 100).toFixed(1).padEnd(10)} ${totalPnlAbs.toFixed(0).padEnd(14)} ${verdict}`
    );
  }

  console.log('\n=== Final Confirmed Blacklist Additions ===');
  if (confirmedBlacklist.length === 0) {
    console.log('No new symbols to add — all candidates have positive backtest P&L.');
  } else {
    console.log(
      `Add the following to SYMBOL_BLACKLIST in server/backtest/runner.ts with comment: // High gap-down frequency (>12% of days gap >3%)`
    );
    console.log(confirmedBlacklist.map((s) => `  '${s}',`).join('\n'));
  }

  } finally {
    await mongoose.disconnect();
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('[computeGapRisk] Fatal error:', err);
  process.exit(1);
});
