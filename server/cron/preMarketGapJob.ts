/**
 * preMarketGapJob — registers the 09:10 IST pre-market gap check as a cron job.
 *
 * Wraps the logic already in server/scripts/checkPreMarketGap.ts.
 * The shared logic is extracted here into runPreMarketGapCheck() so that:
 *   - The cron job calls it on schedule.
 *   - The standalone script imports and calls it directly.
 *
 * Cron schedule: 10 9 * * 1-5  (09:10 IST, Monday-Friday)
 * Lock name: preMarketCheck
 * State: written to DailyRunState — never to global variables.
 */

import cron from 'node-cron';
import dayjs from 'dayjs';
import { withLock } from '../lib/withLock.js';
import { isMarketHoliday } from '../lib/marketHoliday.js';
import { growwFetch } from '../groww.js';
import { growwBreaker } from '../lib/circuitBreaker.js';
import { DailyRunState } from '../models/DailyRunState.js';
import { SectorIndexCandle } from '../models/SectorIndexCandle.js';

// ---------------------------------------------------------------------------
// Internal: fetch NIFTY price from Groww
// ---------------------------------------------------------------------------

async function fetchGrowwPrice(tradingSymbol: string): Promise<number> {
  if (!growwBreaker.check()) {
    console.warn(`[preMarketGapJob] Circuit breaker OPEN — skipping Groww quote for ${tradingSymbol}`);
    return 0;
  }
  try {
    const data = await growwFetch('/v1/live-data/quote', {
      trading_symbol: tradingSymbol,
      exchange: 'NSE',
      segment: 'CASH',
    });
    const price = (data['last_price'] as number) ?? 0;
    return price > 0 ? price : 0;
  } catch (err) {
    console.warn(
      `[preMarketGapJob] Groww quote failed for ${tradingSymbol}:`,
      (err as Error).message
    );
    return 0;
  }
}

// ---------------------------------------------------------------------------
// Shared logic — callable from both cron and standalone script
// ---------------------------------------------------------------------------

export async function runPreMarketGapCheck(): Promise<void> {
  const today = new Date();

  if (isMarketHoliday(today)) {
    console.log(`[preMarketGapJob] Market holiday — skipping pre-market gap check`);
    return;
  }

  await withLock('preMarketCheck', async () => {
    const todayKey = dayjs().format('YYYY-MM-DD');
    const yesterdayKey = dayjs().subtract(1, 'day').format('YYYY-MM-DD');

    // Step 1: Get or create today's DailyRunState
    let todayState = await DailyRunState.findOne({ todayKey });
    if (!todayState) {
      todayState = await DailyRunState.create({ todayKey });
    }

    // Step 2: Fetch current NIFTY price — try index symbol first, fall back to NIFTYBEES
    let currentPrice = await fetchGrowwPrice('NIFTY 50');
    let priceSource = 'NIFTY 50';

    if (currentPrice <= 0) {
      console.warn('[preMarketGapJob] NIFTY 50 quote unavailable — trying NIFTYBEES fallback');
      currentPrice = await fetchGrowwPrice('NIFTYBEES');
      priceSource = 'NIFTYBEES';
    }

    if (currentPrice <= 0) {
      console.warn(
        '[preMarketGapJob] Both NIFTY 50 and NIFTYBEES quotes unavailable — aborting'
      );
      return;
    }

    console.log(`[preMarketGapJob] Current ${priceSource} price: ${currentPrice}`);

    // Step 3: Get previous close from yesterday's DailyRunState
    let prevClose: number | null = null;

    const yesterdayState = await DailyRunState.findOne({ todayKey: yesterdayKey }).lean();
    if (yesterdayState?.niftyPrevClose && yesterdayState.niftyPrevClose > 0) {
      prevClose = yesterdayState.niftyPrevClose;
      console.log(
        `[preMarketGapJob] Prev close from DailyRunState (${yesterdayKey}): ${prevClose}`
      );
    }

    // Step 4: SectorIndexCandle fallback — 7-day window covers long holidays
    if (!prevClose) {
      const yesterday = dayjs().subtract(1, 'day').toDate();
      const sevenDaysAgo = dayjs().subtract(7, 'day').toDate();
      const sectorCandle = await SectorIndexCandle.findOne(
        { sectorName: 'NIFTY 50', date: { $gte: sevenDaysAgo, $lte: yesterday } },
        {},
        { sort: { date: -1 } }
      ).lean();
      prevClose = sectorCandle?.close ?? 0;
      if (prevClose > 0) {
        console.log(`[preMarketGapJob] Prev close from SectorIndexCandle: ${prevClose}`);
      }
    }

    // Step 5: If no prev close found, exit without setting circuit breaker
    if (!prevClose || prevClose <= 0) {
      console.warn(
        '[preMarketGapJob] No previous close found — circuit breaker NOT set. ' +
        'Run syncSectorIndices --backfill first to populate historical data.'
      );
      return;
    }

    // Step 6: Compute gap
    const gapPct = ((currentPrice - prevClose) / prevClose) * 100;
    console.log(
      `[preMarketGapJob] Gap: ${gapPct.toFixed(2)}% ` +
      `(current=${currentPrice}, prevClose=${prevClose})`
    );

    // Step 7: Write circuit breaker state to DailyRunState
    if (gapPct < -1.5) {
      const reason = `NIFTY gap ${gapPct.toFixed(2)}%`;
      await DailyRunState.updateOne(
        { todayKey },
        {
          $set: {
            marketCircuitBreaker: true,
            circuitBreakerReason: reason,
            niftyPrevClose: prevClose,
          },
        },
        { upsert: true }
      );
      console.log(`[preMarketGapJob] CIRCUIT BREAKER ACTIVATED: ${reason}`);
    } else {
      await DailyRunState.updateOne(
        { todayKey },
        {
          $set: {
            marketCircuitBreaker: false,
            circuitBreakerReason: '',
            niftyPrevClose: prevClose,
          },
        },
        { upsert: true }
      );
      console.log(`[preMarketGapJob] Circuit breaker clear. Gap: ${gapPct.toFixed(2)}%`);
    }
  });
}

// ---------------------------------------------------------------------------
// Cron registration
// ---------------------------------------------------------------------------

export function registerPreMarketGapJob(): void {
  // CRON SCHEDULE (IST, Monday-Friday only):
  // 09:10  preMarketGapJob — circuit breaker check (this file)
  cron.schedule(
    '10 9 * * 1-5',
    async () => {
      console.log('[preMarketGapJob] 09:10 IST — running pre-market gap check');
      try {
        await runPreMarketGapCheck();
      } catch (err) {
        // Never let an unhandled rejection escape a cron job
        console.error('[preMarketGapJob] Unhandled error:', (err as Error).message);
      }
    },
    { timezone: 'Asia/Kolkata' }
  );

  console.log('[preMarketGapJob] Registered — 09:10 IST weekdays');
}
