/**
 * buildAndSaveMarketContext — orchestrator for the 06:00 IST cron job.
 *
 * Fetches Nifty/VIX (NSE, falls back to Groww NIFTYBEES), FII/DII, sector
 * performance, and news. Each sub-fetch is isolated in its own try/catch so
 * one failure does not abort the entire job.
 *
 * Idempotent: if a MarketContextHistory document already exists for todayKey,
 * returns it immediately without re-fetching.
 */

import dayjs from 'dayjs'
import { nseGet } from '../data/nse/nseClient.js'
import { growwFetch, NIFTY50_SYMBOLS } from '../../server/groww.js'
import { fetchFiiDiiFlow } from '../data/nse/fiiDii.js'
import { fetchSectorPerformance } from '../data/nse/sectorIndices.js'
import { fetchAndPersistNews } from '../data/news/newsService.js'
import { MarketContextHistory, IMarketContextHistory } from '../models/MarketContextHistory.js'
import { DailyRunState } from '../models/DailyRunState.js'

type NiftySource = 'NSE' | 'GROWW' | 'UNAVAILABLE'
type VixSource = 'NSE' | 'UNAVAILABLE'
type SectorSource = 'NSE' | 'GROWW' | 'UNAVAILABLE'
type NewsSource = 'RSS' | 'UNAVAILABLE'

export async function buildAndSaveMarketContext(): Promise<IMarketContextHistory | null> {
  const todayKey = dayjs().format('YYYY-MM-DD')

  // Idempotency check
  try {
    const existing = await MarketContextHistory.findOne({ todayKey })
    if (existing) {
      console.log(`[marketContext] Already exists for ${todayKey} — returning cached`)
      return existing
    }
  } catch (err) {
    console.warn('[marketContext] Idempotency check failed:', (err as Error).message)
  }

  // Initialize all collected data with safe defaults
  let niftyPrice: number | null = null
  let niftyChange1D: number | null = null
  let niftyYearHigh: number | null = null
  let niftyYearLow: number | null = null
  let vix: number | null = null
  let niftySource: NiftySource = 'UNAVAILABLE'
  let vixSource: VixSource = 'UNAVAILABLE'

  // 4. Fetch Nifty + VIX from NSE /api/allIndices
  try {
    const indices = await nseGet('/api/allIndices')
    const data = (indices['data'] as Record<string, unknown>[]) ?? []

    // Find NIFTY 50 entry
    const nifty50 = data.find(item => {
      const name = String(item['index'] ?? item['indexName'] ?? '')
      return name.toUpperCase() === 'NIFTY 50'
    })

    if (nifty50) {
      niftyPrice = (nifty50['last'] as number) ?? (nifty50['lastPrice'] as number) ?? null
      niftyChange1D = (nifty50['percentChange'] as number) ?? (nifty50['pChange'] as number) ?? null
      niftyYearHigh = (nifty50['yearHigh'] as number) ?? null
      niftyYearLow = (nifty50['yearLow'] as number) ?? null
      niftySource = 'NSE'
      console.log(`[marketContext] Nifty 50 from NSE: ${niftyPrice} (${niftyChange1D}%)`)
    }

    // Find India VIX entry
    const indiaVix = data.find(item => {
      const name = String(item['index'] ?? item['indexName'] ?? '')
      return name.toUpperCase().includes('INDIA VIX')
    })

    if (indiaVix) {
      vix = (indiaVix['last'] as number) ?? (indiaVix['lastPrice'] as number) ?? null
      vixSource = 'NSE'
      console.log(`[marketContext] India VIX from NSE: ${vix}`)
    }
  } catch (nseErr) {
    console.warn('[marketContext] NSE allIndices failed:', (nseErr as Error).message)

    // Nifty fallback: Groww NIFTYBEES quote
    try {
      const p = await growwFetch('/v1/live-data/quote', {
        trading_symbol: 'NIFTYBEES',
        exchange: 'NSE',
        segment: 'CASH',
      })
      niftyPrice = (p['last_price'] as number) ?? null
      niftyChange1D = (p['day_change_perc'] as number) ?? null
      niftySource = 'GROWW'
      // VIX has no Groww fallback — stays UNAVAILABLE
      console.log(`[marketContext] Nifty proxy (NIFTYBEES) from Groww: ${niftyPrice}`)
    } catch (growwErr) {
      console.warn('[marketContext] Groww NIFTYBEES fallback failed:', (growwErr as Error).message)
    }
  }

  // 5. FII/DII — already never throws
  const fiiDii = await fetchFiiDiiFlow()
  const fiiSource = fiiDii.source === 'NSE' ? 'NSE' : 'UNAVAILABLE'
  console.log(`[marketContext] FII: ${fiiDii.fiiNetCr} Cr (${fiiDii.fiiActivity}), DII: ${fiiDii.diiNetCr} Cr (${fiiDii.diiActivity})`)

  // 6. Sector performance — already never throws
  const sectors = await fetchSectorPerformance()
  const sectorSource: SectorSource =
    sectors.source === 'NSE' ? 'NSE' :
    sectors.source === 'GROWW' ? 'GROWW' : 'UNAVAILABLE'
  console.log(`[marketContext] Sectors: ${sectors.all.length} entries, source=${sectors.source}`)

  // 7. News
  let newsSnapshot: Record<string, Array<{ title: string; source: string; link: string; pubDate: string }>> = {}
  let newsSource: NewsSource = 'UNAVAILABLE'
  try {
    const rawNews = await fetchAndPersistNews(NIFTY50_SYMBOLS)
    // Normalize to the stored shape (RssItem has title, source, link, pubDate)
    for (const [sym, items] of Object.entries(rawNews)) {
      newsSnapshot[sym] = items.map(item => ({
        title: item.title,
        source: item.source,
        link: item.link,
        pubDate: item.pubDate,
      }))
    }
    newsSource = 'RSS'
    console.log(`[marketContext] News: ${Object.keys(newsSnapshot).length} symbols with coverage`)
  } catch (newsErr) {
    console.warn('[marketContext] News fetch failed:', (newsErr as Error).message)
  }

  // 8. Persist MarketContextHistory
  try {
    const doc = await MarketContextHistory.create({
      todayKey,
      niftyPrice,
      niftyChange1D,
      niftyYearHigh,
      niftyYearLow,
      vix,
      fiiNetCr: fiiDii.fiiNetCr,
      fiiActivity: fiiDii.fiiActivity,
      diiNetCr: fiiDii.diiNetCr,
      diiActivity: fiiDii.diiActivity,
      leadingSector: sectors.leading?.name ?? null,
      laggingSector: sectors.lagging?.name ?? null,
      sectorData: sectors.all.map(s => ({
        name: s.name,
        price: s.price,
        change1D: s.change1D,
        source: s.source,
      })),
      newsSnapshot,
      sources: {
        nifty: niftySource,
        vix: vixSource,
        fiiDii: fiiSource,
        sectors: sectorSource,
        news: newsSource,
      },
    })

    // 9. Update DailyRunState
    try {
      await DailyRunState.updateOne(
        { todayKey },
        { $set: { marketContextDone: true, marketContextId: doc._id } },
        { upsert: true }
      )
    } catch (stateErr) {
      console.warn('[marketContext] DailyRunState update failed:', (stateErr as Error).message)
    }

    console.log(`[marketContext] Saved for ${todayKey} — _id: ${doc._id}`)
    return doc
  } catch (saveErr) {
    console.error('[marketContext] Failed to save MarketContextHistory:', (saveErr as Error).message)
    return null
  }
}
