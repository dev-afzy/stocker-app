/**
 * liveCandleFetchJob — fetch today's OHLCV candles for the full universe.
 *
 * Called by dailyRunner.ts as its first step (not a standalone cron) to avoid
 * a race condition between two crons at 09:30 IST.
 *
 * Design decisions:
 * - Accepts an optional symbol list override for testing (QA gate passes a subset).
 * - Skips on market holidays via isMarketHoliday().
 * - Rate-limited to 8 concurrent Groww calls; 100ms delay between batches.
 * - Each symbol gets up to 3 attempts with 2-second backoff.
 * - Upserts into BacktestCandle using bulkWrite on { symbol, exchange, interval, date }.
 * - Returns { aborted: true } if >50% of symbols fail — caller (dailyRunner) must
 *   skip signal generation and write dataQuality: 'DEGRADED' to DailyRunState.
 * - LEARNINGS.md: midnight UTC normalisation — new Date(dateStr + 'T00:00:00Z').
 */

import dayjs from 'dayjs';
import { growwFetch } from '../groww.js';
import { growwBreaker } from '../lib/circuitBreaker.js';
import { isMarketHoliday } from '../lib/marketHoliday.js';
import { ALL_UNIVERSE_SYMBOLS } from '../lib/universes.js';
import { BacktestCandle } from '../models/BacktestCandle.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FetchLiveCandlesResult {
  total: number;
  fetched: number;
  failed: number;
  skipped: number;
  aborted?: boolean;
  failedSymbols: string[];
}

interface GrowwCandlePayload {
  candles?: Array<[string, number, number, number, number, number]>;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

const BATCH_SIZE = 8;
const BATCH_DELAY_MS = 100;
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 2000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchCandleForSymbol(
  symbol: string,
  todayDateStr: string // YYYY-MM-DD
): Promise<{ open: number; high: number; low: number; close: number; volume: number } | null> {
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    if (!growwBreaker.check()) {
      console.warn(`[liveCandleFetch] Circuit breaker OPEN — skipping ${symbol}`);
      return null;
    }

    try {
      const payload = await growwFetch('/v1/historical/candle/range', {
        trading_symbol: symbol,
        exchange: 'NSE',
        interval: '1d',
        start_date: todayDateStr,
        end_date: todayDateStr,
      }) as GrowwCandlePayload;

      const candles = payload?.candles;
      if (!candles || candles.length === 0) {
        // Market may not have opened yet or symbol has no data for today
        console.warn(`[liveCandleFetch] No candle data for ${symbol} on ${todayDateStr}`);
        return null;
      }

      // Groww candle format: [timestamp, open, high, low, close, volume]
      const [, open, high, low, close, volume] = candles[candles.length - 1];
      return { open, high, low, close, volume };
    } catch (err) {
      if (attempt < MAX_RETRIES) {
        console.warn(
          `[liveCandleFetch] ${symbol} attempt ${attempt}/${MAX_RETRIES} failed: ${(err as Error).message} — retrying in ${RETRY_DELAY_MS}ms`
        );
        await sleep(RETRY_DELAY_MS);
      } else {
        console.warn(
          `[liveCandleFetch] ${symbol} all ${MAX_RETRIES} attempts failed: ${(err as Error).message}`
        );
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Exported function
// ---------------------------------------------------------------------------

/**
 * Fetch today's OHLCV candle for every symbol and upsert into BacktestCandle.
 *
 * @param symbolOverride  Optional list of symbols to fetch — used by QA tests.
 *                        Defaults to ALL_UNIVERSE_SYMBOLS (~250 symbols).
 */
export async function fetchLiveCandles(
  symbolOverride?: string[]
): Promise<FetchLiveCandlesResult> {
  const today = new Date();

  if (isMarketHoliday(today)) {
    const todayStr = dayjs(today).format('YYYY-MM-DD');
    console.log(`[liveCandleFetch] Market holiday on ${todayStr} — skipping candle fetch`);
    return { total: 0, fetched: 0, failed: 0, skipped: 0, failedSymbols: [] };
  }

  const todayDateStr = dayjs(today).format('YYYY-MM-DD');
  // Midnight UTC normalisation per LEARNINGS.md — prevents duplicate documents
  // caused by millisecond-precision Date comparisons in the unique index.
  const todayDateUTC = new Date(todayDateStr + 'T00:00:00Z');

  const symbols = symbolOverride ?? ALL_UNIVERSE_SYMBOLS;
  const total = symbols.length;
  const failedSymbols: string[] = [];
  let fetched = 0;

  console.log(`[liveCandleFetch] Starting fetch for ${total} symbols on ${todayDateStr}`);

  // Process in batches of BATCH_SIZE with BATCH_DELAY_MS between batches
  const bulkOps: Array<{
    updateOne: {
      filter: Record<string, unknown>;
      update: { $set: Record<string, unknown> };
      upsert: boolean;
    };
  }> = [];

  for (let i = 0; i < symbols.length; i += BATCH_SIZE) {
    const batch = symbols.slice(i, i + BATCH_SIZE);

    const results = await Promise.allSettled(
      batch.map((symbol) => fetchCandleForSymbol(symbol, todayDateStr))
    );

    results.forEach((result, idx) => {
      const symbol = batch[idx];
      if (result.status === 'fulfilled' && result.value !== null) {
        const { open, high, low, close, volume } = result.value;
        bulkOps.push({
          updateOne: {
            filter: {
              symbol,
              exchange: 'NSE',
              interval: 'DAILY',
              date: todayDateUTC,
            },
            update: {
              $set: {
                symbol,
                exchange: 'NSE',
                interval: 'DAILY',
                date: todayDateUTC,
                open,
                high,
                low,
                close,
                volume,
                fetchedAt: new Date(),
              },
            },
            upsert: true,
          },
        });
        fetched++;
      } else {
        failedSymbols.push(symbol);
      }
    });

    // Rate limiting: pause between batches (skip after last batch)
    if (i + BATCH_SIZE < symbols.length) {
      await sleep(BATCH_DELAY_MS);
    }
  }

  // Write all upserts in a single bulkWrite call
  if (bulkOps.length > 0) {
    try {
      await BacktestCandle.bulkWrite(bulkOps);
      console.log(`[liveCandleFetch] Upserted ${bulkOps.length} candles into BacktestCandle`);
    } catch (err) {
      // Log and return — do NOT auto-retry on MongoDB write failure (risk of duplicates)
      console.error('[liveCandleFetch] bulkWrite failed:', (err as Error).message);
      return {
        total,
        fetched: 0,
        failed: total,
        skipped: 0,
        aborted: true,
        failedSymbols: symbols,
      };
    }
  }

  const failed = failedSymbols.length;
  const aborted = total > 0 && failed / total > 0.5;

  if (aborted) {
    console.error(
      `[liveCandleFetch] ABORTED — ${failed}/${total} symbols failed (>50% failure rate). ` +
      `dailyRunner must skip signal generation and set dataQuality: DEGRADED.`
    );
  } else {
    console.log(
      `[liveCandleFetch] Complete — fetched: ${fetched}, failed: ${failed}, total: ${total}`
    );
  }

  return {
    total,
    fetched,
    failed,
    skipped: 0,
    ...(aborted ? { aborted: true } : {}),
    failedSymbols,
  };
}
