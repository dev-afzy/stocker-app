/**
 * Trending tickers for India via Yahoo Finance /v1/finance/trending/IN
 */

import { yfFetch } from './client'
import { getCache, setCache } from '../cache'

const TRENDING_TTL = 5 * 60 * 1000  // 5 min

interface RawTrendingResponse {
  finance?: {
    result?: Array<{
      quotes: Array<{ symbol: string }>
    }>
  }
}

export async function fetchTrendingIndia(count = 20): Promise<string[]> {
  const cacheKey = `yf_trending_IN_${count}`
  const cached = getCache<string[]>(cacheKey)
  if (cached) return cached

  try {
    const raw = await yfFetch<RawTrendingResponse>(`/v1/finance/trending/IN`, {
      params: { count },
      host: 'query1',
      useCrumb: true,
    })

    const symbols = (raw?.finance?.result?.[0]?.quotes ?? [])
      .map(q => q.symbol)
      .filter(s => s.endsWith('.NS') || s.endsWith('.BO'))
      .slice(0, count)

    if (symbols.length > 0) setCache(cacheKey, symbols, TRENDING_TTL)
    return symbols
  } catch {
    return []
  }
}
