import mongoose, { Schema, Document } from 'mongoose';

// --- Interface ---

export interface IBacktestCandle extends Document {
  symbol: string;
  exchange: string;
  interval: 'DAILY' | 'WEEKLY';
  // Stored as midnight UTC: new Date(dateString + 'T00:00:00Z')
  // LEARNINGS.md: normalise to midnight UTC to ensure the compound unique
  // index enforces calendar-day uniqueness (not millisecond-precision).
  date: Date;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: number;
  fetchedAt?: Date;
}

// --- Schema ---

const backtestCandleSchema = new Schema<IBacktestCandle>({
  symbol: { type: String, required: true },
  exchange: { type: String, default: 'NSE' },
  interval: {
    type: String,
    enum: ['DAILY', 'WEEKLY'],
    required: true,
  },
  // LEARNINGS.md: dates in compound unique indexes must be normalised to midnight UTC.
  // The backtest candle runner must pass new Date(dateString + 'T00:00:00Z') before insert.
  date: { type: Date, required: true },
  open: { type: Number },
  high: { type: Number },
  low: { type: Number },
  close: { type: Number },
  volume: { type: Number },
  fetchedAt: { type: Date },
});

// Compound unique index — prevents duplicate candle storage for the same
// symbol + exchange + interval + calendar day.
// NO TTL index — backtest candles are retained indefinitely (unlike CandleCache).
backtestCandleSchema.index(
  { symbol: 1, exchange: 1, interval: 1, date: -1 },
  { unique: true, name: 'unique_backtest_candle' }
);

export const BacktestCandle = mongoose.model<IBacktestCandle>('BacktestCandle', backtestCandleSchema);
