import mongoose, { Schema, Document } from 'mongoose';

export interface ICandleCache extends Document {
  symbol: string;
  exchange: string;
  interval: 'DAILY' | 'WEEKLY';
  date: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  fetchedAt: Date;
}

const candleCacheSchema = new Schema<ICandleCache>({
  symbol: { type: String, required: true },
  exchange: { type: String, default: 'NSE' },
  interval: { type: String, enum: ['DAILY', 'WEEKLY'], default: 'DAILY' },
  date: { type: Date, required: true },
  open: { type: Number },
  high: { type: Number },
  low: { type: Number },
  close: { type: Number },
  volume: { type: Number },
  fetchedAt: { type: Date, default: Date.now },
});

// TTL index — documents expire 7 days after fetchedAt (604800 seconds)
// MASTER.md says: DAILY = 7 days, WEEKLY = 35 days.
// Single TTL index applies to all docs. For WEEKLY candles with 35-day TTL,
// a separate mechanism (or TTL per-doc via expireAt) would be needed in Phase 2.
candleCacheSchema.index({ fetchedAt: 1 }, { expireAfterSeconds: 604800 });
candleCacheSchema.index({ symbol: 1, exchange: 1, interval: 1, date: -1 });

export const CandleCache = mongoose.model<ICandleCache>('CandleCache', candleCacheSchema);
