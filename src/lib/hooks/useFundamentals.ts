// ─────────────────────────────────────────────────────────────────────────────
// useFundamentals — company profile + financial data + key statistics
// Fetches all three in parallel; surfaces combined loading/error state.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect, useCallback } from 'react'
import { fetchCompanyProfile, fetchFinancialData, fetchKeyStatistics } from '../yahoo/fundamentals'
import type { CompanyProfile, FinancialData, KeyStatistics } from '../types'
import type { AsyncResult } from '../types'

export interface Fundamentals {
  profile: CompanyProfile
  financial: FinancialData
  statistics: KeyStatistics
}

export function useFundamentals(
  symbol: string | null | undefined,
  enabled = true
): AsyncResult<Fundamentals> {
  const [data, setData] = useState<Fundamentals | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [status, setStatus] = useState<AsyncResult<Fundamentals>['status']>('idle')
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null)

  const doFetch = useCallback(async () => {
    if (!symbol || !enabled) return
    setStatus('loading')
    setError(null)

    try {
      const [profile, financial, statistics] = await Promise.all([
        fetchCompanyProfile(symbol),
        fetchFinancialData(symbol),
        fetchKeyStatistics(symbol),
      ])
      setData({ profile, financial, statistics })
      setStatus('success')
      setLastFetchedAt(Date.now())
    } catch (err) {
      setError(err as Error)
      setStatus('error')
    }
  }, [symbol, enabled])

  useEffect(() => {
    if (!symbol || !enabled) {
      setStatus('idle')
      setData(null)
      setError(null)
      return
    }
    doFetch()
  }, [symbol, enabled, doFetch])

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

// ── Granular hooks for pages that only need one module ────────────────────────

import { useState as _s, useEffect as _e, useCallback as _c } from 'react'

function makeSimpleHook<T>(fetcher: (symbol: string) => Promise<T>) {
  return function useModule(
    symbol: string | null | undefined,
    enabled = true
  ): AsyncResult<T> {
    const [data, setData] = _s<T | null>(null)
    const [error, setError] = _s<Error | null>(null)
    const [status, setStatus] = _s<AsyncResult<T>['status']>('idle')
    const [lastFetchedAt, setLastFetchedAt] = _s<number | null>(null)

    const doFetch = _c(async () => {
      if (!symbol || !enabled) return
      setStatus('loading')
      setError(null)
      try {
        const result = await fetcher(symbol)
        setData(result)
        setStatus('success')
        setLastFetchedAt(Date.now())
      } catch (err) {
        setError(err as Error)
        setStatus('error')
      }
    }, [symbol, enabled])

    _e(() => {
      if (!symbol || !enabled) { setStatus('idle'); setData(null); setError(null); return }
      doFetch()
    }, [symbol, enabled, doFetch])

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
}

export const useCompanyProfile   = makeSimpleHook(fetchCompanyProfile)
export const useFinancialData    = makeSimpleHook(fetchFinancialData)
export const useKeyStatistics    = makeSimpleHook(fetchKeyStatistics)
