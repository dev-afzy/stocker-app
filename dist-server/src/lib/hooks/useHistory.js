// ─────────────────────────────────────────────────────────────────────────────
// useHistory — OHLCV candle data with interval/range controls
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useEffect, useCallback } from 'react';
import { fetchHistory } from '../yahoo/history';
export function useHistory(symbol, options = {}) {
    const { interval = '1d', range = '1y', enabled = true } = options;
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
            const candles = await fetchHistory(symbol, { interval, range });
            setData(candles);
            setStatus('success');
            setLastFetchedAt(Date.now());
        }
        catch (err) {
            setError(err);
            setStatus('error');
        }
    }, [symbol, interval, range, enabled]);
    useEffect(() => {
        if (!symbol || !enabled) {
            setStatus('idle');
            setData(null);
            setError(null);
            return;
        }
        doFetch();
    }, [symbol, interval, range, enabled, doFetch]);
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
