/**
 * SectorIndexCandle — daily close price for a sector index.
 *
 * Populated by server/scripts/syncSectorIndices.ts.
 * Compound unique index on { sectorName, date }.
 *
 * LEARNINGS.md: Dates MUST be normalised to midnight UTC before insert.
 * Use new Date(dateStr + 'T00:00:00Z') in the script — NOT a pre-save hook
 * (Mongoose 8 pre-save hook pattern: no `next` param, but we avoid the hook
 * entirely because date normalisation in the script is explicit and auditable).
 *
 * LEARNINGS.md: No pre-save hook — normalise dates in the insert script.
 */

import mongoose, { Schema, Document } from 'mongoose'

export type SectorCandleSource = 'NSE' | 'GROWW'

export interface ISectorIndexCandle extends Document {
  sectorName: string   // e.g. 'NIFTY BANK', 'NIFTY IT'
  date: Date           // midnight UTC
  close: number
  change1D: number     // daily % change (0 if unavailable)
  source: SectorCandleSource
  fetchedAt: Date
}

const sectorIndexCandleSchema = new Schema<ISectorIndexCandle>({
  sectorName: { type: String, required: true },
  date:       { type: Date,   required: true },
  close:      { type: Number, required: true },
  change1D:   { type: Number, default: 0 },
  source:     { type: String, enum: ['NSE', 'GROWW'], required: true },
  fetchedAt:  { type: Date,   default: Date.now },
})

// Compound unique index — only works correctly with midnight-UTC normalised dates.
// date: -1 (descending) matches sprint contract spec and optimises findOne(..., sort:{date:-1}).
sectorIndexCandleSchema.index({ sectorName: 1, date: -1 }, { unique: true })

export const SectorIndexCandle = mongoose.model<ISectorIndexCandle>(
  'SectorIndexCandle',
  sectorIndexCandleSchema
)
