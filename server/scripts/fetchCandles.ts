#!/usr/bin/env node
/**
 * fetchCandles — CLI script to fetch and store NIFTY 100 daily candles.
 *
 * Usage:
 *   npx tsx server/scripts/fetchCandles.ts
 *   npx tsx server/scripts/fetchCandles.ts --symbols RELIANCE,TCS --days 30
 *
 * AC1–10 of backtest-runner sprint.
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { BacktestCandle } from '../models/BacktestCandle.js';
import { growwFetch, NIFTY100_SYMBOLS, NIFTY500_EXTRA_SYMBOLS, NIFTY500_SYMBOLS, NIFTY_MIDCAP_150_ALL_SYMBOLS } from '../groww.js';

// ---------------------------------------------------------------------------
// Parse CLI arguments (AC8)
// --universe NIFTY100 (default) | NIFTY500 | NIFTY500_EXTRA | MIDCAP150
//   NIFTY100       — fetch the 100 existing symbols (original behaviour)
//   NIFTY500       — fetch all ~500 symbols (NIFTY100 + NIFTY500_EXTRA)
//   NIFTY500_EXTRA — fetch only the ~400 new symbols (avoids re-fetching NIFTY100)
//   MIDCAP150      — fetch the Nifty Midcap 150 symbols (agent_03 universe)
// NOTE: Daily Groww API quota is 5000 req/day. Fetching NIFTY500_EXTRA (~200 symbols)
//       consumes ~200 of those 5000 requests. Do not run on the same day as other
//       heavy API operations.
// ---------------------------------------------------------------------------

function parseArgs(): { symbols: string[]; days: number; universe: string } {
  const args = process.argv.slice(2);
  let symbols: string[] | null = null;
  let days = 1080; // Groww API maximum (AC3)
  let universe = 'NIFTY100';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--symbols' && args[i + 1]) {
      symbols = args[i + 1].split(',').map((s) => s.trim());
      i++;
    } else if (args[i] === '--days' && args[i + 1]) {
      days = parseInt(args[i + 1], 10);
      i++;
    } else if (args[i] === '--universe' && args[i + 1]) {
      universe = args[i + 1].toUpperCase();
      i++;
    }
  }

  // Resolve symbol list from universe if --symbols not provided
  if (!symbols) {
    if (universe === 'NIFTY500_EXTRA') {
      symbols = [...NIFTY500_EXTRA_SYMBOLS];
    } else if (universe === 'NIFTY500') {
      symbols = [...NIFTY500_SYMBOLS];
    } else if (universe === 'MIDCAP150') {
      symbols = [...NIFTY_MIDCAP_150_ALL_SYMBOLS];
    } else {
      symbols = [...NIFTY100_SYMBOLS];
      universe = 'NIFTY100';
    }
  }

  return { symbols, days, universe };
}

// ---------------------------------------------------------------------------
// Groww candle fetch for a single symbol
// ---------------------------------------------------------------------------

interface RawCandle {
  date: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

function toGrowwDate(d: Date): string {
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().replace('T', ' ').substring(0, 19);
}

async function fetchCandlesForSymbol(
  symbol: string,
  days: number
): Promise<RawCandle[]> {
  const now = new Date();
  const start = new Date(now.getTime() - days * 86_400_000);

  const payload = await growwFetch('/v1/historical/candle/range', {
    trading_symbol: symbol,
    exchange: 'NSE',
    segment: 'CASH',
    start_time: toGrowwDate(start),
    end_time: toGrowwDate(now),
    interval_in_minutes: '1440', // daily candles
  });

  const rawCandles = (
    payload['candles'] as [number, number, number, number, number, number][]
  ) ?? [];

  return rawCandles.map(([ts, open, high, low, close, volume]) => {
    // Normalise to midnight UTC (AC5)
    const dateStr = new Date(ts * 1000).toISOString().substring(0, 10);
    return {
      date: new Date(dateStr + 'T00:00:00Z'),
      open,
      high,
      low,
      close,
      volume,
    };
  });
}

// ---------------------------------------------------------------------------
// Liquidity filter (AC7-AC8)
// Tiered by symbol tier:
//   Nifty 100 symbols:       20d avg turnover > 100 Cr (unchanged)
//   Nifty 500 extra symbols: 20d avg turnover > 50 Cr  (lower threshold for midcaps)
// NOTE: Groww API does not provide delivery% in OHLCV data — delivery filter omitted.
// ---------------------------------------------------------------------------

function passesLiquidityFilter(candles: RawCandle[], minTurnoverCr: number): boolean {
  if (candles.length < 20) return false;

  const last20 = candles.slice(-20);

  // Turnover = close × volume (approximate daily traded value in ₹)
  const avgTurnover =
    last20.reduce((s, c) => s + c.close * c.volume, 0) / last20.length;

  const crore = 10_000_000; // 1 crore = 10M

  return avgTurnover >= minTurnoverCr * crore;
}

// ---------------------------------------------------------------------------
// Upsert candles using bulkWrite (AC6)
// ---------------------------------------------------------------------------

async function upsertCandles(
  symbol: string,
  candles: RawCandle[]
): Promise<number> {
  if (candles.length === 0) return 0;

  const ops = candles.map((c) => ({
    updateOne: {
      filter: {
        symbol,
        exchange: 'NSE' as const,
        interval: 'DAILY' as const,
        date: c.date,
      },
      update: {
        $set: {
          symbol,
          exchange: 'NSE' as const,
          interval: 'DAILY' as const,
          date: c.date,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: c.volume,
          fetchedAt: new Date(),
        },
      },
      upsert: true,
    },
  }));

  const result = await BacktestCandle.bulkWrite(ops, { ordered: false });
  return result.upsertedCount + result.modifiedCount;
}

// ---------------------------------------------------------------------------
// Rate limiting helpers (AC4)
// Max 10 req/s, 300 req/min → 120ms between requests, 1s pause every 10
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const { symbols, days, universe } = parseArgs();

  // Determine per-symbol liquidity threshold set
  // Nifty 100 symbols: 100 Cr, Midcap 150 symbols: 25 Cr, Nifty 500 extra symbols: 50 Cr
  const nifty100Set = new Set(NIFTY100_SYMBOLS);
  const midcap150Set = new Set(NIFTY_MIDCAP_150_ALL_SYMBOLS);

  console.log(
    `[fetchCandles] Starting fetch for ${symbols.length} symbols, ${days} days, universe=${universe}`
  );

  await connectDB();

  let totalCandles = 0;
  const failures: Array<{ symbol: string; error: string }> = [];

  for (let i = 0; i < symbols.length; i++) {
    const symbol = symbols[i];
    const progress = `${i + 1}/${symbols.length}`;
    // Tiered threshold: 100 Cr for Nifty 100, 25 Cr for Midcap 150, 50 Cr for extra symbols
    const minTurnoverCr = nifty100Set.has(symbol)
      ? 100
      : midcap150Set.has(symbol)
      ? 25
      : 50;

    try {
      const candles = await fetchCandlesForSymbol(symbol, days);

      if (candles.length === 0) {
        console.log(`[fetchCandles] ${symbol}: no candles returned (${progress})`);
      } else {
        // Liquidity filter — applied post-fetch based on fetched data (AC7-AC8)
        if (!passesLiquidityFilter(candles, minTurnoverCr)) {
          console.warn(
            `[fetchCandles] ${symbol}: SKIPPED — 20d avg turnover < ₹${minTurnoverCr}Cr (${progress})`
          );
        } else {
          const upserted = await upsertCandles(symbol, candles);
          totalCandles += candles.length;
          // AC7 progress log
          console.log(
            `[fetchCandles] ${symbol}: fetched ${candles.length} candles, upserted ${upserted} (${progress})`
          );
        }
      }
    } catch (err) {
      const msg = (err as Error).message;
      console.error(`[fetchCandles] ${symbol}: ERROR — ${msg} (${progress})`);
      failures.push({ symbol, error: msg });
      // AC9: log and continue — never abort
    }

    // Rate limiting (AC4): 120ms between requests
    await sleep(120);

    // 1s pause after every 10 requests
    if ((i + 1) % 10 === 0) {
      await sleep(1_000);
    }
  }

  // AC7: completion summary
  console.log(
    `[fetchCandles] Done. ${symbols.length} symbols, ${totalCandles} candles total, ${failures.length} failures.`
  );
  if (failures.length > 0) {
    console.log('[fetchCandles] Failed symbols:');
    for (const f of failures) {
      console.log(`  ${f.symbol}: ${f.error}`);
    }
  }

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error('[fetchCandles] Fatal error:', err);
  process.exit(1);
});
