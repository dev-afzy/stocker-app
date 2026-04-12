// ─────────────────────────────────────────────────────────────────────────────
// News — Finnhub company news + ET Markets / Moneycontrol RSS via /finnhub/news
// ─────────────────────────────────────────────────────────────────────────────
import { NetworkError } from '../types';
import { getCache, setCache } from '../cache';
const NEWS_TTL = 10 * 60_000;
const PROXY_BASE = import.meta.env.VITE_YF_PROXY_BASE ?? '';
async function fetchNews(url, cacheKey) {
    const cached = getCache(cacheKey);
    if (cached)
        return cached;
    const res = await fetch(`${PROXY_BASE}${url}`);
    if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new NetworkError(String(body['error'] ?? `HTTP ${res.status}`), res.status);
    }
    const articles = (await res.json());
    setCache(cacheKey, articles, NEWS_TTL);
    return articles;
}
export async function fetchStockNews(symbol, _count = 20) {
    return fetchNews(`/finnhub/news?symbol=${encodeURIComponent(symbol)}`, `fh_news_${symbol.toUpperCase()}`);
}
export async function fetchMarketNews(_count = 20) {
    return fetchNews('/finnhub/news', 'fh_market_news');
}
