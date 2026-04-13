// ── Data fetching layer ───────────────────────────────────────────────────────

import https from "https"
import { IncomingMessage } from "http"
import type { Candle, NseData, RedditPost } from "./types.js"

// ── HTTP helper ───────────────────────────────────────────────────────────────

function httpsGet(hostname: string, path: string, headers: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      {
        hostname, path,
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept: "application/json",
          ...headers,
        },
      },
      (res: IncomingMessage) => {
        if ((res.statusCode === 301 || res.statusCode === 302) && res.headers.location) {
          const u = new URL(res.headers.location)
          resolve(httpsGet(u.hostname, u.pathname + u.search))
          return
        }
        let body = ""
        res.on("data", (c: Buffer) => (body += c.toString()))
        res.on("end", () => resolve(body))
      }
    )
    req.on("error", reject)
    req.setTimeout(12_000, () => { req.destroy(); reject(new Error("Request timeout")) })
  })
}

// ── Groww historical data ─────────────────────────────────────────────────────

function toGrowwDate(d: Date): string {
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000)
  return ist.toISOString().replace("T", " ").substring(0, 19)
}

export async function fetchGrowwHistory(symbol: string, exchange: string, days = 365): Promise<Candle[]> {
  const apiKey = process.env.GROWW_API_KEY
  if (!apiKey) throw new Error("GROWW_API_KEY not set")

  const now = new Date()
  const start = new Date(now.getTime() - days * 24 * 60 * 60 * 1000)

  const istStart = new Date(start.getTime() + 5.5 * 60 * 60 * 1000)
  const startStr = toGrowwDate(new Date(Date.UTC(istStart.getUTCFullYear(), istStart.getUTCMonth(), istStart.getUTCDate(), 3, 45, 0)))
  const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000)
  const endStr = toGrowwDate(new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate(), 10, 0, 0)))

  const params = new URLSearchParams({ trading_symbol: symbol, exchange, segment: "CASH", start_time: startStr, end_time: endStr, interval_in_minutes: "1440" })
  const url = new URL(`https://api.groww.in/v1/historical/candle/range?${params}`)

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json", "X-API-VERSION": "1.0" },
  })
  if (!res.ok) throw new Error(`Groww history HTTP ${res.status}`)

  const data = await res.json() as Record<string, unknown>
  const payload = (data["payload"] ?? data) as Record<string, unknown>
  const candles = payload["candles"] as [number, number, number, number, number, number][] | undefined

  if (!candles?.length) return []

  return candles.map(([ts, open, high, low, close, volume]) => ({
    date: new Date(ts * 1000).toISOString().substring(0, 10),
    open, high, low, close, volume,
  }))
}

// ── NSE India public API ──────────────────────────────────────────────────────

export async function fetchNseData(symbol: string): Promise<NseData> {
  const empty: NseData = { companyName: null, sector: null, industry: null, trailingPE: null, sectorPE: null, weekHigh52: null, weekLow52: null, vwap: null, faceValue: null, sharesOutstanding: null, isin: null }
  try {
    const body = await httpsGet("www.nseindia.com", `/api/quote-equity?symbol=${encodeURIComponent(symbol)}`, { Referer: "https://www.nseindia.com" })
    if (body.trimStart().startsWith("<")) return empty
    const d = JSON.parse(body) as Record<string, unknown>
    const info = d["info"] as Record<string, unknown> | undefined
    const meta = d["metadata"] as Record<string, unknown> | undefined
    const sec = d["securityInfo"] as Record<string, unknown> | undefined
    const ind = d["industryInfo"] as Record<string, unknown> | undefined
    const price = d["priceInfo"] as Record<string, unknown> | undefined
    const whl = price?.["weekHighLow"] as Record<string, number> | undefined
    return {
      companyName: (info?.["companyName"] as string) ?? null,
      sector: (ind?.["sector"] as string) ?? (ind?.["macro"] as string) ?? null,
      industry: (ind?.["basicIndustry"] as string) ?? (ind?.["industry"] as string) ?? null,
      trailingPE: typeof meta?.["pdSymbolPe"] === "number" ? meta["pdSymbolPe"] as number : null,
      sectorPE: typeof meta?.["pdSectorPe"] === "number" ? meta["pdSectorPe"] as number : null,
      weekHigh52: whl?.["max"] ?? null,
      weekLow52: whl?.["min"] ?? null,
      vwap: typeof price?.["vwap"] === "number" ? price["vwap"] as number : null,
      faceValue: typeof sec?.["faceValue"] === "number" ? sec["faceValue"] as number : null,
      sharesOutstanding: typeof sec?.["issuedSize"] === "number" ? sec["issuedSize"] as number : null,
      isin: (info?.["isin"] as string) ?? null,
    }
  } catch {
    return empty
  }
}

// ── RSS news ──────────────────────────────────────────────────────────────────

interface RssItem { title: string; description: string; link: string; pubDate: string; source: string }

function extractTag(xml: string, tag: string): string {
  const m = xml.match(new RegExp(`<${tag}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tag}>`, "i"))
  return m ? m[1].trim() : ""
}

function parseRss(xml: string, source: string): RssItem[] {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map(m => ({
    title: extractTag(m[1], "title"),
    description: extractTag(m[1], "description"),
    link: extractTag(m[1], "link"),
    pubDate: extractTag(m[1], "pubDate"),
    source,
  }))
}

const RSS_FEEDS = [
  { host: "economictimes.indiatimes.com", path: "/rssfeedsdefault/1977021501.cms", name: "ET Markets" },
  { host: "economictimes.indiatimes.com", path: "/markets/stocks/news/rssfeeds/2146842.cms", name: "ET Stocks" },
  { host: "www.moneycontrol.com", path: "/rss/latestnews.xml", name: "Moneycontrol" },
]

// Abbreviation map for better article matching
const ABBREV_MAP: Record<string, string[]> = {
  RELIANCE: ["reliance", "ril"], TCS: ["tcs", "tata consultancy"], HDFCBANK: ["hdfc bank"],
  ICICIBANK: ["icici bank"], INFOSYS: ["infosys", "infy"], SBIN: ["sbi", "state bank"],
  WIPRO: ["wipro"], HINDUNILVR: ["hindustan unilever", "hul"], BAJFINANCE: ["bajaj finance"],
  KOTAKBANK: ["kotak"], AXISBANK: ["axis bank"], MARUTI: ["maruti", "msil"],
  SUNPHARMA: ["sun pharma"], TATAMOTORS: ["tata motors"], NTPC: ["ntpc"],
  BHARTIARTL: ["airtel", "bharti airtel"], LT: ["l&t", "larsen"], ITC: ["itc"],
  ONGC: ["ongc"], ADANIENT: ["adani enterprises"], ADANIPORTS: ["adani ports"],
  TECHM: ["tech mahindra"], HCLTECH: ["hcl tech"], ASIANPAINT: ["asian paints"],
  TITAN: ["titan"], ULTRACEMCO: ["ultratech"], NESTLEIND: ["nestle"],
  BAJAJFINSV: ["bajaj finserv"], COALINDIA: ["coal india"], POWERGRID: ["power grid"],
}

export async function fetchNewsForSymbol(symbol: string): Promise<RssItem[]> {
  const results = await Promise.allSettled(RSS_FEEDS.map(f => httpsGet(f.host, f.path).then(xml => parseRss(xml, f.name))))
  const all = results.flatMap(r => r.status === "fulfilled" ? r.value : [])

  const terms = [symbol.toLowerCase(), ...(ABBREV_MAP[symbol.toUpperCase()] ?? [])]
  return all.filter(item => {
    const text = (item.title + " " + item.description).toLowerCase()
    return terms.some(t => text.includes(t))
  }).slice(0, 20)
}

export async function fetchMarketNews(): Promise<RssItem[]> {
  const results = await Promise.allSettled(RSS_FEEDS.map(f => httpsGet(f.host, f.path).then(xml => parseRss(xml, f.name))))
  return results.flatMap(r => r.status === "fulfilled" ? r.value : []).slice(0, 25)
}

// ── Reddit ────────────────────────────────────────────────────────────────────

export async function fetchRedditPosts(query: string): Promise<RedditPost[]> {
  const subreddits = ["IndianStockMarket", "IndianStreetBets", "Dalal_Street_Bets"]
  const posts: RedditPost[] = []

  for (const sub of subreddits) {
    try {
      const url = `https://www.reddit.com/r/${sub}/search.json?q=${encodeURIComponent(query)}&sort=new&limit=15&restrict_sr=1`
      const body = await httpsGet("www.reddit.com", `/r/${sub}/search.json?q=${encodeURIComponent(query)}&sort=new&limit=15&restrict_sr=1`)
      void url
      const data = JSON.parse(body) as Record<string, unknown>
      const children = ((data["data"] as Record<string, unknown>)?.["children"] as Record<string, unknown>[]) ?? []
      for (const child of children) {
        const p = child["data"] as Record<string, unknown>
        posts.push({
          title: String(p["title"] ?? ""),
          score: Number(p["score"] ?? 0),
          numComments: Number(p["num_comments"] ?? 0),
          url: String(p["url"] ?? ""),
          created: Number(p["created_utc"] ?? 0),
        })
      }
    } catch { /* subreddit fetch failure is non-fatal */ }
  }

  // Filter to posts from last 90 days
  const cutoff = Date.now() / 1000 - 90 * 86400
  return posts.filter(p => p.created > cutoff).slice(0, 25)
}
