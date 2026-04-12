/**
 * Compatibility shim — re-exports from the Yahoo Finance layer.
 * Old code that imported from './api' continues to work unchanged.
 */
export type { OHLCVCandle as Candle } from './types'
export { fetchQuote, fetchHistory, searchSymbols } from './yahoo'
