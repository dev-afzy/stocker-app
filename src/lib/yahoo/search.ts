// ─────────────────────────────────────────────────────────────────────────────
// Symbol search — uses Groww instruments CSV via /groww/search proxy
// Returns Yahoo-style symbols (RELIANCE.NS) so fundamentals/news stay intact
// ─────────────────────────────────────────────────────────────────────────────

import { NetworkError } from '../types'
import type { SearchResult } from '../types'
import { getCache, setCache } from '../cache'

const SEARCH_TTL = 24 * 60 * 60 * 1000
const PROXY_BASE = (import.meta.env.VITE_YF_PROXY_BASE as string | undefined) ?? ''

export async function searchSymbols(query: string, count = 8): Promise<SearchResult[]> {
  const normalised = query.trim()
  if (!normalised) return []

  const cacheKey = `groww_search_${normalised.toUpperCase()}_${count}`
  const cached = getCache<SearchResult[]>(cacheKey)
  if (cached) return cached

  const url = `${PROXY_BASE}/groww/search?q=${encodeURIComponent(normalised)}&limit=${count}`
  const res = await fetch(url)

  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as Record<string, unknown>
    throw new NetworkError(String(body['error'] ?? `HTTP ${res.status}`), res.status)
  }

  const results = (await res.json()) as SearchResult[]
  setCache(cacheKey, results, SEARCH_TTL)
  return results
}
