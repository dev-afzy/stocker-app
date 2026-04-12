// ─────────────────────────────────────────────────────────────────────────────
// useHistory — OHLCV candle data with interval/range controls
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect, useCallback } from 'react'
import { fetchHistory } from '../yahoo/history'
import type { OHLCVCandle, ChartInterval, ChartRange } from '../types'
import type { AsyncResult } from '../types'

export interface UseHistoryOptions {
  interval?: ChartInterval
  range?: ChartRange
  enabled?: boolean
}

export function useHistory(
  symbol: string | null | undefined,
  options: UseHistoryOptions = {}
): AsyncResult<OHLCVCandle[]> {
  const { interval = '1d', range = '1y', enabled = true } = options

  const [data, setData] = useState<OHLCVCandle[] | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [status, setStatus] = useState<AsyncResult<OHLCVCandle[]>['status']>('idle')
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null)

  const doFetch = useCallback(async () => {
    if (!symbol || !enabled) return
    setStatus('loading')
    setError(null)

    try {
      const candles = await fetchHistory(symbol, { interval, range })
      setData(candles)
      setStatus('success')
      setLastFetchedAt(Date.now())
    } catch (err) {
      setError(err as Error)
      setStatus('error')
    }
  }, [symbol, interval, range, enabled])

  useEffect(() => {
    if (!symbol || !enabled) {
      setStatus('idle')
      setData(null)
      setError(null)
      return
    }
    doFetch()
  }, [symbol, interval, range, enabled, doFetch])

  return {
    data,
    error,
    status,
    isLoading: status === 'loading',
    isError: status === 'error',
    isSuccess: status === 'success',
    isStale: false,
    lastFetchedAt,
  }
}
