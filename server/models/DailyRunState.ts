import mongoose, { Schema, Document } from 'mongoose';
import type { Types } from 'mongoose';

/**
 * Singleton document per day. Keyed by todayKey (YYYY-MM-DD).
 * Shared state between cron jobs — never use global._ for inter-job state.
 * Minimal placeholder for Phase 1. Full fields added in Phase 2.
 */

export interface IDailyRunState extends Document {
  todayKey: string; // YYYY-MM-DD — unique key
  regimeDetected?: string;
  activeAgents: string[];
  signalsCollected: number;
  ordersCreated: number;
  eodCheckDone: boolean;
  postMortemsDone: boolean;
  approvalCriteria?: string;
  marketContextDone?: boolean;
  marketContextId?: Types.ObjectId;
  earningsGuardDone?: boolean;
  earningsRefreshedCount?: number;
  // Lever 4 — pre-market NIFTY circuit breaker
  marketCircuitBreaker?: boolean;
  circuitBreakerReason?: string;
  niftyPrevClose?: number;
  // Live candle fetch pipeline (Item 3)
  liveCandleFetchDone?: boolean;
  liveCandleFetchSummary?: { total: number; fetched: number; failed: number };
  dataQuality?: 'OK' | 'DEGRADED';
  createdAt: Date;
  updatedAt: Date;
}

const dailyRunStateSchema = new Schema<IDailyRunState>({
  todayKey: { type: String, required: true, unique: true },
  regimeDetected: { type: String },
  activeAgents: { type: [String], default: [] },
  signalsCollected: { type: Number, default: 0 },
  ordersCreated: { type: Number, default: 0 },
  eodCheckDone: { type: Boolean, default: false },
  postMortemsDone: { type: Boolean, default: false },
  approvalCriteria: { type: String },
  marketContextDone: { type: Boolean },
  marketContextId: { type: Schema.Types.ObjectId },
  earningsGuardDone: { type: Boolean },
  earningsRefreshedCount: { type: Number },
  // Lever 4 — pre-market NIFTY circuit breaker (AC23)
  marketCircuitBreaker: { type: Boolean, default: false },
  circuitBreakerReason: { type: String, default: '' },
  niftyPrevClose: { type: Number },
  // Live candle fetch pipeline (Item 3)
  liveCandleFetchDone: { type: Boolean, default: false },
  liveCandleFetchSummary: {
    total: { type: Number },
    fetched: { type: Number },
    failed: { type: Number },
    _id: false,
  },
  dataQuality: { type: String, enum: ['OK', 'DEGRADED'], default: 'OK' },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

dailyRunStateSchema.pre('save', function () {
  this.updatedAt = new Date();
});

export const DailyRunState = mongoose.model<IDailyRunState>(
  'DailyRunState',
  dailyRunStateSchema
);
