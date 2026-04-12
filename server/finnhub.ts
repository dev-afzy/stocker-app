/**
 * Fundamentals + News proxy handlers
 *
 * Company Profile / Key Stats → NSE India public API (no auth required)
 * News                        → Finnhub company news + ET Markets / Moneycontrol RSS
 * Earnings / Recommendations  → empty (not available free for Indian stocks)
 *
 * Symbol conversion: RELIANCE.NS → RELIANCE, RELIANCE.BO → RELIANCE
 */

import 'dotenv/config'
import https from 'https'
import http from 'http'
import { IncomingMessage } from 'http'

const FINNHUB_KEY = process.env.FINNHUB_API_KEY ?? ''

// ── Helpers ───────────────────────────────────────────────────────────────────

function toNseSymbol(yahooSymbol: string): string {
  return yahooSymbol.replace(/\.(NS|BO)$/i, '')
}

function toFinnhubSymbol(yahooSymbol: string): string {
  if (yahooSymbol.endsWith('.NS')) return `NSE:${yahooSymbol.slice(0, -3)}`
  if (yahooSymbol.endsWith('.BO')) return `BSE:${yahooSymbol.slice(0, -3)}`
  return yahooSymbol
}

function toCompanyName(yahooSymbol: string): string {
  return yahooSymbol.replace(/\.(NS|BO)$/i, '').toLowerCase()
}

function httpsGet(hostname: string, path: string, headers: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      { hostname, path, headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36', 'Accept': 'application/json', ...headers } },
      (res: IncomingMessage) => {
        // Follow one redirect
        if (res.statusCode === 301 || res.statusCode === 302) {
          const loc = res.headers['location']
          if (loc) {
            const u = new URL(loc)
            resolve(httpsGet(u.hostname, u.pathname + u.search))
            return
          }
        }
        let body = ''
        res.on('data', (c: Buffer) => (body += c.toString()))
        res.on('end', () => resolve(body))
      }
    )
    req.on('error', reject)
    req.setTimeout(10_000, () => { req.destroy(); reject(new Error('Request timeout')) })
  })
}

function jsonResponse(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
  res.end(JSON.stringify(data))
}

function getSymbolParam(req: http.IncomingMessage): string {
  return new URL(req.url ?? '/', 'http://x').searchParams.get('symbol') ?? ''
}

// ── Server-side cache ─────────────────────────────────────────────────────────

const cache = new Map<string, { data: unknown; ts: number }>()

function fromCache<T>(key: string, ttlMs: number): T | null {
  const entry = cache.get(key)
  if (entry && Date.now() - entry.ts < ttlMs) return entry.data as T
  return null
}

function toCache(key: string, data: unknown): void {
  cache.set(key, { data, ts: Date.now() })
  if (cache.size > 200) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0]
    if (oldest) cache.delete(oldest[0])
  }
}

const TTL = {
  profile:    6 * 3600_000,
  news:       10 * 60_000,
  rss:        10 * 60_000,
}

// ── NSE India API ─────────────────────────────────────────────────────────────

interface NseQuoteResponse {
  info?: { symbol?: string; companyName?: string; isin?: string }
  metadata?: { pdSymbolPe?: number; pdSectorPe?: number; industry?: string; listingDate?: string }
  securityInfo?: { faceValue?: number; issuedSize?: number }
  industryInfo?: { macro?: string; sector?: string; industry?: string; basicIndustry?: string }
  priceInfo?: {
    weekHighLow?: { min?: number; max?: number }
    vwap?: number
  }
}

async function fetchNseQuote(symbol: string): Promise<NseQuoteResponse> {
  const body = await httpsGet(
    'www.nseindia.com',
    `/api/quote-equity?symbol=${encodeURIComponent(symbol)}`,
    { 'Referer': 'https://www.nseindia.com' }
  )
  // NSE sometimes returns HTML for bot detection
  if (body.trimStart().startsWith('<')) throw new Error('NSE returned HTML — may be rate limited')
  return JSON.parse(body) as NseQuoteResponse
}

// ── RSS news ──────────────────────────────────────────────────────────────────

export interface RssItem { title: string; link: string; description: string; pubDate: string; source: string }

function extractTag(xml: string, tag: string): string {
  const m = xml.match(new RegExp(`<${tag}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tag}>`, 'i'))
  return m ? m[1].trim() : ''
}

function parseRss(xml: string, sourceName: string): RssItem[] {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map(m => ({
    title: extractTag(m[1], 'title'),
    link: extractTag(m[1], 'link'),
    description: extractTag(m[1], 'description'),
    pubDate: extractTag(m[1], 'pubDate'),
    source: sourceName,
  }))
}

const RSS_FEEDS = [
  { host: 'economictimes.indiatimes.com', path: '/rssfeedsdefault/1977021501.cms', name: 'ET Markets' },
  { host: 'economictimes.indiatimes.com', path: '/markets/stocks/news/rssfeeds/2146842.cms', name: 'ET Stocks' },
  { host: 'www.moneycontrol.com', path: '/rss/latestnews.xml', name: 'Moneycontrol' },
]

export async function fetchRssItems(): Promise<RssItem[]> {
  const results = await Promise.allSettled(
    RSS_FEEDS.map(f => httpsGet(f.host, f.path).then(xml => parseRss(xml, f.name)))
  )
  return results.flatMap(r => r.status === 'fulfilled' ? r.value : [])
}

// ── Abbreviation map for symbol → company name matching ───────────────────────

export const ABBREV_MAP: Record<string, string[]> = {
  'RELIANCE': ['reliance', 'ril'], 'TCS': ['tcs', 'tata consultancy'],
  'HDFCBANK': ['hdfc bank', 'hdfcbank'], 'ICICIBANK': ['icici bank'],
  'INFOSYS': ['infosys', 'infy'], 'SBIN': ['sbi', 'state bank'],
  'WIPRO': ['wipro'], 'HINDUNILVR': ['hindustan unilever', 'hul'],
  'BAJFINANCE': ['bajaj finance'], 'KOTAKBANK': ['kotak'],
  'AXISBANK': ['axis bank'], 'MARUTI': ['maruti', 'msil'],
  'SUNPHARMA': ['sun pharma', 'sun pharmaceutical'],
  'TATAMOTORS': ['tata motors'], 'NTPC': ['ntpc'],
  'BHARTIARTL': ['airtel', 'bharti airtel'], 'LT': ['l&t', 'larsen'],
  'ITC': ['itc'], 'ONGC': ['ongc'], 'ADANIENT': ['adani'],
}

// ── Route handlers ────────────────────────────────────────────────────────────

export async function handleFinnhubProfile(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const rawSymbol = getSymbolParam(req)
  if (!rawSymbol) { jsonResponse(res, 400, { error: 'symbol required' }); return }

  const cacheKey = `nse_profile_${rawSymbol}`
  const cached = fromCache<unknown>(cacheKey, TTL.profile)
  if (cached) { jsonResponse(res, 200, cached); return }

  try {
    const nse = await fetchNseQuote(toNseSymbol(rawSymbol))

    const profile = {
      symbol: rawSymbol.toUpperCase(),
      shortName: nse.info?.companyName ?? rawSymbol,
      longName: nse.info?.companyName ?? null,
      exchange: rawSymbol.endsWith('.BO') ? 'BSE' : 'NSE',
      currency: 'INR',
      sector: nse.industryInfo?.sector ?? nse.industryInfo?.macro ?? null,
      industry: nse.industryInfo?.basicIndustry ?? nse.industryInfo?.industry ?? null,
      longBusinessSummary: null,
      fullTimeEmployees: null,
      website: null,
      phone: null,
      address1: null, city: null, state: null,
      country: 'IN',
      zip: null,
      irWebsite: null,
      isin: nse.info?.isin ?? null,
      faceValue: nse.securityInfo?.faceValue ?? null,
      listingDate: nse.metadata?.listingDate ?? null,
    }

    toCache(cacheKey, profile)
    jsonResponse(res, 200, profile)
  } catch (err) {
    console.error('[nse] profile error:', err)
    jsonResponse(res, 502, { error: (err as Error).message })
  }
}

export async function handleFinnhubFinancials(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const rawSymbol = getSymbolParam(req)
  if (!rawSymbol) { jsonResponse(res, 400, { error: 'symbol required' }); return }

  const cacheKey = `nse_fin_${rawSymbol}`
  const cached = fromCache<unknown>(cacheKey, TTL.profile)
  if (cached) { jsonResponse(res, 200, cached); return }

  try {
    const nse = await fetchNseQuote(toNseSymbol(rawSymbol))
    const sym = rawSymbol.toUpperCase()

    const financials = {
      symbol: sym,
      totalRevenue: null, revenuePerShare: null, revenueGrowth: null,
      grossMargins: null, ebitdaMargins: null, operatingMargins: null, profitMargins: null,
      earningsGrowth: null, totalCash: null, totalCashPerShare: null,
      freeCashflow: null, operatingCashflow: null, ebitda: null,
      totalDebt: null, debtToEquity: null, returnOnEquity: null, returnOnAssets: null,
      currentRatio: null, quickRatio: null,
      recommendationKey: null, recommendationMean: null, numberOfAnalystOpinions: null,
      targetHighPrice: null, targetLowPrice: null, targetMeanPrice: null, targetMedianPrice: null,
    }

    const keyStats = {
      symbol: sym,
      beta: null, beta3Year: null,
      forwardPE: null,
      trailingPE: typeof nse.metadata?.pdSymbolPe === 'number' ? nse.metadata.pdSymbolPe : null,
      priceToBook: null, priceToSalesTrailing12Months: null,
      enterpriseValue: null, enterpriseToRevenue: null, enterpriseToEbitda: null,
      pegRatio: null, trailingEps: null, forwardEps: null,
      sharesOutstanding: typeof nse.securityInfo?.issuedSize === 'number' ? nse.securityInfo.issuedSize : null,
      impliedSharesOutstanding: null,
      floatShares: null, sharesShort: null, sharesShortPriorMonth: null,
      shortRatio: null, shortPercentOfFloat: null,
      heldPercentInsiders: null, heldPercentInstitutions: null,
      lastFiscalYearEnd: null, nextFiscalYearEnd: null, mostRecentQuarter: null,
      profitMargins: null, grossMargins: null,
      earningsQuarterlyGrowth: null, revenueQuarterlyGrowth: null,
      bookValue: null, lastDividendValue: null, lastDividendDate: null,
      fiftyTwoWeekChange: null, sandP52WeekChange: null,
      faceValue: nse.securityInfo?.faceValue ?? null,
      sectorPe: nse.metadata?.pdSectorPe ?? null,
      vwap: nse.priceInfo?.vwap ?? null,
      weekHigh52: nse.priceInfo?.weekHighLow?.max ?? null,
      weekLow52: nse.priceInfo?.weekHighLow?.min ?? null,
    }

    const result = { financials, keyStats }
    toCache(cacheKey, result)
    jsonResponse(res, 200, result)
  } catch (err) {
    console.error('[nse] financials error:', err)
    jsonResponse(res, 502, { error: (err as Error).message })
  }
}

// Earnings not available from NSE without session
export async function handleFinnhubEarnings(_req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const rawSymbol = getSymbolParam(_req)
  jsonResponse(res, 200, {
    symbol: rawSymbol.toUpperCase(),
    earningsDate: null, earningsAverage: null, earningsLow: null, earningsHigh: null,
    earningsHistory: [], earningsEstimates: [], revenueEstimates: [],
  })
}

// Analyst recommendations not available free for Indian stocks
export async function handleFinnhubRecommendations(_req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  jsonResponse(res, 200, [])
}

// ── News: Finnhub company news + RSS ─────────────────────────────────────────

export async function handleFinnhubNews(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const rawSymbol = getSymbolParam(req)

  // General market news → RSS only
  if (!rawSymbol) {
    const cacheKey = 'market_news'
    const cached = fromCache<unknown>(cacheKey, TTL.rss)
    if (cached) { jsonResponse(res, 200, cached); return }

    try {
      const items = await fetchRssItems()
      const articles = items.slice(0, 20).map((item, i) => ({
        uuid: `rss_${i}_${Date.now()}`,
        title: item.title,
        publisher: item.source,
        link: item.link,
        providerPublishTime: item.pubDate ? Math.floor(new Date(item.pubDate).getTime() / 1000) : Math.floor(Date.now() / 1000),
        type: 'STORY', thumbnail: null, relatedTickers: [],
      }))
      toCache(cacheKey, articles)
      jsonResponse(res, 200, articles)
    } catch (err) {
      jsonResponse(res, 502, { error: (err as Error).message })
    }
    return
  }

  // Stock news → Finnhub + RSS filtered by company name
  const cacheKey = `news_${rawSymbol}`
  const cached = fromCache<unknown>(cacheKey, TTL.news)
  if (cached) { jsonResponse(res, 200, cached); return }

  const companyName = toCompanyName(rawSymbol)
  // Build a list of search terms: base symbol + known abbreviations
  const searchTerms: string[] = [companyName, ...(ABBREV_MAP[companyName.toUpperCase()] ?? [])]
  const articles: unknown[] = []

  // Finnhub company news (may return empty for Indian stocks, that's OK)
  if (FINNHUB_KEY) {
    try {
      const sym = toFinnhubSymbol(rawSymbol)
      const to = new Date().toISOString().slice(0, 10)
      const from = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10)
      const body = await httpsGet('api.finnhub.io', `/api/v1/company-news?symbol=${encodeURIComponent(sym)}&from=${from}&to=${to}&token=${FINNHUB_KEY}`)
      const news = JSON.parse(body) as Record<string, unknown>[]
      if (Array.isArray(news)) {
        for (const n of news.slice(0, 15)) {
          articles.push({
            uuid: String(n['id'] ?? Math.random()),
            title: String(n['headline'] ?? ''),
            publisher: String(n['source'] ?? 'Finnhub'),
            link: String(n['url'] ?? ''),
            providerPublishTime: Number(n['datetime'] ?? 0),
            type: 'STORY',
            thumbnail: n['image'] ? { resolutions: [{ url: n['image'], width: 640, height: 360, tag: 'original' }] } : null,
            relatedTickers: [],
          })
        }
      }
    } catch { /* Finnhub failure is non-fatal */ }
  }

  // RSS filtered by company name / abbreviations
  try {
    const rssItems = await fetchRssItems()
    for (const item of rssItems) {
      const text = (item.title + ' ' + item.description).toLowerCase()
      if (!searchTerms.some(t => text.includes(t))) continue
      articles.push({
        uuid: `rss_${Buffer.from(item.link).toString('base64').slice(0, 12)}`,
        title: item.title,
        publisher: item.source,
        link: item.link,
        providerPublishTime: item.pubDate ? Math.floor(new Date(item.pubDate).getTime() / 1000) : Math.floor(Date.now() / 1000),
        type: 'STORY', thumbnail: null, relatedTickers: [rawSymbol],
      })
    }
  } catch { /* RSS failure is non-fatal */ }

  toCache(cacheKey, articles)
  jsonResponse(res, 200, articles)
}
