// ─────────────────────────────────────────────────────────────────────────────
// useWatchlist — optimistic add/remove with persisted localStorage state
// and batch quote refresh for all symbols.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useEffect, useCallback, useRef } from 'react';
import { fetchQuoteBatch } from '../yahoo/quote';
const STORAGE_KEY = 'stocker_watchlist_symbols';
const REFRESH_INTERVAL = 60_000; // 1 minute batch refresh
// ── Persistence helpers ───────────────────────────────────────────────────────
function loadSymbols() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw)
            return [];
        return JSON.parse(raw);
    }
    catch {
        return [];
    }
}
function saveSymbols(symbols) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(symbols));
    }
    catch {
        // Ignore quota errors
    }
}
export function useWatchlist() {
    const [symbols, setSymbols] = useState(loadSymbols);
    const [quotes, setQuotes] = useState(new Map());
    const [errors, setErrors] = useState(new Map());
    const [loadingSet, setLoadingSet] = useState(new Set());
    const [isRefreshing, setIsRefreshing] = useState(false);
    const timerRef = useRef(null);
    // Persist to localStorage whenever symbols changes
    useEffect(() => {
        saveSymbols(symbols);
    }, [symbols]);
    const refresh = useCallback(async () => {
        if (symbols.length === 0)
            return;
        setIsRefreshing(true);
        try {
            const batchResult = await fetchQuoteBatch(symbols);
            setQuotes((prev) => {
                const next = new Map(prev);
                batchResult.forEach((q, sym) => next.set(sym, q));
                return next;
            });
        }
        catch (err) {
            // Batch-level error — individual entries retain their last-known state
            console.error('Watchlist batch refresh failed:', err);
        }
        finally {
            setIsRefreshing(false);
        }
    }, [symbols]);
    // Initial load and polling
    useEffect(() => {
        refresh();
        timerRef.current = setInterval(refresh, REFRESH_INTERVAL);
        return () => {
            if (timerRef.current)
                clearInterval(timerRef.current);
        };
    }, [refresh]);
    const add = useCallback((symbol) => {
        const upper = symbol.toUpperCase();
        setSymbols((prev) => {
            if (prev.includes(upper))
                return prev;
            return [...prev, upper];
        });
        // Optimistic: mark loading for the new symbol immediately
        setLoadingSet((prev) => new Set(prev).add(upper));
        fetchQuoteBatch([upper])
            .then((result) => {
            setQuotes((prev) => {
                const next = new Map(prev);
                result.forEach((q, sym) => next.set(sym, q));
                return next;
            });
        })
            .catch((err) => {
            setErrors((prev) => new Map(prev).set(upper, err));
        })
            .finally(() => {
            setLoadingSet((prev) => {
                const next = new Set(prev);
                next.delete(upper);
                return next;
            });
        });
    }, []);
    const remove = useCallback((symbol) => {
        const upper = symbol.toUpperCase();
        // Optimistic remove — immediately drop from list
        setSymbols((prev) => prev.filter((s) => s !== upper));
        setQuotes((prev) => {
            const next = new Map(prev);
            next.delete(upper);
            return next;
        });
        setErrors((prev) => {
            const next = new Map(prev);
            next.delete(upper);
            return next;
        });
    }, []);
    const has = useCallback((symbol) => symbols.includes(symbol.toUpperCase()), [symbols]);
    const entries = symbols.map((sym) => ({
        symbol: sym,
        quote: quotes.get(sym) ?? null,
        isLoading: loadingSet.has(sym),
        error: errors.get(sym) ?? null,
    }));
    return { symbols, entries, add, remove, has, refresh, isRefreshing };
}
