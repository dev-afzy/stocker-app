// ─────────────────────────────────────────────────────────────────────────────
// useStockQuote — real-time quote with auto-refresh during market hours
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect, useRef, useCallback } from 'react'
import { fetchQuote } from '../yahoo/quote'
import type { StockQuote } from '../types'
import type { AsyncResult } from '../types'

export interface UseStockQuoteOptions {
  /** Poll interval in ms when market is open. Default: 30 000 (30s). Set 0 to disable polling. */
  refreshInterval?: number
  /** Whether to skip the fetch entirely (useful for conditional hooks). */
  enabled?: boolean
}

export function useStockQuote(
  symbol: string | null | undefined,
  options: UseStockQuoteOptions = {}
): AsyncResult<StockQuote> {
  const { refreshInterval = 30_000, enabled = true } = options

  const [data, setData] = useState<StockQuote | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [status, setStatus] = useState<AsyncResult<StockQuote>['status']>('idle')
  const [isStale, setIsStale] = useState(false)
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const doFetch = useCallback(
    async (isBackground = false) => {
      if (!symbol || !enabled) return

      abortRef.current?.abort()
      abortRef.current = new AbortController()

      if (!isBackground) {
        setStatus('loading')
        setError(null)
      } else {
        setIsStale(true)
      }

      try {
        const quote = await fetchQuote(symbol)
        setData(quote)
        setError(null)
        setStatus('success')
        setIsStale(false)
        setLastFetchedAt(Date.now())
      } catch (err) {
        if ((err as { name?: string }).name === 'AbortError') return
        setError(err as Error)
        setStatus('error')
      }
    },
    [symbol, enabled]
  )

  // Initial fetch + polling setup
  useEffect(() => {
    if (!symbol || !enabled) {
      setStatus('idle')
      setData(null)
      setError(null)
      return
    }

    doFetch(false)

    if (refreshInterval > 0) {
      timerRef.current = setInterval(() => doFetch(true), refreshInterval)
    }

    return () => {
      abortRef.current?.abort()
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [symbol, enabled, refreshInterval, doFetch])

  return {
    data,
    error,
    status,
    isLoading: status === 'loading',
    isError: status === 'error',
    isSuccess: status === 'success',
    isStale,
    lastFetchedAt,
  }
}
