// ─────────────────────────────────────────────────────────────────────────────
// Fundamentals — Finnhub API via /finnhub/* proxy
// ─────────────────────────────────────────────────────────────────────────────
import { NetworkError, SymbolNotFoundError } from '../types';
import { getCache, setCache } from '../cache';
const PROXY_BASE = import.meta.env.VITE_YF_PROXY_BASE ?? '';
const TTL = {
    profile: 24 * 3600_000,
    financials: 6 * 3600_000,
    earnings: 3600_000,
    analyst: 3600_000,
};
async function finnhubFetch(path) {
    const res = await fetch(`${PROXY_BASE}${path}`);
    if (res.status === 404) {
        const sym = path.match(/symbol=([^&]+)/)?.[1] ?? 'UNKNOWN';
        throw new SymbolNotFoundError(sym);
    }
    if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new NetworkError(String(body['error'] ?? `HTTP ${res.status}`), res.status);
    }
    return res.json();
}
// ── Company Profile ───────────────────────────────────────────────────────────
export async function fetchCompanyProfile(symbol) {
    const key = `nse_profile_${symbol.toUpperCase()}`;
    const cached = getCache(key);
    if (cached)
        return cached;
    const data = await finnhubFetch(`/finnhub/profile?symbol=${encodeURIComponent(symbol)}`);
    setCache(key, data, TTL.profile);
    return data;
}
async function fetchFinancialsRaw(symbol) {
    const key = `nse_fin_${symbol.toUpperCase()}`;
    const cached = getCache(key);
    if (cached)
        return cached;
    const data = await finnhubFetch(`/finnhub/financials?symbol=${encodeURIComponent(symbol)}`);
    setCache(key, data, TTL.financials);
    return data;
}
export async function fetchFinancialData(symbol) {
    return (await fetchFinancialsRaw(symbol)).financials;
}
export async function fetchKeyStatistics(symbol) {
    return (await fetchFinancialsRaw(symbol)).keyStats;
}
// ── Earnings ──────────────────────────────────────────────────────────────────
export async function fetchEarningsData(symbol) {
    const key = `nse_earn_${symbol.toUpperCase()}`;
    const cached = getCache(key);
    if (cached)
        return cached;
    const data = await finnhubFetch(`/finnhub/earnings?symbol=${encodeURIComponent(symbol)}`);
    setCache(key, data, TTL.earnings);
    return data;
}
// ── Analyst / Recommendation trend ───────────────────────────────────────────
export async function fetchRecommendationTrend(symbol) {
    const key = `nse_rec_${symbol.toUpperCase()}`;
    const cached = getCache(key);
    if (cached)
        return cached;
    const data = await finnhubFetch(`/finnhub/recommendations?symbol=${encodeURIComponent(symbol)}`);
    setCache(key, data, TTL.analyst);
    return data;
}
// Finnhub doesn't expose individual analyst upgrades on free tier — return empty
export async function fetchAnalystRecommendations(_symbol) {
    return [];
}
// ── Not available on Finnhub free tier — return empty shapes ─────────────────
export async function fetchDividendData(symbol) {
    return {
        symbol: symbol.toUpperCase(),
        trailingAnnualDividendRate: null,
        trailingAnnualDividendYield: null,
        dividendRate: null,
        dividendYield: null,
        exDividendDate: null,
        payoutRatio: null,
        fiveYearAvgDividendYield: null,
        lastDividendValue: null,
        lastDividendDate: null,
        history: [],
    };
}
export async function fetchInstitutionalHolders(_symbol) {
    return {
        holders: [],
        summary: {
            insidersPercentHeld: null,
            institutionsPercentHeld: null,
            institutionsFloatPercentHeld: null,
            institutionsCount: null,
        },
    };
}
