// ─────────────────────────────────────────────────────────────────────────────
// Zod runtime validation schemas for Yahoo Finance response shapes
//
// These schemas are INTENTIONALLY lenient — YF's API is inconsistent across
// regions, instruments, and time.  Every field that is "usually present" is
// typed as optional or nullable here.  The goal is:
//   - Reject obviously wrong payloads (missing top-level keys)
//   - Coerce and pass through everything else so transforms can handle it
//
// Usage:
//   import { quoteResponseSchema } from './schemas'
//   const parsed = quoteResponseSchema.safeParse(rawResponse)
//   if (!parsed.success) throw new ParseError(...)
//   const result = parsed.data.quoteResponse.result[0]
// ─────────────────────────────────────────────────────────────────────────────

// NOTE: This file requires zod as a dependency.
// Add it:  npm install zod
// Then import { z } works below.

import { z } from 'zod'

// ── Primitives ────────────────────────────────────────────────────────────────

/** YF sometimes returns { raw: number, fmt: string } when formatted=true */
const yfNumber = z.union([
  z.number(),
  z.object({ raw: z.number().optional(), fmt: z.string().optional() }).transform((v) => v.raw ?? null),
  z.null(),
  z.undefined(),
]).transform((v) => (typeof v === 'number' && !Number.isNaN(v) ? v : null))
  .nullable()
  .optional()

const yfString = z.string().nullable().optional()
const yfBool = z.boolean().optional()
const yfStringArray = z.array(z.string()).optional().default([])
const yfNumberArray = z.array(z.number()).optional().default([])

// ── Quote (v7 /finance/quote) ─────────────────────────────────────────────────

const rawQuoteSchema = z.object({
  symbol: z.string(),
  shortName: yfString,
  longName: yfString,
  currency: yfString,
  exchange: yfString,
  quoteType: yfString,
  regularMarketPrice: z.number().optional(),
  regularMarketChange: z.number().optional(),
  regularMarketChangePercent: z.number().optional(),
  regularMarketOpen: z.number().optional(),
  regularMarketDayHigh: z.number().optional(),
  regularMarketDayLow: z.number().optional(),
  regularMarketPreviousClose: z.number().optional(),
  regularMarketVolume: z.number().optional(),
  regularMarketTime: z.number().optional(),
  preMarketPrice: z.number().nullable().optional(),
  preMarketChange: z.number().nullable().optional(),
  preMarketChangePercent: z.number().nullable().optional(),
  postMarketPrice: z.number().nullable().optional(),
  postMarketChange: z.number().nullable().optional(),
  postMarketChangePercent: z.number().nullable().optional(),
  marketCap: z.number().nullable().optional(),
  trailingPE: z.number().nullable().optional(),
  forwardPE: z.number().nullable().optional(),
  priceToBook: z.number().nullable().optional(),
  trailingEps: z.number().nullable().optional(),
  forwardEps: z.number().nullable().optional(),
  fiftyTwoWeekHigh: z.number().optional(),
  fiftyTwoWeekLow: z.number().optional(),
  fiftyTwoWeekChangePercent: z.number().nullable().optional(),
  fiftyDayAverage: z.number().nullable().optional(),
  twoHundredDayAverage: z.number().nullable().optional(),
  averageDailyVolume3Month: z.number().nullable().optional(),
  averageDailyVolume10Day: z.number().nullable().optional(),
  dividendRate: z.number().nullable().optional(),
  dividendYield: z.number().nullable().optional(),
  exDividendDate: z.number().nullable().optional(),
  marketState: z.string().optional(),
}).passthrough()  // allow extra fields YF adds without breaking the parse

export const quoteResponseSchema = z.object({
  quoteResponse: z.object({
    result: z.array(rawQuoteSchema).nullable().default([]),
    error: z.unknown().optional(),
  }),
})

export type RawQuoteResponse = z.infer<typeof quoteResponseSchema>
export type RawQuote = z.infer<typeof rawQuoteSchema>

// ── Chart (v8 /finance/chart) ─────────────────────────────────────────────────

const chartIndicatorSchema = z.object({
  quote: z.array(z.object({
    open: z.array(z.number().nullable()),
    high: z.array(z.number().nullable()),
    low: z.array(z.number().nullable()),
    close: z.array(z.number().nullable()),
    volume: z.array(z.number().nullable()),
  })).optional(),
  adjclose: z.array(z.object({
    adjclose: z.array(z.number().nullable()),
  })).optional(),
})

const chartResultSchema = z.object({
  meta: z.object({
    symbol: z.string(),
    currency: z.string().optional(),
    exchangeName: z.string().optional(),
    regularMarketPrice: z.number().optional(),
    chartPreviousClose: z.number().optional(),
  }),
  timestamp: z.array(z.number()).optional(),
  indicators: chartIndicatorSchema.optional(),
}).passthrough()

export const chartResponseSchema = z.object({
  chart: z.object({
    result: z.array(chartResultSchema).nullable().optional(),
    error: z.object({
      code: z.string(),
      description: z.string(),
    }).nullable().optional(),
  }),
})

export type RawChartResponse = z.infer<typeof chartResponseSchema>

// ── Options (v7 /finance/options) ─────────────────────────────────────────────

const contractSchema = z.object({
  contractSymbol: z.string(),
  strike: z.number(),
  currency: z.string().optional(),
  lastPrice: z.number().optional().default(0),
  change: z.number().optional().default(0),
  percentChange: z.number().optional().default(0),
  volume: z.number().nullable().optional(),
  openInterest: z.number().nullable().optional(),
  bid: z.number().nullable().optional(),
  ask: z.number().nullable().optional(),
  contractSize: z.string().optional().default('REGULAR'),
  expiration: z.number(),
  lastTradeDate: z.number(),
  impliedVolatility: z.number().nullable().optional(),
  inTheMoney: z.boolean().optional().default(false),
}).passthrough()

export const optionsResponseSchema = z.object({
  optionChain: z.object({
    result: z.array(z.object({
      underlyingSymbol: z.string(),
      expirationDates: yfNumberArray,
      strikes: yfNumberArray,
      hasMiniOptions: z.boolean().optional().default(false),
      options: z.array(z.object({
        expirationDate: z.number(),
        hasMiniOptions: z.boolean().optional().default(false),
        calls: z.array(contractSchema).optional().default([]),
        puts: z.array(contractSchema).optional().default([]),
      })).optional().default([]),
    })).nullable().optional(),
    error: z.unknown().optional(),
  }),
})

export type RawOptionsResponse = z.infer<typeof optionsResponseSchema>

// ── Search (v1 /finance/search) ───────────────────────────────────────────────

const searchQuoteSchema = z.object({
  symbol: z.string(),
  shortname: yfString,
  longname: yfString,
  exchDisp: yfString,
  typeDisp: yfString,
  score: z.number().nullable().optional(),
  isYahooFinance: z.boolean().optional(),
}).passthrough()

export const searchResponseSchema = z.object({
  quotes: z.array(searchQuoteSchema).optional().default([]),
  news: z.array(z.unknown()).optional().default([]),
})

export type RawSearchResponse = z.infer<typeof searchResponseSchema>

// ── News ──────────────────────────────────────────────────────────────────────

const newsItemSchema = z.object({
  uuid: z.string(),
  title: z.string().optional().default(''),
  publisher: z.string().optional().default(''),
  link: z.string().optional().default(''),
  providerPublishTime: z.number().optional().default(0),
  type: z.string().optional().default('STORY'),
  thumbnail: z.object({
    resolutions: z.array(z.object({
      url: z.string(),
      width: z.number(),
      height: z.number(),
      tag: z.string(),
    })).optional().default([]),
  }).nullable().optional(),
  relatedTickers: yfStringArray,
}).passthrough()

export const newsResponseSchema = z.object({
  news: z.array(newsItemSchema).optional().default([]),
})

export type RawNewsResponse = z.infer<typeof newsResponseSchema>

// ── quoteSummary (generic wrapper) ────────────────────────────────────────────

export const quoteSummaryResponseSchema = z.object({
  quoteSummary: z.object({
    result: z.array(z.record(z.unknown())).nullable().optional(),
    error: z.object({
      code: z.string(),
      description: z.string(),
    }).nullable().optional(),
  }),
})

export type RawQuoteSummaryResponse = z.infer<typeof quoteSummaryResponseSchema>
