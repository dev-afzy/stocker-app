/**
 * earningsGuardJob — 06:30 IST weekdays.
 *
 * Refreshes the earnings calendar from NSE and updates DailyRunState.
 * Idempotent: checks earningsGuardDone before fetching.
 */
import cron from 'node-cron';
import dayjs from 'dayjs';
import { withLock } from '../lib/withLock.js';
import { refreshEarningsCalendar } from '../data/nse/eventCalendar.js';
import { DailyRunState } from '../models/DailyRunState.js';
export function registerEarningsGuardJob() {
    cron.schedule('30 6 * * 1-5', async () => {
        await withLock('earningsGuardJob', async () => {
            const todayKey = dayjs().format('YYYY-MM-DD');
            // Idempotency check
            try {
                const existing = await DailyRunState.findOne({ todayKey });
                if (existing?.earningsGuardDone) {
                    console.log('[earningsGuardJob] Already done for today — skipping');
                    return;
                }
            }
            catch (stateErr) {
                console.warn('[earningsGuardJob] DailyRunState check failed:', stateErr.message);
            }
            console.log('[earningsGuardJob] Starting 06:30 IST run');
            const count = await refreshEarningsCalendar();
            try {
                await DailyRunState.updateOne({ todayKey }, { $set: { earningsGuardDone: true, earningsRefreshedCount: count } }, { upsert: true });
            }
            catch (stateErr) {
                console.warn('[earningsGuardJob] DailyRunState update failed:', stateErr.message);
            }
            console.log(`[earningsGuardJob] Done — ${count} events refreshed`);
        });
    }, { timezone: 'Asia/Kolkata' });
    console.log('[earningsGuardJob] Registered — 06:30 IST weekdays');
}
