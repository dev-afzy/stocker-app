/**
 * MarketContextHistory — daily market snapshot.
 *
 * One document per trading day, keyed by todayKey (YYYY-MM-DD).
 * The `sources` field tracks which sub-fetches succeeded vs. fell back vs. failed.
 */

import mongoose, { Schema, Document } from 'mongoose'

interface SectorDataEntry {
  name: string
  price: number
  change1D: number
  source: 'NSE' | 'GROWW' | 'UNAVAILABLE'
}

interface MarketSources {
  nifty: 'NSE' | 'GROWW' | 'UNAVAILABLE'
  vix: 'NSE' | 'UNAVAILABLE'
  fiiDii: 'NSE' | 'UNAVAILABLE'
  sectors: 'NSE' | 'GROWW' | 'UNAVAILABLE'
  news: 'RSS' | 'UNAVAILABLE'
}

export interface IMarketContextHistory extends Document {
  todayKey: string
  niftyPrice: number | null
  niftyChange1D: number | null
  niftyYearHigh: number | null
  niftyYearLow: number | null
  vix: number | null
  fiiNetCr: number
  fiiActivity: 'BUYING' | 'SELLING' | 'NEUTRAL'
  diiNetCr: number
  diiActivity: 'BUYING' | 'SELLING' | 'NEUTRAL'
  leadingSector: string | null
  laggingSector: string | null
  sectorData: SectorDataEntry[]
  newsSnapshot: Record<string, Array<{
    title: string
    source: string
    link: string
    pubDate: string
  }>>
  sources: MarketSources
  createdAt: Date
}

const marketContextHistorySchema = new Schema<IMarketContextHistory>({
  todayKey: { type: String, required: true, unique: true },
  niftyPrice: { type: Number, default: null },
  niftyChange1D: { type: Number, default: null },
  niftyYearHigh: { type: Number, default: null },
  niftyYearLow: { type: Number, default: null },
  vix: { type: Number, default: null },
  fiiNetCr: { type: Number, default: 0 },
  fiiActivity: { type: String, enum: ['BUYING', 'SELLING', 'NEUTRAL'], default: 'NEUTRAL' },
  diiNetCr: { type: Number, default: 0 },
  diiActivity: { type: String, enum: ['BUYING', 'SELLING', 'NEUTRAL'], default: 'NEUTRAL' },
  leadingSector: { type: String, default: null },
  laggingSector: { type: String, default: null },
  sectorData: { type: Schema.Types.Mixed, default: [] },
  newsSnapshot: { type: Schema.Types.Mixed, default: {} },
  sources: {
    type: new Schema({
      nifty: { type: String, enum: ['NSE', 'GROWW', 'UNAVAILABLE'], default: 'UNAVAILABLE' },
      vix: { type: String, enum: ['NSE', 'UNAVAILABLE'], default: 'UNAVAILABLE' },
      fiiDii: { type: String, enum: ['NSE', 'UNAVAILABLE'], default: 'UNAVAILABLE' },
      sectors: { type: String, enum: ['NSE', 'GROWW', 'UNAVAILABLE'], default: 'UNAVAILABLE' },
      news: { type: String, enum: ['RSS', 'UNAVAILABLE'], default: 'UNAVAILABLE' },
    }, { _id: false }),
    default: () => ({
      nifty: 'UNAVAILABLE',
      vix: 'UNAVAILABLE',
      fiiDii: 'UNAVAILABLE',
      sectors: 'UNAVAILABLE',
      news: 'UNAVAILABLE',
    }),
  },
  createdAt: { type: Date, default: Date.now },
})

marketContextHistorySchema.index({ todayKey: 1 }, { unique: true })

export const MarketContextHistory = mongoose.model<IMarketContextHistory>(
  'MarketContextHistory',
  marketContextHistorySchema
)
