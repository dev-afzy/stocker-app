---
SPRINT CONTRACT -- Agent_01 VCP: Partial Exit at 1R + RS Pre-Filter -- 2026-04-10
Status: READY

## What We Are Building

Two improvements to agent_01_vcp's backtest execution. First, a partial exit at 1R (one risk unit) that closes 50% of the position when unrealised gain equals the initial stop distance, moves the remaining stop to breakeven, and lets the other 50% ride the ATR trailing stop. Second, an RS pre-filter that only allows VCP signals on stocks whose relative strength rank is in the top 30% of the universe for that day. Together these reduce exposure on weak-RS setups and lock in gains earlier on winners.

---

## Acceptance Criteria

### Improvement 1 -- Partial Exit at 1R

1. When an open position's current close reaches 1R in profit (i.e., `todayClose >= pos.effectiveEntryPrice + stopDistance` where `stopDistance = pos.effectiveEntryPrice - pos.originalStopLoss`), the runner closes 50% of the position. This is recorded as a partial exit entry in `pos.partialExits` with `reason: 'PARTIAL_1R'` and `pctOfPosition: 50`.

2. The partial exit at 1R fires ONLY ONCE per position. A new boolean field `partialExitDone` (default `false`) is added to the `OpenPosition` interface. Once the 1R partial fires, it is set to `true` and the check is skipped on all subsequent days.

3. When the 1R partial fires, the position's stop loss is moved to breakeven: `pos.stopLoss = pos.effectiveEntryPrice`. This protects the remaining 50% from turning into a loss.

4. The 1R partial exit check runs BEFORE the existing target1/target2 checks (Priority d/e in current runner.ts). It is placed after the ATR trailing stop check (Priority c) but before target1. This ordering means: hard stops > ATR trail > 1R partial > target1 > target2.

5. The 1R partial exit is subject to the minHoldDays gate. It does NOT fire during the minimum hold window (holdingDays < minHoldDays). Only hard stops fire during the hold window -- this is consistent with AC9 of the exit-improvement sprint.

6. If the 1R partial has already fired (`partialExitDone === true`), the existing target1 partial exit (Priority d) is SKIPPED. A position must not have two 50% partial exits. The remaining 50% rides until target2, ATR trail, time stop, or other exit.

7. If the price gaps through both 1R and target1 on the same candle (high >= target1 AND close >= 1R), the 1R partial takes priority because it is evaluated first. Target1 is checked on subsequent days against the remaining 50%.

8. The P&L computation for closed positions must correctly account for the 1R partial exit. The existing P&L logic (runner.ts lines ~559-567) already handles `TARGET1_HIT` + `partialExits[0].price` -- the same pattern applies. When `partialExitDone === true`, the final exit P&L is: `(partialExits[0].price - effectiveEntryPrice) * shares * 0.5 + (finalExitPrice - effectiveEntryPrice) * shares * 0.5`.

9. The partial exit price for the 1R exit is `pos.effectiveEntryPrice + stopDistance` (the exact 1R level), not the day's close. This is the same convention as the existing target1 exit which uses `pos.target1` as the fill price.

10. When both a 1R partial AND a target1 partial exist on the same position (edge case: 1R fires, then price later hits target1 -- but AC6 prevents this), the P&L must use ONLY the first partial exit. The `partialExitDone` guard in AC6 ensures at most one partial exit per position.

### Improvement 2 -- RS Pre-Filter for Agent_01 VCP

11. The RS pre-filter is applied to `agent_01_vcp` signals. The current code (runner.ts line 633) explicitly EXEMPTS VCP from the RS filter (`RS_FILTER_AGENTS` only contains `agent_12_gap`). This sprint adds `agent_01_vcp` to the RS-filtered set.

12. The `minRSRank` threshold for agent_01_vcp is 70 (top 30% of universe). This is a per-agent override, NOT a change to the global `computeRSRanks(allCandles, regimeNiftyCandles, date, 50)` call. The global call stays at `minRank=50`. The per-agent filtering is done in the signal loop: if `agentId === 'agent_01_vcp'`, check `rsScore.rank >= 70` instead of relying on the global `passSet`.

13. The RS rank for a symbol is looked up from the `scores` Map returned by `computeRSRanks()`. If the symbol is not in the map (RS data unavailable for that day), the trade is SKIPPED (conservative approach -- do not enter when RS is unknown).

14. When a VCP signal is skipped due to RS filter, a log line is emitted: `[runner] {dateStr} RS_SKIP agent_01_vcp {SYMBOL}: rsRank={rank} < 70`. This provides audit trail for QA verification.

15. The RS check happens BEFORE `detector(history, params, tier)` is called -- it is a pre-filter, not a post-filter. This avoids wasting computation on signal detection for stocks that will be rejected anyway.

16. The `minRSRank` value (70) is read from agent params as `params['minRSRank']` with fallback to 70. This makes it tunable without code changes in future sprints.

17. The `trending` flag from `RSScore` is NOT required for agent_01_vcp. VCP patterns form during consolidation phases where RS may be decelerating even though the stock is strong in absolute terms. Only the rank percentile is used.

### Structural Integrity

18. All backtest orders continue to have `isHistorical: true` and `dataSource: 'BACKTEST'`. No change to the isHistorical filter. Live and backtest records must never be mixed in any aggregation.

19. The survivorship bias caveat (`generateSurvivorshipNote()`) continues to be attached to every BacktestRun. No change.

20. The `partialExitDone` field is on the in-memory `OpenPosition` interface only -- it is NOT persisted to MongoDB. No schema change to the Order model is needed. The `partialExits` array on the Order document already captures the audit trail.

### Validation via Backtest Re-run

21. After implementation, a backtest is re-run for agent_01_vcp over the same date range as the previous run (2023-06-01 to 2026-03-31). The new `metrics.raw.profitFactor` must be higher than the previous run's 1.23. If not, the `minRSRank` threshold or ATR multiplier needs tuning before the sprint can close.

22. The backtest log must show at least 3 `PARTIAL_1R` entries in the partial exits, confirming the 1R partial exit is firing.

23. The backtest log must show at least 3 `RS_SKIP agent_01_vcp` log lines, confirming the RS filter is active and rejecting low-RS signals.

24. The total trade count must be LOWER than the previous run's trade count (RS filter reduces entries). The reduction should be between 10% and 60%. If it drops by more than 60%, the RS threshold is too aggressive.

25. No position must have more than one entry in `partialExits` (enforced by `partialExitDone` guard). QA verifies by checking all orders in the run.

---

## Technical Approach

### Files to modify

- `server/backtest/runner.ts` -- core changes:
  - Add `partialExitDone: boolean` to `OpenPosition` interface (default `false` in position initialization at line ~720)
  - Add 1R partial exit check between ATR trail (Priority c) and target1 (Priority d), inside the `holdingDays >= minHoldDays` gate
  - Skip target1 check when `partialExitDone === true` (AC6)
  - Change the RS filter section (lines ~623-634): add `agent_01_vcp` to `RS_FILTER_AGENTS`, OR replace the simple `passSet` check for VCP with a per-agent rank threshold check using the `scores` Map
  - Move the RS check for VCP BEFORE `detector()` call (pre-filter) with a `minRSRank` param lookup
  - P&L computation: the existing partial exit P&L logic (lines ~559-567) already handles this correctly because it checks `pos.partialExits[0].price` -- the 1R partial will populate this identically. Verify the `pos.status` guard: currently the P&L branch triggers on `pos.status === 'TARGET1_HIT'` -- this must be changed to trigger on `pos.partialExits.length > 0` instead, since a 1R partial does NOT set status to `TARGET1_HIT`.

### Critical implementation detail -- P&L guard change

The current P&L code (line 559) checks `pos.status === 'TARGET1_HIT' && pos.partialExits.length > 0`. With the 1R partial, the position status remains `'OPEN'` (not `TARGET1_HIT`) but `partialExits` will have an entry. The guard must be changed to `pos.partialExits.length > 0` (drop the status check). This applies in BOTH places: the main closure loop (line ~559) and the force-close section (line ~781).

### Files to create: none

### Files NOT modified

- `server/backtest/signals/agent_01_vcp.ts` -- signal detection unchanged
- `server/backtest/rsFilter.ts` -- RS computation unchanged (already returns `scores` Map)
- `server/models/Order.ts` -- no schema change (partialExits sub-doc already exists)
- `server/models/BacktestRun.ts` -- no change
- `server/backtest/metrics.ts` -- no change

### New dependencies: none

### MongoDB schema changes: none

### New cron jobs: none

### New API routes: none

---

## Approval Criteria for QA Gate

**Minimum**: All 25 acceptance criteria pass.

**Test scenarios QA must run:**

1. Seed the minRSRank param on agent_01_vcp (if not already present):
   ```
   // In mongo shell or via script
   db.agents.updateOne(
     { agentId: 'agent_01_vcp' },
     { $set: { 'strategy.params.minRSRank': 70 } }
   )
   ```

2. Run backtest:
   ```
   curl -X POST http://localhost:3001/api/backtest-runs \
     -H 'Content-Type: application/json' \
     -d '{"agentId":"agent_01_vcp","dateRange":{"start":"2023-06-01","end":"2026-03-31"}}'
   ```
   Then trigger the run and wait for COMPLETED status.

3. **Verify 1R partial exits fire**: Query orders with `backtestRunId` matching and check `partialExits` array contains entries with `reason: 'PARTIAL_1R'`. Count >= 3.

4. **Verify no double partials**: Query all orders in the run. No order should have `partialExits.length > 1`.

5. **Verify breakeven stop after 1R partial**: In the backtest log, find a `PARTIAL_1R` entry and verify the subsequent exit for that same orderId has `exitPrice >= effectiveEntryPrice` (stop was moved to breakeven, so the remaining half should not be a loss unless gapped down).

6. **Verify RS_SKIP logs**: Search backtest output for `RS_SKIP agent_01_vcp`. Count >= 3.

7. **Verify trade count reduction**: Compare `metrics.raw.totalTrades` with the previous run. New count must be lower.

8. **Verify profit factor improvement**: Compare `metrics.raw.profitFactor` with previous 1.23. Must be higher.

9. **Verify RS-unavailable symbols are skipped**: If any symbol has no RS score on a given date, it must not have an order on that date.

10. **Verify minHoldDays gate**: No `PARTIAL_1R` exit should have `holdingDays < minHoldDays` (currently 10 for agent_01_vcp).

**Known edge cases:**
- A stock gaps up past both 1R and 2R on the same day. The 1R partial should fire (it is first in evaluation order). The remaining 50% continues riding.
- RS rank is exactly 70 -- this PASSES the filter (>= 70, not > 70).
- Position entered on the last few days of the backtest range may never reach 1R before force-close. The force-close P&L must still correctly handle `partialExits.length === 0`.

---

## Known Risks From LEARNINGS.md

- **[2026-04-04] In-memory sequential counters reset on server restart** -- Not directly applicable (backtest is a single run), but the `partialExitDone` being in-memory only is fine because it lives on the `OpenPosition` object which exists only for the duration of the backtest run.
- **No other LEARNINGS.md entries apply directly.** Re-read LEARNINGS.md before Engineering starts.

---

## Out of Scope

1. **Changing the RS filter for other agents** -- Only agent_01_vcp gets the RS filter in this sprint. The global `computeRSRanks` call and other agent exemptions are untouched.

2. **Persisting partialExitDone to MongoDB** -- This is an in-memory runner field only. No Order model change.

3. **Second partial exit at 2R** -- Only one partial exit (at 1R) is implemented. A tiered scale-out (1R, 2R, 3R) is a future sprint.

4. **RS filter trending requirement** -- The `trending` flag from RSScore is not used for VCP. Future sprints may add this.

5. **Dashboard or UI changes** -- No frontend work.

6. **Signal detection changes** -- `agent_01_vcp.ts` signal logic is untouched. The RS filter is applied in the runner loop, not in the signal function.

7. **Tuning the RS threshold** -- If 70 proves too aggressive (trade count drops >60%), the threshold should be lowered to 60. However, the tuning iteration is part of QA validation (AC24), not a separate sprint.

---

## Open Questions

1. **Should the 1R partial exit replace or coexist with the target1 partial?** This contract specifies REPLACE: once the 1R partial fires (`partialExitDone=true`), target1 partial is skipped (AC6). The rationale is that both close 50% and move stop to breakeven -- doing both would attempt to close 100% in partials. Engineering should confirm this is the correct interpretation.

2. **P&L guard on `pos.status === 'TARGET1_HIT'`** -- The existing P&L branch (line 559) only triggers the split P&L calculation when status is TARGET1_HIT. After this sprint, a position can have a partial exit with status still OPEN (1R partial does not change status to TARGET1_HIT). The guard MUST be changed to `pos.partialExits.length > 0`. This is flagged as a critical implementation detail -- missing this will cause incorrect P&L for all 1R-partial trades.

3. **Interaction between Rule A (breakeven at 1.5R) and the 1R partial** -- Rule A moves stop to breakeven at 1.5R. The 1R partial also moves stop to breakeven, but at 1R (earlier). If the 1R partial fires first, Rule A becomes a no-op (stop is already at breakeven). No conflict -- but Engineering should verify Rule A's guard (`pos.stopLoss < pos.effectiveEntryPrice`) prevents double-setting.

---
