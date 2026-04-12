#!/usr/bin/env node
/**
 * seedAgent12Gap — Seeds agent_12_gap into the agents collection.
 *
 * Usage:
 *   npx tsx server/scripts/seedAgent12Gap.ts
 *
 * Idempotent: uses upsert so it's safe to run multiple times.
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { Agent } from '../models/Agent.js';

async function main(): Promise<void> {
  await connectDB();

  const agentId = 'agent_12_gap';

  const existing = await Agent.findOne({ agentId });
  if (existing) {
    console.log(`[seedAgent12Gap] '${agentId}' already exists (v${existing.version}) — skipping insert.`);
    console.log('[seedAgent12Gap] To update params, use updateV3Final pattern instead.');
    await mongoose.disconnect();
    return;
  }

  const agent = new Agent({
    agentId,
    name: 'Gap Trader',
    version: 1,
    marketRegime: 'BULLISH',
    holdingDays: { min: 1, max: 10 },
    strategy: {
      description: 'Trades breakaway and continuation gaps on high volume. ' +
        'BREAKAWAY: gap above 20d resistance with 2x+ volume — thesis is strong institutional entry. ' +
        'CONTINUATION: gap in established uptrend with 1.5x+ volume. ' +
        'Stop below gap fill (prior close). Exit if gap fills — thesis immediately broken.',
      params: new Map<string, unknown>(Object.entries({
        minGapPct: 0.02,
        breakawayVolumeMultiplier: 2.0,
        continuationVolumeMultiplier: 1.5,
        minRR: 2.0,
        maxPriorRunup: 0.30,
        rsiMax: 75,
        positionSizePct: 0.1,
      })),
      learningNotes: [],
      avoidConditions: [
        'Avoid gaps on ex-dividend dates — price drop is mechanical not directional',
        'Avoid if prior 20d runup > 30% (exhaustion gap risk)',
      ],
      activationConditions: 'Active in BULL and RANGE_BOUND regimes only',
    },
    constitution: {
      coreIdentity: 'Gap trader exploiting institutional entry via price gaps on high volume',
      inviolableRules: [
        'Never hold through a complete gap fill — if gap fills, exit immediately',
        'Only trade upward gaps — never short-side continuation gaps',
        'Volume confirmation is mandatory — no signal without volume spike',
      ],
    },
    stockRequirements: {
      minLiquidityTurnoverCr: 25,
      preferredStockTypes: ['LARGE_CAP', 'MID_CAP'],
      avoidStockTypes: ['PENNY', 'ILLIQUID'],
      volatilityRange: { minATRPct: 0.005, maxATRPct: 0.04 },
      minPatternClarity: 0.6,
      maxGapFrequency: 0.15,
      maxPromoterPledging: 30,
      requiresHighInstitutional: false,
      requiresCleanTrend: false,
    },
    scanUniverse: ['NIFTY100'],
    performance: {
      totalTrades: 0,
      wins: 0,
      losses: 0,
      breakevens: 0,
      winRate: 0,
      avgWinPct: 0,
      avgLossPct: 0,
      profitFactor: 0,
      avgHoldingDays: 0,
      maxConsecutiveLosses: 0,
      maxConsecutiveWins: 0,
      maxDrawdown: 0,
      byRegime: {
        BULLISH: { trades: 0, winRate: 0, profitFactor: 0 },
        BEARISH: { trades: 0, winRate: 0, profitFactor: 0 },
        VOLATILE: { trades: 0, winRate: 0, profitFactor: 0 },
      },
      byFitScore: {
        high: { trades: 0, winRate: 0 },
        medium: { trades: 0, winRate: 0 },
        low: { trades: 0, winRate: 0 },
      },
    },
    status: 'ACTIVE',
    strategyHistory: [],
    isBacktestable: true,
    backtestReliability: 'HIGH',
    createdAt: new Date(),
  });

  await agent.save();
  console.log(`[seedAgent12Gap] Created '${agentId}' (Gap Trader) successfully.`);

  await mongoose.disconnect();
}

main().catch(err => {
  console.error('[seedAgent12Gap] Fatal:', err);
  process.exit(1);
});
