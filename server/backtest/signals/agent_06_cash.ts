/**
 * agent_06_cash — Cash Sentinel
 * Always returns null. Never trades. Equity curve is flat at 0%.
 */

import type { Signal, IBacktestCandle } from './types.js';

export function detectSignal(
  _candles: IBacktestCandle[],
  _params: Record<string, unknown>
): Signal | null {
  return null;
}
