// ─────────────────────────────────────────────────────────────────────────────
// Options chain endpoint
// Uses /v7/finance/options/{symbol}?date={expiry_epoch}
// ─────────────────────────────────────────────────────────────────────────────
import { yfOptions } from './client';
import { ParseError, SymbolNotFoundError } from '../types';
import { getCache, setCache } from '../cache';
const OPTIONS_TTL = 5 * 60 * 1000; // 5 minutes — options are volatile
// ── Transform ─────────────────────────────────────────────────────────────────
function transformContract(raw) {
    return {
        contractSymbol: raw.contractSymbol,
        strike: raw.strike,
        currency: raw.currency ?? 'USD',
        lastPrice: raw.lastPrice ?? 0,
        change: raw.change ?? 0,
        percentChange: raw.percentChange ?? 0,
        volume: raw.volume ?? null,
        openInterest: raw.openInterest ?? null,
        bid: raw.bid ?? null,
        ask: raw.ask ?? null,
        contractSize: raw.contractSize ?? 'REGULAR',
        expiration: raw.expiration,
        lastTradeDate: raw.lastTradeDate,
        impliedVolatility: raw.impliedVolatility ?? null,
        inTheMoney: raw.inTheMoney ?? false,
        // Greeks are not provided by Yahoo Finance's public API
        delta: null,
        gamma: null,
        theta: null,
        vega: null,
    };
}
// ── Public API ────────────────────────────────────────────────────────────────
/**
 * Fetch the option chain for a symbol.
 * If `expirationDate` is omitted, YF returns the nearest expiry.
 * Call `fetchOptionExpirations` first to get the list, then call this per expiry.
 */
export async function fetchOptionChain(symbol, expirationDate) {
    const cacheKey = `yf_options_${symbol.toUpperCase()}_${expirationDate ?? 'nearest'}`;
    const cached = getCache(cacheKey);
    if (cached)
        return cached;
    const raw = (await yfOptions(symbol, expirationDate));
    if (raw?.optionChain?.error) {
        const err = raw.optionChain.error;
        if (err.code === 'Not Found')
            throw new SymbolNotFoundError(symbol);
        throw new ParseError(`Options error for ${symbol}: ${err.description}`, err);
    }
    const result = raw?.optionChain?.result?.[0];
    if (!result)
        throw new SymbolNotFoundError(symbol);
    const chain = result.options?.[0];
    if (!chain)
        throw new ParseError(`No option chain data for ${symbol}`, result);
    const optionChain = {
        symbol: result.underlyingSymbol,
        expirationDate: chain.expirationDate,
        expirationDates: result.expirationDates,
        strikes: result.strikes,
        hasMiniOptions: result.hasMiniOptions,
        calls: chain.calls.map(transformContract),
        puts: chain.puts.map(transformContract),
    };
    setCache(cacheKey, optionChain, OPTIONS_TTL);
    return optionChain;
}
/**
 * Quick fetch of just the available expiration dates without loading all contracts.
 * Fetches with no date param (nearest expiry) and extracts the expirationDates list.
 */
export async function fetchOptionExpirations(symbol) {
    const cacheKey = `yf_optexp_${symbol.toUpperCase()}`;
    const cached = getCache(cacheKey);
    if (cached)
        return cached;
    const raw = (await yfOptions(symbol));
    const result = raw?.optionChain?.result?.[0];
    if (!result)
        throw new SymbolNotFoundError(symbol);
    const dates = result.expirationDates;
    setCache(cacheKey, dates, OPTIONS_TTL);
    return dates;
}
