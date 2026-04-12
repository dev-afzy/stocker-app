/**
 * FII/DII flow fetcher.
 *
 * Primary source: NSE /api/fiidiiTradeReact
 * Fallback: returns all-neutral with source 'UNAVAILABLE'
 * NEVER throws.
 */

import { nseGet } from './nseClient.js'
import { nseBreaker } from '../../lib/circuitBreaker.js'

export interface FiiDiiResult {
  fiiNetCr: number
  fiiActivity: 'BUYING' | 'SELLING' | 'NEUTRAL'
  diiNetCr: number
  diiActivity: 'BUYING' | 'SELLING' | 'NEUTRAL'
  source: 'NSE' | 'UNAVAILABLE'
}

const UNAVAILABLE: FiiDiiResult = {
  fiiNetCr: 0,
  fiiActivity: 'NEUTRAL',
  diiNetCr: 0,
  diiActivity: 'NEUTRAL',
  source: 'UNAVAILABLE',
}

function classify(netCr: number): 'BUYING' | 'SELLING' | 'NEUTRAL' {
  if (netCr > 500) return 'BUYING'
  if (netCr < -500) return 'SELLING'
  return 'NEUTRAL'
}

export async function fetchFiiDiiFlow(): Promise<FiiDiiResult> {
  if (!nseBreaker.check()) {
    console.warn('[fiiDii] NSE circuit breaker OPEN — returning UNAVAILABLE')
    return UNAVAILABLE
  }

  try {
    const data = await nseGet('/api/fiidiiTradeReact')

    // NSE returns an array; the most recent entry is at index 0
    const items = data as unknown as Record<string, unknown>[]
    if (!Array.isArray(items) || items.length === 0) {
      console.warn('[fiiDii] Unexpected NSE response shape')
      return UNAVAILABLE
    }

    const entry = items[0] as Record<string, unknown>

    // NSE field names vary; try common variants
    const fiiNet = (
      (entry['fii_net'] as number) ??
      (entry['FII_NET'] as number) ??
      (entry['fiiNet'] as number) ??
      0
    )
    const diiNet = (
      (entry['dii_net'] as number) ??
      (entry['DII_NET'] as number) ??
      (entry['diiNet'] as number) ??
      0
    )

    return {
      fiiNetCr: fiiNet,
      fiiActivity: classify(fiiNet),
      diiNetCr: diiNet,
      diiActivity: classify(diiNet),
      source: 'NSE',
    }
  } catch (err) {
    console.warn('[fiiDii] NSE fetch failed:', (err as Error).message)
    return UNAVAILABLE
  }
}
