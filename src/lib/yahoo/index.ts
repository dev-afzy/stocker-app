// ─────────────────────────────────────────────────────────────────────────────
// Yahoo Finance module barrel — single import point for consumers
// ─────────────────────────────────────────────────────────────────────────────

// Client (low-level, rarely imported directly by UI code)
export { yfFetch, invalidateCrumb } from './client'

// Quote
export { fetchQuote, fetchQuoteBatch, transformQuote } from './quote'

// History
export { fetchHistory } from './history'
export type { FetchHistoryOptions } from './history'

// Fundamentals
export {
  fetchCompanyProfile,
  fetchFinancialData,
  fetchKeyStatistics,
  fetchEarningsData,
  fetchDividendData,
  fetchAnalystRecommendations,
  fetchRecommendationTrend,
  fetchInstitutionalHolders,
} from './fundamentals'

// Options
export { fetchOptionChain, fetchOptionExpirations } from './options'

// News
export { fetchStockNews, fetchMarketNews } from './news'

// Search
export { searchSymbols } from './search'

// Screener
export {
  fetchGainers,
  fetchLosers,
  fetchMostActive,
  fetchUndervaluedLargeCaps,
  fetchGrowthTechStocks,
  fetchSectorPerformance,
} from './screener'

// Trending
export { fetchTrendingIndia } from './trending'

// Symbol resolution
export { resolveSymbol, encodeSymbol, INDIAN_UNIVERSE, INDIAN_INDICES } from './symbols'

// Schemas (for consumers who want to run their own validation)
export * as schemas from './schemas'
