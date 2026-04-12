/**
 * FII/DII flow fetcher.
 *
 * Primary source: NSE /api/fiidiiTradeReact
 * Fallback: returns all-neutral with source 'UNAVAILABLE'
 * NEVER throws.
 */
import { nseGet } from './nseClient.js';
import { nseBreaker } from '../../lib/circuitBreaker.js';
const UNAVAILABLE = {
    fiiNetCr: 0,
    fiiActivity: 'NEUTRAL',
    diiNetCr: 0,
    diiActivity: 'NEUTRAL',
    source: 'UNAVAILABLE',
};
function classify(netCr) {
    if (netCr > 500)
        return 'BUYING';
    if (netCr < -500)
        return 'SELLING';
    return 'NEUTRAL';
}
export async function fetchFiiDiiFlow() {
    if (!nseBreaker.check()) {
        console.warn('[fiiDii] NSE circuit breaker OPEN — returning UNAVAILABLE');
        return UNAVAILABLE;
    }
    try {
        const data = await nseGet('/api/fiidiiTradeReact');
        // NSE returns an array; the most recent entry is at index 0
        const items = data;
        if (!Array.isArray(items) || items.length === 0) {
            console.warn('[fiiDii] Unexpected NSE response shape');
            return UNAVAILABLE;
        }
        const entry = items[0];
        // NSE field names vary; try common variants
        const fiiNet = (entry['fii_net'] ??
            entry['FII_NET'] ??
            entry['fiiNet'] ??
            0);
        const diiNet = (entry['dii_net'] ??
            entry['DII_NET'] ??
            entry['diiNet'] ??
            0);
        return {
            fiiNetCr: fiiNet,
            fiiActivity: classify(fiiNet),
            diiNetCr: diiNet,
            diiActivity: classify(diiNet),
            source: 'NSE',
        };
    }
    catch (err) {
        console.warn('[fiiDii] NSE fetch failed:', err.message);
        return UNAVAILABLE;
    }
}
