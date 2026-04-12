// ─────────────────────────────────────────────────────────────────────────────
// useStockQuote — real-time quote with auto-refresh during market hours
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useEffect, useRef, useCallback } from 'react';
import { fetchQuote } from '../yahoo/quote';
export function useStockQuote(symbol, options = {}) {
    const { refreshInterval = 30_000, enabled = true } = options;
    const [data, setData] = useState(null);
    const [error, setError] = useState(null);
    const [status, setStatus] = useState('idle');
    const [isStale, setIsStale] = useState(false);
    const [lastFetchedAt, setLastFetchedAt] = useState(null);
    const abortRef = useRef(null);
    const timerRef = useRef(null);
    const doFetch = useCallback(async (isBackground = false) => {
        if (!symbol || !enabled)
            return;
        abortRef.current?.abort();
        abortRef.current = new AbortController();
        if (!isBackground) {
            setStatus('loading');
            setError(null);
        }
        else {
            setIsStale(true);
        }
        try {
            const quote = await fetchQuote(symbol);
            setData(quote);
            setError(null);
            setStatus('success');
            setIsStale(false);
            setLastFetchedAt(Date.now());
        }
        catch (err) {
            if (err.name === 'AbortError')
                return;
            setError(err);
            setStatus('error');
        }
    }, [symbol, enabled]);
    // Initial fetch + polling setup
    useEffect(() => {
        if (!symbol || !enabled) {
            setStatus('idle');
            setData(null);
            setError(null);
            return;
        }
        doFetch(false);
        if (refreshInterval > 0) {
            timerRef.current = setInterval(() => doFetch(true), refreshInterval);
        }
        return () => {
            abortRef.current?.abort();
            if (timerRef.current)
                clearInterval(timerRef.current);
        };
    }, [symbol, enabled, refreshInterval, doFetch]);
    return {
        data,
        error,
        status,
        isLoading: status === 'loading',
        isError: status === 'error',
        isSuccess: status === 'success',
        isStale,
        lastFetchedAt,
    };
}
