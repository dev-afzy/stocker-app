/**
 * GapRiskScore — per-symbol composite gap risk score.
 *
 * Populated by server/scripts/computeGapRisk.ts.
 * Unique index on { symbol } — refresh is a full upsert, no TTL.
 *
 * LEARNINGS.md: No pre-save hook on this model — no derived fields.
 */

import mongoose, { Schema, Document } from 'mongoose'

export interface IGapRiskScore extends Document {
  symbol: string
  gapFrequency: number      // fraction 0–1 (e.g. 0.15 = 15% of days had >3% gap)
  avgGapMagnitude: number   // average absolute gap percent on gap-down events (e.g. 5.2)
  score: number             // 0–100 composite
  tradingDays: number       // sample size for auditability
  gapCount: number          // raw count of gap-down events
  computedAt: Date
}

const gapRiskScoreSchema = new Schema<IGapRiskScore>({
  symbol:           { type: String, required: true },
  gapFrequency:     { type: Number, required: true },
  avgGapMagnitude:  { type: Number, required: true },
  score:            { type: Number, required: true },
  tradingDays:      { type: Number, required: true },
  gapCount:         { type: Number, required: true },
  computedAt:       { type: Date,   default: Date.now },
})

// Unique index — script upserts on { symbol }
gapRiskScoreSchema.index({ symbol: 1 }, { unique: true })

export const GapRiskScore = mongoose.model<IGapRiskScore>(
  'GapRiskScore',
  gapRiskScoreSchema
)
