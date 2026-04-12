// ─────────────────────────────────────────────────────────────────────────────
// Market screener — gainers, losers, actives, sector performance
//
// YF exposes pre-built screeners at /v1/finance/screener/predefined/saved
// and sector data at /v1/finance/sectors.
// ─────────────────────────────────────────────────────────────────────────────
import { yfFetch } from './client';
import { getCache, setCache } from '../cache';
const MOVER_TTL = 5 * 60 * 1000; // 5 min — movers change during market hours
const SECTOR_TTL = 60 * 60 * 1000; // 1 hour
// ── Transform ─────────────────────────────────────────────────────────────────
function transformMover(raw) {
    return {
        symbol: raw.symbol,
        shortName: raw.shortName ?? null,
        regularMarketPrice: raw.regularMarketPrice ?? 0,
        regularMarketChange: raw.regularMarketChange ?? 0,
        regularMarketChangePercent: raw.regularMarketChangePercent ?? 0,
        regularMarketVolume: raw.regularMarketVolume ?? 0,
        marketCap: raw.marketCap ?? null,
    };
}
function transformSector(raw) {
    return {
        sector: raw.sector,
        dayReturn: raw.dayReturn ?? null,
        weekReturn: raw.weekReturn ?? null,
        monthReturn: raw.monthReturn ?? null,
        threeMonthReturn: raw.threeMonthReturn ?? null,
        ytdReturn: raw.ytdReturn ?? null,
        yearReturn: raw.yearReturn ?? null,
        threeYearReturn: raw.threeYearReturn ?? null,
        fiveYearReturn: raw.fiveYearReturn ?? null,
        marketWeight: raw.marketWeight ?? null,
    };
}
async function fetchScreener(id, count = 25) {
    const cacheKey = `yf_screener_${id}_${count}`;
    const cached = getCache(cacheKey);
    if (cached)
        return cached;
    const raw = (await yfFetch('/v1/finance/screener/predefined/saved', {
        params: { formatted: 'false', scrIds: id, count, lang: 'en-US', region: 'US' },
        useCrumb: true,
    }));
    const quotes = raw?.finance?.result?.[0]?.quotes ?? [];
    const movers = quotes.map(transformMover);
    setCache(cacheKey, movers, MOVER_TTL);
    return movers;
}
// ── Public API ────────────────────────────────────────────────────────────────
export function fetchGainers(count = 25) {
    return fetchScreener('day_gainers', count);
}
export function fetchLosers(count = 25) {
    return fetchScreener('day_losers', count);
}
export function fetchMostActive(count = 25) {
    return fetchScreener('most_actives', count);
}
export function fetchUndervaluedLargeCaps(count = 25) {
    return fetchScreener('undervalued_large_caps', count);
}
export function fetchGrowthTechStocks(count = 25) {
    return fetchScreener('growth_technology_stocks', count);
}
export async function fetchSectorPerformance() {
    const cacheKey = 'yf_sectors';
    const cached = getCache(cacheKey);
    if (cached)
        return cached;
    const raw = (await yfFetch('/v1/finance/sectors', {
        params: { lang: 'en-US', region: 'US' },
        useCrumb: false,
    }));
    const sectors = (raw?.finance?.result ?? []).map(transformSector);
    setCache(cacheKey, sectors, SECTOR_TTL);
    return sectors;
}
