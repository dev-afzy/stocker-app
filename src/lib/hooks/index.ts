// ─────────────────────────────────────────────────────────────────────────────
// Hooks barrel
// ─────────────────────────────────────────────────────────────────────────────

export { useStockQuote } from './useStockQuote'
export type { UseStockQuoteOptions } from './useStockQuote'

export { useHistory } from './useHistory'
export type { UseHistoryOptions } from './useHistory'

export {
  useFundamentals,
  useCompanyProfile,
  useFinancialData,
  useKeyStatistics,
} from './useFundamentals'
export type { Fundamentals } from './useFundamentals'

export { useWatchlist } from './useWatchlist'
export type { WatchlistEntry, UseWatchlistReturn } from './useWatchlist'
