/**
 * marketContextJob — 06:00 IST weekdays.
 *
 * Fetches daily market context (Nifty, VIX, FII/DII, sectors, news)
 * and persists to MarketContextHistory. Idempotent via DailyRunState check
 * inside buildAndSaveMarketContext().
 */
import cron from 'node-cron';
import { withLock } from '../lib/withLock.js';
import { buildAndSaveMarketContext } from '../lib/marketContext.js';
export function registerMarketContextJob() {
    cron.schedule('0 6 * * 1-5', async () => {
        await withLock('marketContextJob', async () => {
            console.log('[marketContextJob] Starting 06:00 IST run');
            try {
                const result = await buildAndSaveMarketContext();
                if (result) {
                    console.log(`[marketContextJob] Done — Nifty: ${result.niftyPrice}, VIX: ${result.vix}`);
                }
                else {
                    console.error('[marketContextJob] Failed — buildAndSaveMarketContext returned null');
                }
            }
            catch (err) {
                console.error('[marketContextJob] Unhandled error:', err.message);
            }
        });
    }, { timezone: 'Asia/Kolkata' });
    console.log('[marketContextJob] Registered — 06:00 IST weekdays');
}
