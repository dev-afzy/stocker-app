---
SPRINT CONTRACT -- ATR Trailing Stop + Minimum Hold Gate -- 2026-04-10
Status: READY

## What We Are Building

Replace the EMA(20) trailing stop in the backtest runner with an ATR-based trailing stop that only activates after a per-agent minimum hold period. Agents configured for 2:1-2.5:1 R:R are currently realizing only 0.34:1-1.07:1 because EMA20 cuts winners during normal post-breakout consolidation. This sprint implements two changes: (1) ATR trail replaces EMA20 trail, (2) a time gate prevents the trail from firing during the early hold window. Partial exit / scale-out at 1R is explicitly deferred to a follow-on sprint.

---

## Acceptance Criteria

### ATR-Based Trailing Stop (replaces EMA20)

1. The trailing stop for open positions is computed as `highestHigh_since_entry - N * ATR(14)` where `highestHigh_since_entry` is the highest high of all candles from entry date through the current day (inclusive), and `ATR(14)` is recomputed from the candle window ending at the current day (not the entry-day ATR).

2. The ATR multiplier `N` is an agent-level param `atrTrailMultiplier` read from the agent's strategy params (via `params['atrTrailMultiplier']`). Default values seeded: `agent_01_vcp = 2.5`, `agent_02_breakout = 2.5`, `agent_07_oversold = 2.0`.

3. When the ATR trailing stop is active and `todayClose < atrTrailLevel`, the position is marked for exit. The exit executes at the next day's open (same as current EMA20 trail behavior). The exit reason string is `'ATR_TRAILING_STOP'`.

4. The ATR trail level is floored at the position's hard stop loss (`pos.stopLoss`). Whichever is higher wins: `Math.max(atrTrailLevel, pos.stopLoss)`. This means the ATR trail can only tighten the stop, never widen it below the hard stop.

5. The EMA(20) trailing stop logic (lines ~414-434 of current runner.ts -- the `computeEMA(closes, 20)` block and the `trailingStopTriggered` next-day exit) is fully removed. No EMA computation remains in the exit path.

6. The `computeEMA` import may be removed from runner.ts if no other code in runner.ts uses it. The function itself in `signals/types.ts` must NOT be deleted (other consumers may exist).

7. The `trailingStopTriggered` field on the `OpenPosition` interface is removed. The ATR trail check and exit happen in the same evaluation pass (no two-day delayed trigger).

### Minimum Hold Period Gate

8. Each agent has a `minHoldDays` param read from `params['minHoldDays']`. Default values seeded: `agent_01_vcp = 10`, `agent_02_breakout = 5`, `agent_07_oversold = 3`.

9. During the minimum hold window (holdingDays < minHoldDays), ONLY hard stop exits are permitted: gap-down stop (open <= stopLoss) and intraday stop (low <= stopLoss). All other exit rules are suppressed: ATR trailing stop, target1/target2 hits, time stop, winner protect, regime exit, and max holding period expiry.

10. On day `minHoldDays` (i.e., holdingDays >= minHoldDays), the ATR trailing stop activates along with all other exit rules. The trailing stop does NOT require `TARGET1_HIT` status to activate -- it activates purely based on the time gate.

11. The breakeven-at-1.5R rule (Rule A, lines ~379-387) remains active during the min hold window. Moving the stop to breakeven protects capital without prematurely closing the trade.

12. If `minHoldDays` is not present in params, the default is 0 (no hold gate -- backward compatible for agents without the param).

### Agent Param Seeding

13. The backtest runner reads `atrTrailMultiplier` and `minHoldDays` from the agent's params snapshot on the BacktestRun document. No schema change to the Agent or BacktestRun models is needed -- these are arbitrary keys in the existing Mongoose Map `strategy.params` / `agentParamsSnapshot`.

14. A seed script or manual step sets the following params on the 3 target agents (using Mongoose `.set()` on `strategy.params`):

| Agent | atrTrailMultiplier | minHoldDays |
|---|---|---|
| agent_01_vcp | 2.5 | 10 |
| agent_02_breakout | 2.5 | 5 |
| agent_07_oversold | 2.0 | 3 |

### Validation via Backtest Re-run

15. After implementation, backtests are re-run for agent_01_vcp, agent_02_breakout, and agent_07_oversold over the same date range used in the previous run. The new `avgRR` in `metrics.raw` must be higher than the previous run's `avgRR` for at least 2 of the 3 agents. (If not, the ATR multipliers need tuning before the sprint can close.)

16. The backtest log must show at least one `ATR_TRAILING_STOP` exit for each of the 3 agents, confirming the new trail is active.

17. No position must exit via ATR trail before its `minHoldDays` has elapsed. QA verifies by checking that every order with `exitReason: 'ATR_TRAILING_STOP'` has `holdingDays >= minHoldDays`.

### Structural Integrity

18. All backtest orders continue to have `isHistorical: true` and `dataSource: 'BACKTEST'`. No change to the isHistorical filter.

19. The survivorship bias caveat (`generateSurvivorshipNote()`) continues to be attached to every BacktestRun. No change.

20. The `highestHigh_since_entry` must be tracked on the `OpenPosition` interface as a new field (e.g., `highestHighSinceEntry: number`) initialized to `effectiveEntryPrice` at entry and updated each day.

21. The Order model's `exitReason` field must accept `'ATR_TRAILING_STOP'` as a valid value. If the field is typed as an enum, add it. If it is a free string, no change needed.

---

## Technical Approach

### Files to modify

- `server/backtest/runner.ts` -- core changes:
  - Remove `trailingStopTriggered` from `OpenPosition` interface
  - Add `highestHighSinceEntry` to `OpenPosition` interface
  - Remove EMA20 trailing stop block (Priority c)
  - Add ATR trail computation after the min-hold gate check
  - Wrap non-hard-stop exits in a `holdingDays >= minHoldDays` guard
  - Read `atrTrailMultiplier` and `minHoldDays` from params
  - Update position initialization to set `highestHighSinceEntry`
  - Remove `computeEMA` import if unused elsewhere in this file

- `server/models/Order.ts` -- check if `exitReason` is an enum; if so, add `'ATR_TRAILING_STOP'`

### Files to create

- `server/scripts/seedExitParams.ts` -- one-time script to set `atrTrailMultiplier` and `minHoldDays` on the 3 agents via `strategy.params.set()`

### Files NOT modified

- `server/backtest/signals/agent_01_vcp.ts` -- signal detection unchanged
- `server/backtest/signals/agent_02_breakout.ts` -- signal detection unchanged
- `server/backtest/signals/agent_07_oversold.ts` -- signal detection unchanged
- `server/backtest/signals/types.ts` -- `computeEMA` / `computeEMAArray` kept (may have other consumers)
- `server/backtest/metrics.ts` -- no change

### New dependencies: none

### MongoDB schema changes: none (params are Mongoose Map -- arbitrary keys)

### New cron jobs: none

### New API routes: none

---

## Approval Criteria for QA Gate

**Minimum**: All 21 acceptance criteria pass.

**Test scenarios QA must run:**

1. Seed params: `npx tsx server/scripts/seedExitParams.ts` -- verify via Mongo shell that agent_01_vcp has `strategy.params.atrTrailMultiplier = 2.5` and `strategy.params.minHoldDays = 10`.

2. Run backtest for each agent:
   ```
   curl -X POST http://localhost:3001/api/backtest-runs \
     -H 'Content-Type: application/json' \
     -d '{"agentId":"agent_01_vcp","dateRange":{"start":"2023-06-01","end":"2026-03-31"}}'
   ```
   Then trigger the run and wait for COMPLETED status.

3. Verify ATR trail fires: query orders where `backtestRunId` matches and `exitReason = 'ATR_TRAILING_STOP'` -- count > 0 for each agent.

4. Verify min hold respected: query orders where `exitReason = 'ATR_TRAILING_STOP'` and verify every one has `holdingDays >= minHoldDays` for the respective agent.

5. Verify no EMA trailing stops: query orders where `exitReason = 'TRAILING_STOP'` -- count must be 0 (old reason string should not appear in new runs).

6. Verify hard stops still fire during hold window: find at least one order with `exitReason IN ('GAP_DOWN_STOP', 'STOPPED_OUT')` and `holdingDays < minHoldDays` -- confirms hard stops are not blocked by the time gate.

7. Compare avgRR: pull `metrics.raw.avgRR` from the new run and the previous run for each agent. At least 2 of 3 must improve.

**Known edge cases:**
- ATR(14) returns NaN if fewer than 15 candles since entry. In this case the ATR trail should not activate (treat as if trail level is -Infinity). Confirm no crash.
- A position entered on the last few days of the backtest range may not have enough days to pass minHoldDays. It gets force-closed at end of range as EXPIRED -- this is correct behavior.

---

## Known Risks From LEARNINGS.md

- **[2026-04-04] In-memory sequential counters reset on server restart** -- Not directly applicable (backtest order IDs are scoped to runId), but confirms the pattern of using `makeOrderId` per-run is correct.
- **No other LEARNINGS.md entries apply directly.** Re-read LEARNINGS.md before Engineering starts.

---

## Out of Scope

1. **Partial exit / scale-out at 1R (Approach 2)** -- Deferred to a follow-on sprint. The current target1 partial exit at 50% remains as-is. The 1R-based scale-out with breakeven stop on remainder is a separate body of work requiring changes to the Order model (PartialExit sub-document tracking) and is not mixed into this sprint.

2. **agent_07_oversold signal quality fix** -- agent_07 has a structural problem (avg loss 5.41% vs avg win 1.82%) that the exit improvement alone will not fix. The signal detection logic (entry filters, stop placement) is a separate sprint.

3. **agent_11_range zero-trade issue** -- Separate investigation needed. Not in scope.

4. **Tuning of ATR multiplier values** -- This sprint implements the parameterized ATR trail. If the initial multiplier values (2.5 / 2.5 / 2.0) do not produce improved avgRR, the values should be tuned. However, the tuning iteration is part of QA validation (AC15), not a separate sprint.

5. **Changes to signal detection logic** -- Entry signals, stop loss placement at entry, and target computation in agent signal files are untouched.

6. **Dashboard or UI changes** -- No frontend work.

---

## Open Questions

1. **Should the ATR trail also replace the EMA20 trail for agents beyond the initial 3?** Current plan: only agent_01, agent_02, agent_07 get the new params. Other agents that reach the trailing stop code path will fall through to no trail (since `atrTrailMultiplier` is undefined and the EMA20 code is removed). Engineering must ensure the ATR trail gracefully no-ops when `atrTrailMultiplier` is not set -- either skip the trail entirely or use a sensible default (recommend: skip, so agents without the param behave as "no trailing stop").

2. **Does the time gate suppress Target1/Target2 hits?** AC9 says yes -- during minHoldDays, only hard stops fire. This means a position that gaps through target2 on day 2 will not book the win until after minHoldDays. This is intentional (prevents premature partial exits during breakout continuation), but confirm with product owner that this is desired behavior for agent_07_oversold which has a 3-7 day hold range and minHoldDays=3.

---
