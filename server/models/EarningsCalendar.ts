/**
 * EarningsCalendar — per-event record from NSE event calendar.
 *
 * LEARNINGS.md: Compound unique index on { symbol, todayKey, eventType }
 * NOT { symbol, eventDate, eventType } — raw Date is millisecond-precise
 * and cannot enforce calendar-day uniqueness.
 *
 * todayKey is derived from eventDate in a pre-save hook (YYYY-MM-DD string).
 *
 * LEARNINGS.md: Mongoose 8 pre-save hooks must NOT declare a `next` parameter
 * in synchronous hooks — return void directly.
 */

import mongoose, { Schema, Document } from 'mongoose'
import dayjs from 'dayjs'

export type EventType = 'RESULTS' | 'BOARD_MEETING' | 'DIVIDEND' | 'SPLIT' | 'OTHER'

export interface IEarningsCalendar extends Document {
  symbol: string
  todayKey: string        // YYYY-MM-DD derived from eventDate in pre-save hook
  eventDate: Date
  eventType: EventType
  quarter: string | null
  source: 'NSE' | 'MANUAL'
  fetchedAt: Date
}

const earningsCalendarSchema = new Schema<IEarningsCalendar>({
  symbol: { type: String, required: true },
  todayKey: { type: String, required: true },
  eventDate: { type: Date, required: true },
  eventType: {
    type: String,
    enum: ['RESULTS', 'BOARD_MEETING', 'DIVIDEND', 'SPLIT', 'OTHER'],
    required: true,
  },
  quarter: { type: String, default: null },
  source: { type: String, enum: ['NSE', 'MANUAL'], default: 'NSE' },
  fetchedAt: { type: Date, default: Date.now },
})

// Derive todayKey from eventDate before saving.
// Mongoose 8: synchronous pre-hook — no `next` parameter.
earningsCalendarSchema.pre('save', function () {
  if (this.eventDate) {
    this.todayKey = dayjs(this.eventDate).format('YYYY-MM-DD')
  }
})

// Compound unique index — todayKey string (YYYY-MM-DD), not raw Date
earningsCalendarSchema.index({ symbol: 1, todayKey: 1, eventType: 1 }, { unique: true })

export const EarningsCalendar = mongoose.model<IEarningsCalendar>(
  'EarningsCalendar',
  earningsCalendarSchema
)
