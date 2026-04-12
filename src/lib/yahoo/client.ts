// ─────────────────────────────────────────────────────────────────────────────
// Yahoo Finance HTTP client
//
// Yahoo Finance's public API does not require an API key for basic endpoints,
// but does require a "crumb" + cookie pair for quoteSummary and chart endpoints.
//
// Flow:
//   1. Fetch https://query1.finance.yahoo.com/v1/test/getcrumb with credentials
//      → returns a plain-text crumb string (tied to the session cookie).
//   2. Attach `crumb` query param to every subsequent request.
//   3. If a response returns HTTP 401 or {"code":"Unauthorized"}, crumb has
//      expired — re-fetch and retry once.
//
// Browser limitation: direct YF fetch is blocked by CORS in production builds.
// The correct production approach is a thin proxy (e.g. Vite dev-proxy or a
// Cloudflare Worker / Vercel Edge Function).  This client is written against
// that proxy contract: all URLs are constructed relative to VITE_YF_PROXY_BASE,
// which defaults to the direct YF URL in dev (assuming a Vite proxy rule).
// ─────────────────────────────────────────────────────────────────────────────

import { NetworkError, ParseError, RateLimitError, SymbolNotFoundError } from '../types'

// ── Constants ─────────────────────────────────────────────────────────────────

const PROXY_BASE = (import.meta.env.VITE_YF_PROXY_BASE as string | undefined) ?? ''

// Yahoo Finance v7 and v8 base URLs — the proxy rewrites these
const YF_QUERY1 = `${PROXY_BASE}/yf/query1`    // maps to query1.finance.yahoo.com
const YF_QUERY2 = `${PROXY_BASE}/yf/query2`    // maps to query2.finance.yahoo.com

const CRUMB_URL = `${YF_QUERY1}/v1/test/getcrumb`

// ── Crumb state ───────────────────────────────────────────────────────────────

interface CrumbState {
  value: string
  fetchedAt: number   // epoch ms
}

let _crumb: CrumbState | null = null

const CRUMB_TTL_MS = 30 * 60 * 1000   // crumbs are typically valid for ~1h; refresh at 30m

async function fetchCrumb(): Promise<string> {
  const res = await fetch(CRUMB_URL, { credentials: 'include' })
  if (!res.ok) {
    throw new NetworkError(`Crumb fetch failed: HTTP ${res.status}`, res.status)
  }
  const text = await res.text()
  if (!text || text.startsWith('{')) {
    throw new ParseError('Crumb endpoint returned unexpected JSON — proxy misconfigured?', text)
  }
  return text.trim()
}

async function getCrumb(): Promise<string> {
  const now = Date.now()
  if (_crumb && now - _crumb.fetchedAt < CRUMB_TTL_MS) {
    return _crumb.value
  }
  const value = await fetchCrumb()
  _crumb = { value, fetchedAt: now }
  return value
}

export function invalidateCrumb(): void {
  _crumb = null
}

// ── Core fetch ────────────────────────────────────────────────────────────────

export type YFHost = 'query1' | 'query2'

export interface YFFetchOptions {
  params?: Record<string, string | number | boolean>
  host?: YFHost
  useCrumb?: boolean
  /** Milliseconds before AbortController cancels the request */
  timeoutMs?: number
}

/**
 * Low-level Yahoo Finance fetch.
 * Handles crumb injection, one-shot retry on 401, rate-limit detection,
 * and parses the JSON response.
 */
export async function yfFetch<T = unknown>(
  path: string,
  options: YFFetchOptions = {}
): Promise<T> {
  const { params = {}, host = 'query1', useCrumb = true, timeoutMs = 10_000 } = options

  const base = host === 'query2' ? YF_QUERY2 : YF_QUERY1

  const doFetch = async (crumb: string | null): Promise<Response> => {
    const url = new URL(`${base}${path}`, location.origin)
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, String(v)))
    if (crumb) url.searchParams.set('crumb', crumb)

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    try {
      return await fetch(url.toString(), {
        credentials: 'include',
        signal: controller.signal,
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'Mozilla/5.0 (compatible; StockerApp/1.0)',
        },
      })
    } finally {
      clearTimeout(timer)
    }
  }

  let crumb: string | null = null
  if (useCrumb) {
    crumb = await getCrumb()
  }

  let res = await doFetch(crumb)

  // Crumb expired → invalidate, re-fetch, retry once
  if (res.status === 401 && useCrumb) {
    invalidateCrumb()
    crumb = await getCrumb()
    res = await doFetch(crumb)
  }

  if (res.status === 429) {
    const retryAfter = res.headers.get('Retry-After')
    throw new RateLimitError(retryAfter ? parseInt(retryAfter, 10) : undefined)
  }

  if (!res.ok) {
    throw new NetworkError(`Yahoo Finance HTTP ${res.status} on ${path}`, res.status)
  }

  let json: unknown
  try {
    json = await res.json()
  } catch {
    throw new ParseError(`Failed to parse JSON response from ${path}`)
  }

  // YF wraps some errors in JSON body even on 200
  const body = json as Record<string, unknown>
  if (body?.finance) {
    const finance = body.finance as Record<string, unknown>
    const error = finance?.error as Record<string, unknown> | null
    if (error?.code === 'Not Found') {
      // Extract symbol from path best-effort
      const symbolMatch = path.match(/\/([A-Z0-9.^-]+)\//)
      throw new SymbolNotFoundError(symbolMatch?.[1] ?? 'UNKNOWN')
    }
    if (error) {
      throw new ParseError(`Yahoo Finance error: ${String(error.description ?? error.code)}`, error)
    }
  }

  return json as T
}

// ── Convenience wrappers ──────────────────────────────────────────────────────

/** GET /v8/finance/chart/{symbol} */
export function yfChart(symbol: string, params: Record<string, string | number | boolean>) {
  return yfFetch(`/v8/finance/chart/${encodeURIComponent(symbol)}`, {
    params,
    host: 'query1',
    useCrumb: true,
  })
}

/** GET /v11/finance/quoteSummary/{symbol}?modules=... */
export function yfQuoteSummary(symbol: string, modules: string[]) {
  return yfFetch(`/v11/finance/quoteSummary/${encodeURIComponent(symbol)}`, {
    params: { modules: modules.join(','), formatted: 'false', lang: 'en-US', region: 'US' },
    host: 'query1',
    useCrumb: true,
  })
}

/** GET /v7/finance/quote?symbols=... */
export function yfQuote(symbols: string | string[]) {
  const list = Array.isArray(symbols) ? symbols.join(',') : symbols
  return yfFetch('/v7/finance/quote', {
    params: {
      symbols: list,
      fields: [
        'symbol', 'shortName', 'longName', 'currency', 'exchange', 'quoteType',
        'regularMarketPrice', 'regularMarketChange', 'regularMarketChangePercent',
        'regularMarketOpen', 'regularMarketDayHigh', 'regularMarketDayLow',
        'regularMarketPreviousClose', 'regularMarketVolume', 'regularMarketTime',
        'preMarketPrice', 'preMarketChange', 'preMarketChangePercent',
        'postMarketPrice', 'postMarketChange', 'postMarketChangePercent',
        'marketCap', 'trailingPE', 'forwardPE', 'priceToBook', 'trailingEps', 'forwardEps',
        'fiftyTwoWeekHigh', 'fiftyTwoWeekLow', 'fiftyTwoWeekChangePercent',
        'fiftyDayAverage', 'twoHundredDayAverage',
        'averageDailyVolume3Month', 'averageDailyVolume10Day',
        'dividendRate', 'dividendYield', 'exDividendDate', 'marketState',
      ].join(','),
      formatted: 'false',
      lang: 'en-US',
      region: 'US',
    },
    host: 'query1',
    useCrumb: true,
  })
}

/** GET /v1/finance/search */
export function yfSearch(query: string, quotesCount = 8) {
  return yfFetch('/v1/finance/search', {
    params: { q: query, quotesCount, newsCount: 0, enableFuzzyQuery: false, quotesQueryId: 'tss_match_phrase_query' },
    host: 'query1',
    useCrumb: false,
  })
}

/** GET /v7/finance/options/{symbol} */
export function yfOptions(symbol: string, expirationDate?: number) {
  return yfFetch(`/v7/finance/options/${encodeURIComponent(symbol)}`, {
    params: expirationDate ? { date: expirationDate } : {},
    host: 'query1',
    useCrumb: true,
  })
}

/** GET /v8/finance/spark (batch price sparklines) */
export function yfSpark(symbols: string[], range: string, interval: string) {
  return yfFetch('/v8/finance/spark', {
    params: { symbols: symbols.join(','), range, interval },
    host: 'query1',
    useCrumb: false,
  })
}
