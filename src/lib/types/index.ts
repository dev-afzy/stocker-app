// ─────────────────────────────────────────────────────────────────────────────
// Core domain types for the Yahoo Finance data layer
// All monetary values are in the instrument's native currency unless noted.
// All timestamps are Unix epoch seconds (YF convention) unless typed as string.
// ─────────────────────────────────────────────────────────────────────────────

// ── Quote ─────────────────────────────────────────────────────────────────────

export interface StockQuote {
  symbol: string
  shortName: string
  longName: string | null
  currency: string
  exchange: string
  quoteType: 'EQUITY' | 'ETF' | 'MUTUALFUND' | 'INDEX' | 'CRYPTOCURRENCY' | 'FUTURE' | string

  // Price
  regularMarketPrice: number
  regularMarketChange: number
  regularMarketChangePercent: number
  regularMarketOpen: number
  regularMarketDayHigh: number
  regularMarketDayLow: number
  regularMarketPreviousClose: number
  regularMarketVolume: number
  regularMarketTime: number // epoch seconds

  // Extended hours
  preMarketPrice: number | null
  preMarketChange: number | null
  preMarketChangePercent: number | null
  postMarketPrice: number | null
  postMarketChange: number | null
  postMarketChangePercent: number | null

  // Valuation
  marketCap: number | null
  trailingPE: number | null
  forwardPE: number | null
  priceToBook: number | null
  trailingEps: number | null
  forwardEps: number | null

  // Range
  fiftyTwoWeekHigh: number
  fiftyTwoWeekLow: number
  fiftyTwoWeekChangePercent: number | null
  fiftyDayAverage: number | null
  twoHundredDayAverage: number | null

  // Volume averages
  averageDailyVolume3Month: number | null
  averageDailyVolume10Day: number | null

  // Dividends
  dividendRate: number | null
  dividendYield: number | null
  exDividendDate: number | null

  // State
  marketState: 'PRE' | 'REGULAR' | 'POST' | 'CLOSED' | 'PREPRE' | 'POSTPOST'
}

// ── OHLCV candle ─────────────────────────────────────────────────────────────

export interface OHLCVCandle {
  date: string          // ISO-8601 date string, e.g. "2024-03-15"
  timestamp: number     // epoch seconds (source value from YF)
  open: number
  high: number
  low: number
  close: number
  adjClose: number | null
  volume: number
}

export type ChartInterval =
  | '1m' | '2m' | '5m' | '15m' | '30m' | '60m' | '90m'
  | '1h' | '1d' | '5d' | '1wk' | '1mo' | '3mo'

export type ChartRange =
  | '1d' | '5d' | '1mo' | '3mo' | '6mo'
  | '1y' | '2y' | '5y' | '10y' | 'ytd' | 'max'

// ── Company Profile ───────────────────────────────────────────────────────────

export interface CompanyProfile {
  symbol: string
  shortName: string
  longName: string | null
  exchange: string | null
  currency: string
  sector: string | null
  industry: string | null
  longBusinessSummary: string | null
  fullTimeEmployees: number | null
  website: string | null
  phone: string | null
  address1: string | null
  city: string | null
  state: string | null
  country: string | null
  zip: string | null
  irWebsite: string | null
}

// ── Financial data ────────────────────────────────────────────────────────────

export interface FinancialData {
  symbol: string

  // Revenue
  totalRevenue: number | null
  revenuePerShare: number | null
  revenueGrowth: number | null       // YoY, fractional (e.g. 0.12 = 12%)

  // Margins
  grossMargins: number | null
  ebitdaMargins: number | null
  operatingMargins: number | null
  profitMargins: number | null

  // Earnings
  earningsGrowth: number | null

  // Cash
  totalCash: number | null
  totalCashPerShare: number | null
  freeCashflow: number | null
  operatingCashflow: number | null
  ebitda: number | null

  // Debt
  totalDebt: number | null
  debtToEquity: number | null        // ratio, e.g. 1.45 = 145%

  // Returns
  returnOnEquity: number | null      // fractional
  returnOnAssets: number | null      // fractional

  // Liquidity
  currentRatio: number | null
  quickRatio: number | null

  // Recommendation
  recommendationKey: 'strong_buy' | 'buy' | 'hold' | 'underperform' | 'sell' | string | null
  recommendationMean: number | null  // 1 = strong buy, 5 = sell
  numberOfAnalystOpinions: number | null

  // Target prices
  targetHighPrice: number | null
  targetLowPrice: number | null
  targetMeanPrice: number | null
  targetMedianPrice: number | null
}

// ── Key statistics ────────────────────────────────────────────────────────────

export interface KeyStatistics {
  symbol: string

  // Risk
  beta: number | null
  beta3Year: number | null

  // Valuation multiples
  forwardPE: number | null
  trailingPE: number | null
  priceToBook: number | null
  priceToSalesTrailing12Months: number | null
  enterpriseValue: number | null
  enterpriseToRevenue: number | null
  enterpriseToEbitda: number | null
  pegRatio: number | null

  // EPS
  trailingEps: number | null
  forwardEps: number | null

  // Shares
  sharesOutstanding: number | null
  impliedSharesOutstanding: number | null
  floatShares: number | null
  sharesShort: number | null
  sharesShortPriorMonth: number | null
  shortRatio: number | null            // days to cover
  shortPercentOfFloat: number | null   // fractional

  // Insider/institution ownership
  heldPercentInsiders: number | null
  heldPercentInstitutions: number | null

  // Dates (epoch seconds)
  lastFiscalYearEnd: number | null
  nextFiscalYearEnd: number | null
  mostRecentQuarter: number | null

  // Profitability
  profitMargins: number | null
  grossMargins: number | null

  // Growth
  earningsQuarterlyGrowth: number | null
  revenueQuarterlyGrowth: number | null

  // Book value
  bookValue: number | null

  // Dividends
  lastDividendValue: number | null
  lastDividendDate: number | null    // epoch seconds

  // 52-week
  fiftyTwoWeekChange: number | null  // fractional
  sandP52WeekChange: number | null   // S&P 500 comparator, fractional

  // NSE-specific (populated from NSE India public API)
  faceValue: number | null
  sectorPe: number | null
  vwap: number | null
  weekHigh52: number | null
  weekLow52: number | null
}

// ── Earnings ──────────────────────────────────────────────────────────────────

export interface EarningsEstimate {
  period: string              // e.g. "0q" (current quarter), "+1q", "0y", "+1y"
  avg: number | null
  low: number | null
  high: number | null
  yearAgoEps: number | null
  numberOfAnalysts: number | null
  growth: number | null
}

export interface RevenueEstimate {
  period: string
  avg: number | null
  low: number | null
  high: number | null
  yearAgoRevenue: number | null
  numberOfAnalysts: number | null
  growth: number | null
}

export interface EarningsHistory {
  date: string               // ISO-8601
  quarter: string            // e.g. "3Q2023"
  epsActual: number | null
  epsEstimate: number | null
  epsDifference: number | null
  surprisePercent: number | null
}

export interface EarningsData {
  symbol: string
  earningsDate: number[] | null      // upcoming earnings epoch timestamps
  earningsAverage: number | null
  earningsLow: number | null
  earningsHigh: number | null
  earningsHistory: EarningsHistory[]
  earningsEstimates: EarningsEstimate[]
  revenueEstimates: RevenueEstimate[]
}

// ── Dividends ─────────────────────────────────────────────────────────────────

export interface DividendEvent {
  date: string               // ISO-8601
  amount: number
  currency: string
}

export interface DividendData {
  symbol: string
  trailingAnnualDividendRate: number | null
  trailingAnnualDividendYield: number | null
  dividendRate: number | null         // forward
  dividendYield: number | null        // forward
  exDividendDate: number | null       // epoch seconds
  payoutRatio: number | null          // fractional
  fiveYearAvgDividendYield: number | null
  lastDividendValue: number | null
  lastDividendDate: number | null
  history: DividendEvent[]
}

// ── Analyst recommendations ───────────────────────────────────────────────────

export interface AnalystRecommendation {
  firm: string
  toGrade: string
  fromGrade: string | null
  action: 'main' | 'reit' | 'up' | 'down' | 'init' | 'drop' | string
  date: string               // ISO-8601
}

export interface RecommendationTrend {
  period: string             // e.g. "0m", "-1m", "-2m", "-3m"
  strongBuy: number
  buy: number
  hold: number
  sell: number
  strongSell: number
}

// ── Options ───────────────────────────────────────────────────────────────────

export interface OptionsContract {
  contractSymbol: string
  strike: number
  currency: string
  lastPrice: number
  change: number
  percentChange: number
  volume: number | null
  openInterest: number | null
  bid: number | null
  ask: number | null
  contractSize: 'REGULAR' | string
  expiration: number         // epoch seconds
  lastTradeDate: number      // epoch seconds
  impliedVolatility: number | null
  inTheMoney: boolean

  // Greeks (not always returned by YF — usually need a separate pricing model)
  delta: number | null
  gamma: number | null
  theta: number | null
  vega: number | null
}

export interface OptionChain {
  symbol: string
  expirationDate: number     // epoch seconds (selected expiry)
  expirationDates: number[]  // all available expiry timestamps
  strikes: number[]
  hasMiniOptions: boolean
  calls: OptionsContract[]
  puts: OptionsContract[]
}

// ── News ──────────────────────────────────────────────────────────────────────

export interface NewsArticle {
  uuid: string
  title: string
  publisher: string
  link: string
  providerPublishTime: number  // epoch seconds
  type: 'STORY' | 'VIDEO' | string
  thumbnail: {
    resolutions: Array<{
      url: string
      width: number
      height: number
      tag: string
    }>
  } | null
  relatedTickers: string[]
}

// ── Institutional holders ─────────────────────────────────────────────────────

export interface InstitutionalHolder {
  organization: string
  pctHeld: number | null        // fractional, e.g. 0.0523 = 5.23%
  shares: number | null
  value: number | null
  reportDate: string | null     // ISO-8601
}

export interface MajorHolder {
  insidersPercentHeld: number | null
  institutionsPercentHeld: number | null
  institutionsFloatPercentHeld: number | null
  institutionsCount: number | null
}

// ── Market movers ─────────────────────────────────────────────────────────────

export interface MarketMover {
  symbol: string
  shortName: string | null
  regularMarketPrice: number
  regularMarketChange: number
  regularMarketChangePercent: number
  regularMarketVolume: number
  marketCap: number | null
}

// ── Sector performance ────────────────────────────────────────────────────────

export interface SectorPerformance {
  sector: string
  dayReturn: number | null      // fractional
  weekReturn: number | null
  monthReturn: number | null
  threeMonthReturn: number | null
  ytdReturn: number | null
  yearReturn: number | null
  threeYearReturn: number | null
  fiveYearReturn: number | null
  marketWeight: number | null   // fractional
}

// ── Search ────────────────────────────────────────────────────────────────────

export interface SearchResult {
  symbol: string
  shortname: string | null
  longname: string | null
  exchDisp: string | null
  typeDisp: 'Equity' | 'ETF' | 'Mutual Fund' | 'Index' | 'Future' | 'Currency' | string
  score: number | null
}

// ── Error types ───────────────────────────────────────────────────────────────

export class YFError extends Error {
  constructor(message: string, public readonly code: string) {
    super(message)
    this.name = 'YFError'
  }
}

export class RateLimitError extends YFError {
  constructor(retryAfterSeconds?: number) {
    super(
      retryAfterSeconds
        ? `Yahoo Finance rate limit hit. Retry after ${retryAfterSeconds}s.`
        : 'Yahoo Finance rate limit hit.',
      'RATE_LIMIT'
    )
    this.name = 'RateLimitError'
    this.retryAfterSeconds = retryAfterSeconds ?? null
  }
  readonly retryAfterSeconds: number | null
}

export class SymbolNotFoundError extends YFError {
  constructor(symbol: string) {
    super(`Symbol "${symbol}" was not found on Yahoo Finance.`, 'SYMBOL_NOT_FOUND')
    this.name = 'SymbolNotFoundError'
    this.symbol = symbol
  }
  readonly symbol: string
}

export class NetworkError extends YFError {
  constructor(message: string, public readonly statusCode?: number) {
    super(message, 'NETWORK_ERROR')
    this.name = 'NetworkError'
  }
}

export class ParseError extends YFError {
  constructor(message: string, public readonly raw?: unknown) {
    super(message, 'PARSE_ERROR')
    this.name = 'ParseError'
  }
}

// ── Hook return helpers ───────────────────────────────────────────────────────

export type LoadingState = 'idle' | 'loading' | 'success' | 'error'

export interface AsyncResult<T> {
  data: T | null
  error: YFError | Error | null
  status: LoadingState
  isLoading: boolean
  isError: boolean
  isSuccess: boolean
  isStale: boolean
  lastFetchedAt: number | null  // epoch ms
}
