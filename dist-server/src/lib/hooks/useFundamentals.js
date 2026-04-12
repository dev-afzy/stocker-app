// ─────────────────────────────────────────────────────────────────────────────
// useFundamentals — company profile + financial data + key statistics
// Fetches all three in parallel; surfaces combined loading/error state.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useEffect, useCallback } from 'react';
import { fetchCompanyProfile, fetchFinancialData, fetchKeyStatistics } from '../yahoo/fundamentals';
export function useFundamentals(symbol, enabled = true) {
    const [data, setData] = useState(null);
    const [error, setError] = useState(null);
    const [status, setStatus] = useState('idle');
    const [lastFetchedAt, setLastFetchedAt] = useState(null);
    const doFetch = useCallback(async () => {
        if (!symbol || !enabled)
            return;
        setStatus('loading');
        setError(null);
        try {
            const [profile, financial, statistics] = await Promise.all([
                fetchCompanyProfile(symbol),
                fetchFinancialData(symbol),
                fetchKeyStatistics(symbol),
            ]);
            setData({ profile, financial, statistics });
            setStatus('success');
            setLastFetchedAt(Date.now());
        }
        catch (err) {
            setError(err);
            setStatus('error');
        }
    }, [symbol, enabled]);
    useEffect(() => {
        if (!symbol || !enabled) {
            setStatus('idle');
            setData(null);
            setError(null);
            return;
        }
        doFetch();
    }, [symbol, enabled, doFetch]);
    return {
        data,
        error,
        status,
        isLoading: status === 'loading',
        isError: status === 'error',
        isSuccess: status === 'success',
        isStale: false,
        lastFetchedAt,
    };
}
// ── Granular hooks for pages that only need one module ────────────────────────
import { useState as _s, useEffect as _e, useCallback as _c } from 'react';
function makeSimpleHook(fetcher) {
    return function useModule(symbol, enabled = true) {
        const [data, setData] = _s(null);
        const [error, setError] = _s(null);
        const [status, setStatus] = _s('idle');
        const [lastFetchedAt, setLastFetchedAt] = _s(null);
        const doFetch = _c(async () => {
            if (!symbol || !enabled)
                return;
            setStatus('loading');
            setError(null);
            try {
                const result = await fetcher(symbol);
                setData(result);
                setStatus('success');
                setLastFetchedAt(Date.now());
            }
            catch (err) {
                setError(err);
                setStatus('error');
            }
        }, [symbol, enabled]);
        _e(() => {
            if (!symbol || !enabled) {
                setStatus('idle');
                setData(null);
                setError(null);
                return;
            }
            doFetch();
        }, [symbol, enabled, doFetch]);
        return {
            data,
            error,
            status,
            isLoading: status === 'loading',
            isError: status === 'error',
            isSuccess: status === 'success',
            isStale: false,
            lastFetchedAt,
        };
    };
}
export const useCompanyProfile = makeSimpleHook(fetchCompanyProfile);
export const useFinancialData = makeSimpleHook(fetchFinancialData);
export const useKeyStatistics = makeSimpleHook(fetchKeyStatistics);
