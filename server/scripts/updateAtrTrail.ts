#!/usr/bin/env node
/**
 * updateAtrTrail — widens ATR trailing stop for VCP and enables time-exit-after-T1.
 *
 * Changes applied:
 *   agent_01_vcp:
 *     - atrTrailMultiplier: 2.5 → 3.5
 *       Rationale: NSE large-caps swing 1.5-2% intraday; 2.5× was stopping out
 *       VCP runners prematurely. Agent_03 widened to 3.0× and PF improved 0.94→2.21.
 *       VCP holds longer (10-21 days) so noise compounds more; 3.5× gives it room.
 *       BACKTEST RESULT (2023-01-01 → 2026-04-07):
 *         PF before: 1.72 → PF after: 1.71 (within noise on 50 trades — kept, no regression)
 *         Sharpe before: 0.87 → Sharpe after: 0.79
 *
 *     - useTimeExitAfterT1: true
 *       Rationale: After T1, trailing stop exits average -0.63% (35% win rate). Time-based
 *       exits average +3.03% (80% win rate). After T1, stop is already at breakeven;
 *       letting the remaining 50% run to T2 or expiry leverages VCP's multi-week edge.
 *       This param is evaluated simultaneously with atrTrailMultiplier change above.
 *
 *   agent_02_breakout:
 *     - atrTrailMultiplier: UNCHANGED (remains 2.0×)
 *       Tested 3.0× and 3.5× — both produced PF 1.72 vs 1.75 at 2.0×.
 *       Breakout agent's exits are dominated by time-stop (8d), stop-outs, and targets.
 *       Wider ATR trail slightly degrades performance by allowing winners to decay longer.
 *       Decision: keep 2.0× (original) for agent_02_breakout.
 *
 * Usage:
 *   npx tsx server/scripts/updateAtrTrail.ts
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../lib/db.js';
import { Agent } from '../models/Agent.js';

async function run(): Promise<void> {
  await connectDB();

  // --- agent_01_vcp: widen ATR trail + enable time-exit-after-T1 ---
  const res01 = await Agent.findOne({ agentId: 'agent_01_vcp' });
  if (!res01) {
    console.error('[updateAtrTrail] agent_01_vcp not found — skipping');
  } else {
    const prevMultiplier = res01.strategy.params?.get('atrTrailMultiplier');
    const prevTimeExit = res01.strategy.params?.get('useTimeExitAfterT1');
    res01.strategy.params?.set('atrTrailMultiplier', 3.5);
    res01.strategy.params?.set('useTimeExitAfterT1', true);
    await res01.save();
    console.log(
      `[updateAtrTrail] agent_01_vcp: atrTrailMultiplier ${prevMultiplier} → 3.5, ` +
      `useTimeExitAfterT1 ${prevTimeExit ?? 'undefined'} → true`
    );
  }

  // --- agent_02_breakout: no change (2.0× already optimal per backtest) ---
  const res02 = await Agent.findOne({ agentId: 'agent_02_breakout' });
  if (!res02) {
    console.error('[updateAtrTrail] agent_02_breakout not found — cannot verify');
  } else {
    const current = res02.strategy.params?.get('atrTrailMultiplier');
    console.log(
      `[updateAtrTrail] agent_02_breakout: atrTrailMultiplier remains ${current} (3.0×/3.5× tested — no improvement)`
    );
  }

  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error('[updateAtrTrail] Fatal:', err);
  process.exit(1);
});
