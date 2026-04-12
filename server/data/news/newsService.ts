/**
 * News service — fetches RSS headlines and filters by watchlist symbols.
 *
 * Uses the existing fetchRssItems() and ABBREV_MAP from server/finnhub.ts.
 * No Google News RSS. No new dependencies.
 * NEVER throws.
 */

import { fetchRssItems, RssItem, ABBREV_MAP } from '../../../server/finnhub.js'

export async function fetchAndPersistNews(
  symbols: string[]
): Promise<Record<string, RssItem[]>> {
  try {
    const allItems = await fetchRssItems()
    const result: Record<string, RssItem[]> = {}

    for (const rawSymbol of symbols) {
      const symbol = rawSymbol.toUpperCase()
      const companyName = symbol.toLowerCase()
      const searchTerms: string[] = [companyName, ...(ABBREV_MAP[symbol] ?? [])]

      const matching = allItems.filter(item => {
        const text = (item.title + ' ' + item.description).toLowerCase()
        return searchTerms.some(t => text.includes(t))
      })

      if (matching.length > 0) {
        result[symbol] = matching.slice(0, 5)
      }
    }

    return result
  } catch (err) {
    console.error('[newsService] Failed to fetch RSS items:', (err as Error).message)
    return {}
  }
}
