/**
 * earningsGuard — checks for upcoming/recent earnings events for a symbol.
 *
 * Returns { hasRisk: false } on DB errors — NEVER throws.
 */

import dayjs from 'dayjs'
import { EarningsCalendar } from '../models/EarningsCalendar.js'

const DANGER_WINDOW_BEFORE = 5   // calendar days before event (approximates 5 trading days)
const DANGER_WINDOW_AFTER = 10   // calendar days after event

export interface EarningsRiskResult {
  hasRisk: boolean
  detail?: string
}

export async function hasEarningsRisk(
  symbol: string,
  entryDate?: Date
): Promise<EarningsRiskResult> {
  try {
    const base = entryDate ?? new Date()
    const windowStart = dayjs(base).subtract(DANGER_WINDOW_BEFORE, 'day').toDate()
    const windowEnd = dayjs(base).add(DANGER_WINDOW_AFTER, 'day').toDate()

    const events = await EarningsCalendar.find({
      symbol: symbol.toUpperCase(),
      eventDate: { $gte: windowStart, $lte: windowEnd },
      eventType: { $in: ['RESULTS', 'BOARD_MEETING'] },
    }).lean()

    if (events.length === 0) return { hasRisk: false }

    const detail = events
      .map(e => `${e.eventType} on ${dayjs(e.eventDate).format('DD-MMM-YYYY')}`)
      .join(', ')

    return { hasRisk: true, detail }
  } catch (err) {
    console.warn('[earningsGuard] DB query failed for', symbol, '—', (err as Error).message)
    return { hasRisk: false }
  }
}
