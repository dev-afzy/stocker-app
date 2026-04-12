/**
 * Signal detector registry.
 * Maps agentId → detector function.
 * Used by the backtest runner to look up the correct detector.
 */

import type { Signal, IBacktestCandle } from './types.js';
import { detectSignal as detectVCP } from './agent_01_vcp.js';
import { detectSignal as detectBreakout } from './agent_02_breakout.js';
import { detectSignal as detectTrendRider } from './agent_03_trend_rider.js';
import { detectSignal as detectCash } from './agent_06_cash.js';
import { detectSignal as detectOversold } from './agent_07_oversold.js';
import { detectSignal as detectRange } from './agent_11_range.js';
import { detectSignal as detectGap } from './agent_12_gap.js';

// Standard detector signature (symbolTier is optional — oversold needs it)
export type DetectorFn = (
  candles: IBacktestCandle[],
  params: Record<string, unknown>,
  symbolTier?: 'NIFTY50' | 'NIFTY100' | 'NIFTY500'
) => Signal | null;

export const signalRegistry: Record<string, DetectorFn> = {
  agent_01_vcp: detectVCP,
  agent_02_breakout: detectBreakout,
  agent_03_trend_rider: detectTrendRider,
  agent_06_cash: detectCash,
  agent_07_oversold: detectOversold,
  agent_11_range: detectRange,
  agent_12_gap: detectGap,
};
