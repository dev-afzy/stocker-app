#!/usr/bin/env node
/**
 * seedAgent03 — inserts agent_03_trend_rider into MongoDB.
 *
 * Idempotent: skips if the agent already exists.
 *
 * Usage:
 *   npx tsx server/scripts/seedAgent03.ts
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { Agent } from '../models/Agent.js';

const AGENT_ID = 'agent_03_trend_rider';

const agent03Data = {
  agentId: AGENT_ID,
  name: 'Trend Rider',
  version: 1,
  marketRegime: 'BULLISH',
  holdingDays: { min: 7, max: 20 },
  strategy: {
    description: `I specialise in pullbacks to the rising 20 EMA in confirmed uptrends.
I enter when a stock in a clean uptrend (EMA20 > EMA50, price above both) pulls back
to touch or near-touch the 20 EMA on reduced volume, then closes green — holding the EMA.
My stop is just below the pullback wick. My targets are 1.5x and 2.5x the stop distance.
I only trade when the market regime is BULL. I focus on Nifty Midcap 150 stocks.
I require the 20 EMA to be rising (slope check over 5 days) — flat EMAs mean range-bound, not trend.
I avoid entries where RSI is below 40 (breakdown risk) or above 65 (overbought).`,
    params: {
      ema20Period: 20,
      ema50Period: 50,
      ema200Period: 200,
      minFitScore: 60,
      minRR: 2.0,
      maxRSI: 65,
      minRSI: 40,
      maxVix: 22,
      minTurnoverCr: 25,
      emaProximityPct: 0.02,
      emaHoldPct: 0.99,
      emaSlopeLookback: 5,
      minVolumePct: 0.8,
      positionSizePct: 0.12,
      minRSRank: 60,
      universe: 'MIDCAP150',
    },
    learningNotes: [],
    avoidConditions: [
      'EMA20 not rising (flat or declining slope over 5 days)',
      'Price closing more than 1% below EMA20',
      'RSI below 40 — broken down, not pulling back',
      'RSI above 65 — already extended, not a clean pullback',
      'Market regime not BULL — dormant in CORRECTION, BEAR, HIGH_VOL, RANGE_BOUND',
      'Earnings within 7 days',
      'VIX above 22',
    ],
    activationConditions:
      'Activate only in BULL regime. All other regimes: DORMANT. Full position size (1.0x) in BULL.',
  },
  constitution: {
    coreIdentity:
      'I am a trend-following pullback specialist. I buy dips in confirmed uptrends, not reversals. If the EMA is not rising, I sit out.',
    inviolableRules: [
      'Never enter when EMA20 is flat or declining',
      'Never enter when price closes more than 1% below EMA20',
      'Never enter in CORRECTION, BEAR, HIGH_VOL, or RANGE_BOUND regime',
      'Never enter with R:R below 2.0',
      'Stop loss is always below the pullback candle low — never above it',
    ],
  },
  stockRequirements: {
    minLiquidityTurnoverCr: 25,
    preferredStockTypes: ['INSTITUTIONAL_TRENDING', 'SECTOR_BETA'],
    avoidStockTypes: ['RETAIL_VOLATILE', 'ILLIQUID', 'NEWS_DRIVEN', 'RANGE_BOUND'],
    volatilityRange: { minATRPct: 0.8, maxATRPct: 4.0 },
    minPatternClarity: 0.6,
    maxGapFrequency: 0.12,
    maxPromoterPledging: 0.25,
    requiresHighInstitutional: false,
    requiresCleanTrend: true,
  },
  scanUniverse: ['NIFTY_MIDCAP150'],
  isBacktestable: true,
  backtestReliability: 'HIGH',
};

async function seedAgent03(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('[seedAgent03] MONGODB_URI not set');
    process.exit(1);
  }

  await mongoose.connect(uri);
  console.log('[seedAgent03] Connected to MongoDB');

  const existing = await Agent.findOne({ agentId: AGENT_ID });
  if (existing) {
    console.log(`[seedAgent03] Agent ${AGENT_ID} already exists -- skipping`);
    await mongoose.disconnect();
    process.exit(0);
  }

  await Agent.create(agent03Data);
  console.log(`[seedAgent03] Created agent: ${agent03Data.name} (${AGENT_ID})`);

  await mongoose.disconnect();
  process.exit(0);
}

seedAgent03().catch((err) => {
  console.error('[seedAgent03] Error:', err);
  process.exit(1);
});
