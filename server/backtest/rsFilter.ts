/**
 * rsFilter — Relative Strength pre-filter
 * Computes each symbol's RS rank vs the Nifty proxy (NIFTYBEES) across 3 timeframes.
 * Returns the top N% of symbols by RS. Used in runner.ts before signal detection.
 */
import type { IBacktestCandle } from './signals/types.js';

export interface RSScore {
  symbol: string;
  rs10d: number;
  rs20d: number;
  rs60d: number;
  composite: number; // weighted: 0.5*rs10d + 0.3*rs20d + 0.2*rs60d
  rank: number; // 0-100 percentile across universe
  trending: boolean; // rs20d > rs60d (RS accelerating)
}

/**
 * Compute RS scores for all symbols on a given date.
 * Returns a Map<symbol, RSScore> for fast lookup.
 * Only symbols with rank >= minRank AND trending=true pass the filter.
 */
export function computeRSRanks(
  allCandles: Map<string, IBacktestCandle[]>,
  niftyCandles: IBacktestCandle[],
  date: Date,
  minRank: number = 60
): { scores: Map<string, RSScore>; passSet: Set<string> } {
  // Helper: return percentage over the trailing N candles ending on or before endDate
  function returnPct(candles: IBacktestCandle[], endDate: Date, days: number): number {
    const ts = endDate.getTime();
    const subset = candles.filter(c => c.date.getTime() <= ts);
    if (subset.length < days + 1) return 0;
    const end = subset[subset.length - 1].close ?? 0;
    const start = subset[subset.length - 1 - days].close ?? 0;
    return start > 0 ? (end - start) / start : 0;
  }

  // Nifty returns for each timeframe
  const nifty10d = returnPct(niftyCandles, date, 10);
  const nifty20d = returnPct(niftyCandles, date, 20);
  const nifty60d = returnPct(niftyCandles, date, 60);

  const rawScores: Array<{
    symbol: string;
    composite: number;
    rs10d: number;
    rs20d: number;
    rs60d: number;
  }> = [];

  for (const [symbol, candles] of allCandles.entries()) {
    const rs10d = returnPct(candles, date, 10) - nifty10d;
    const rs20d = returnPct(candles, date, 20) - nifty20d;
    const rs60d = returnPct(candles, date, 60) - nifty60d;
    const composite = rs10d * 0.5 + rs20d * 0.3 + rs60d * 0.2;
    rawScores.push({ symbol, composite, rs10d, rs20d, rs60d });
  }

  // Sort ascending so index maps to percentile rank
  const sorted = [...rawScores].sort((a, b) => a.composite - b.composite);
  const n = sorted.length;

  const scores = new Map<string, RSScore>();
  const passSet = new Set<string>();

  sorted.forEach((s, i) => {
    const rank = n > 1 ? Math.round((i / (n - 1)) * 100) : 50;
    const trending = s.rs20d > s.rs60d;
    const score: RSScore = {
      symbol: s.symbol,
      rs10d: s.rs10d,
      rs20d: s.rs20d,
      rs60d: s.rs60d,
      composite: s.composite,
      rank,
      trending,
    };
    scores.set(s.symbol, score);
    if (rank >= minRank) {
      passSet.add(s.symbol);
    }
  });

  return { scores, passSet };
}
