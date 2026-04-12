/**
 * Sector indices fetcher.
 *
 * Primary source: NSE /api/allIndices — filters for NIFTY sector indices.
 * Fallback: Groww sector ETF quotes (uses growwFetch directly, not via HTTP).
 * NEVER throws.
 */
import { nseGet } from './nseClient.js';
import { nseBreaker } from '../../lib/circuitBreaker.js';
import { growwFetch, SECTOR_ETFS } from '../../../server/groww.js';
const NSE_SECTOR_NAMES = [
    'NIFTY IT', 'NIFTY BANK', 'NIFTY AUTO', 'NIFTY PHARMA',
    'NIFTY FMCG', 'NIFTY METAL', 'NIFTY REALTY', 'NIFTY ENERGY',
    'NIFTY INFRA', 'NIFTY MEDIA', 'NIFTY PSU BANK',
];
const UNAVAILABLE = {
    leading: null,
    lagging: null,
    all: [],
    source: 'UNAVAILABLE',
};
function sortAndPick(entries) {
    if (entries.length === 0)
        return UNAVAILABLE;
    const sorted = [...entries].sort((a, b) => b.change1D - a.change1D);
    return {
        leading: sorted[0] ?? null,
        lagging: sorted[sorted.length - 1] ?? null,
        all: sorted,
        source: sorted[0]?.source ?? 'UNAVAILABLE',
    };
}
async function tryNse() {
    if (!nseBreaker.check()) {
        console.warn('[sectorIndices] NSE circuit breaker OPEN');
        return null;
    }
    const data = await nseGet('/api/allIndices');
    const items = data['data'] ?? [];
    const entries = items
        .filter(item => {
        const name = String(item['index'] ?? item['indexName'] ?? '');
        return NSE_SECTOR_NAMES.some(s => name.toUpperCase().includes(s.toUpperCase()));
    })
        .map(item => ({
        name: String(item['index'] ?? item['indexName'] ?? ''),
        price: Number(item['last'] ?? item['lastPrice'] ?? 0),
        change1D: Number(item['percentChange'] ?? item['pChange'] ?? 0),
        yearHigh: item['yearHigh'] != null ? Number(item['yearHigh']) : undefined,
        yearLow: item['yearLow'] != null ? Number(item['yearLow']) : undefined,
        source: 'NSE',
    }));
    return entries.length > 0 ? entries : null;
}
async function tryGroww() {
    const results = await Promise.allSettled(SECTOR_ETFS.map(async ({ sector, symbol }) => {
        const p = await growwFetch('/v1/live-data/quote', {
            trading_symbol: symbol,
            exchange: 'NSE',
            segment: 'CASH',
        });
        const entry = {
            name: sector,
            price: p['last_price'] ?? 0,
            change1D: p['day_change_perc'] ?? 0,
            source: 'GROWW',
        };
        return entry;
    }));
    const entries = results
        .filter((r) => r.status === 'fulfilled')
        .map(r => r.value)
        .filter(e => e.price > 0);
    return entries.length > 0 ? entries : null;
}
export async function fetchSectorPerformance() {
    // 1. Try NSE
    try {
        const nseEntries = await tryNse();
        if (nseEntries)
            return sortAndPick(nseEntries);
    }
    catch (err) {
        console.warn('[sectorIndices] NSE failed:', err.message);
    }
    // 2. Try Groww fallback
    try {
        const growwEntries = await tryGroww();
        if (growwEntries)
            return sortAndPick(growwEntries);
    }
    catch (err) {
        console.warn('[sectorIndices] Groww fallback failed:', err.message);
    }
    return UNAVAILABLE;
}
