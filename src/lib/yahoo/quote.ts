// ─────────────────────────────────────────────────────────────────────────────
// Quote — uses Groww live data API via /groww/quote proxy
// ─────────────────────────────────────────────────────────────────────────────

import { NetworkError, SymbolNotFoundError } from '../types'
import type { StockQuote } from '../types'
import { getCache, setCache } from '../cache'

const QUOTE_TTL = 30 * 1000
const PROXY_BASE = (import.meta.env.VITE_YF_PROXY_BASE as string | undefined) ?? ''

async function growwQuoteFetch(symbol: string): Promise<StockQuote> {
  const url = `${PROXY_BASE}/groww/quote?symbol=${encodeURIComponent(symbol)}`
  const res = await fetch(url)

  if (res.status === 404) throw new SymbolNotFoundError(symbol)
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as Record<string, unknown>
    throw new NetworkError(String(body['error'] ?? `HTTP ${res.status}`), res.status)
  }

  return res.json() as Promise<StockQuote>
}

export async function fetchQuote(symbol: string): Promise<StockQuote> {
  const cacheKey = `groww_quote_${symbol.toUpperCase()}`
  const cached = getCache<StockQuote>(cacheKey)
  if (cached) return cached

  const quote = await growwQuoteFetch(symbol)
  setCache(cacheKey, quote, QUOTE_TTL)
  return quote
}

export async function fetchQuoteBatch(symbols: string[]): Promise<Map<string, StockQuote>> {
  if (symbols.length === 0) return new Map()

  const result = new Map<string, StockQuote>()
  const missing: string[] = []

  for (const sym of symbols) {
    const cached = getCache<StockQuote>(`groww_quote_${sym.toUpperCase()}`)
    if (cached) result.set(sym.toUpperCase(), cached)
    else missing.push(sym)
  }

  // Groww has no batch quote endpoint — fetch in parallel (up to 5 at a time)
  const chunks: string[][] = []
  for (let i = 0; i < missing.length; i += 5) chunks.push(missing.slice(i, i + 5))

  for (const chunk of chunks) {
    await Promise.allSettled(
      chunk.map(async sym => {
        try {
          const quote = await growwQuoteFetch(sym)
          setCache(`groww_quote_${sym.toUpperCase()}`, quote, QUOTE_TTL)
          result.set(sym.toUpperCase(), quote)
        } catch { /* skip failed symbols */ }
      })
    )
  }

  return result
}

// Re-export transformQuote as a no-op identity for any callers that import it
export function transformQuote(raw: StockQuote): StockQuote {
  return raw
}
