// ─────────────────────────────────────────────────────────────────────────────
// History — uses Groww historical candle API via /groww/history proxy
// ─────────────────────────────────────────────────────────────────────────────

import { NetworkError, SymbolNotFoundError } from '../types'
import type { OHLCVCandle, ChartInterval, ChartRange } from '../types'
import { getCache, setCache } from '../cache'

const PROXY_BASE = (import.meta.env.VITE_YF_PROXY_BASE as string | undefined) ?? ''

const TTL: Record<ChartRange, number> = {
  '1d':   60 * 1000,
  '5d':   5 * 60 * 1000,
  '1mo':  15 * 60 * 1000,
  '3mo':  30 * 60 * 1000,
  '6mo':  60 * 60 * 1000,
  '1y':   6 * 60 * 60 * 1000,
  '2y':   6 * 60 * 60 * 1000,
  '5y':   24 * 60 * 60 * 1000,
  '10y':  24 * 60 * 60 * 1000,
  'ytd':  30 * 60 * 1000,
  'max':  24 * 60 * 60 * 1000,
}

export interface FetchHistoryOptions {
  interval?: ChartInterval
  range?: ChartRange
  period1?: number
  period2?: number
  includePrePost?: boolean
}

export async function fetchHistory(
  symbol: string,
  options: FetchHistoryOptions = {}
): Promise<OHLCVCandle[]> {
  const { range = '1y' } = options

  const cacheKey = `groww_hist_${symbol.toUpperCase()}_${range}`
  const cached = getCache<OHLCVCandle[]>(cacheKey)
  if (cached) return cached

  const url = `${PROXY_BASE}/groww/history?symbol=${encodeURIComponent(symbol)}&range=${encodeURIComponent(range)}`
  const res = await fetch(url)

  if (res.status === 404) throw new SymbolNotFoundError(symbol)
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as Record<string, unknown>
    throw new NetworkError(String(body['error'] ?? `HTTP ${res.status}`), res.status)
  }

  const candles = (await res.json()) as OHLCVCandle[]
  const ttl = TTL[range] ?? 60 * 60 * 1000
  setCache(cacheKey, candles, ttl)
  return candles
}

// Re-export for any callers that import transformChartResult
export function transformChartResult(raw: OHLCVCandle[]): OHLCVCandle[] {
  return raw
}
