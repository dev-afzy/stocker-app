/**
 * Earnings calendar refresher.
 *
 * Fetches NSE /api/event-calendar and upserts events into EarningsCalendar.
 * Upsert key: { symbol, todayKey, eventType } — NOT raw eventDate (LEARNINGS.md).
 */
import dayjs from 'dayjs';
import { nseGet } from './nseClient.js';
import { EarningsCalendar } from '../../models/EarningsCalendar.js';
function mapEventType(purpose) {
    const lower = purpose.toLowerCase();
    if (lower.includes('results') || lower.includes('financials'))
        return 'RESULTS';
    if (lower.includes('board meeting') || lower.includes('board of directors'))
        return 'BOARD_MEETING';
    if (lower.includes('dividend'))
        return 'DIVIDEND';
    if (lower.includes('split') || lower.includes('bonus'))
        return 'SPLIT';
    return 'OTHER';
}
export async function refreshEarningsCalendar() {
    try {
        const data = await nseGet('/api/event-calendar');
        if (!Array.isArray(data)) {
            console.warn('[eventCalendar] NSE response is not an array');
            return 0;
        }
        const events = data;
        if (events.length === 0) {
            console.log('[eventCalendar] NSE returned empty event calendar');
            return 0;
        }
        let count = 0;
        for (const event of events) {
            try {
                const symbol = String(event['symbol'] ?? event['Symbol'] ?? '').toUpperCase();
                const rawDate = event['date'] ?? event['Date'] ?? event['eventDate'];
                const purpose = String(event['purpose'] ?? event['Purpose'] ?? event['description'] ?? '');
                if (!symbol || !rawDate)
                    continue;
                const eventDate = new Date(rawDate);
                if (isNaN(eventDate.getTime()))
                    continue;
                const todayKey = dayjs(eventDate).format('YYYY-MM-DD');
                const eventType = mapEventType(purpose);
                const quarter = (event['bsePdSeries'] ?? event['quarter'] ?? null);
                await EarningsCalendar.findOneAndUpdate({ symbol, todayKey, eventType }, {
                    $set: {
                        symbol,
                        todayKey,
                        eventDate,
                        eventType,
                        quarter,
                        source: 'NSE',
                        fetchedAt: new Date(),
                    },
                }, { upsert: true, new: true });
                count++;
            }
            catch (eventErr) {
                console.warn('[eventCalendar] Failed to upsert event:', eventErr.message);
            }
        }
        return count;
    }
    catch (err) {
        console.error('[eventCalendar] Failed to refresh earnings calendar:', err.message);
        return 0;
    }
}
