---
SPRINT CONTRACT -- Fix agent_07_oversold + agent_11_range Signal Detection -- 2026-04-10
Status: READY

## What We Are Building

Two signal detection fixes for backtest agents that are currently non-functional or deeply unprofitable. Agent_07 catches falling knives because it enters the moment RSI is oversold; the fix adds a mandatory reversal confirmation candle before entry. Agent_11 generates zero trades because its zone detection thresholds are too strict for NSE stocks; the fix loosens thresholds and removes the hard suspension in regimeFilter.ts.

---

## Acceptance Criteria

### Fix 1 -- agent_07_oversold: Reversal Confirmation Candle

1. The signal detector must NOT fire on the day the oversold condition is first met. Instead, it must treat that day as a "setup day" and only fire on the FOLLOWING day if the confirmation criteria (AC2) are satisfied. Implementation approach: the detector examines `candles[candles.length - 1]` (today) as the candidate confirmation candle, and `candles[candles.length - 2]` (yesterday) as the setup day. Yesterday must pass the oversold + volume + support checks. Today must pass the confirmation checks. The signal's `entryPrice` is set from today's close (the runner then executes at the next day's open as usual).

2. The confirmation candle (today) must satisfy ALL three conditions:
   - Today's close > today's open (green candle -- body is positive).
   - Today's close > yesterday's close (price recovering from the setup day).
   - Today's RSI(14) > yesterday's RSI(14) (momentum turning up, not just staying below threshold).

3. The RSI entry threshold for the setup day is tightened from `maxRSI <= 35` to `maxRSI <= 30`. The default value of the `maxRSI` param changes from 35 to 30. The tier adjustment rule (NIFTY100 non-Nifty50 uses `maxRSI - 5`) remains, meaning NIFTY100 threshold becomes 25.

4. The volume spike check, support proximity check, hammer candle check, and higher-lows structure check all apply to the SETUP DAY (yesterday), not the confirmation day. The confirmation day only needs to satisfy the three conditions in AC2.

5. The signal's `setup` string must include "confirmed reversal" and both the setup-day RSI and the confirmation-day RSI values, e.g. `"Oversold bounce (confirmed reversal): setup RSI=28.3, confirm RSI=31.5, volume 2.1x avg, support 1250.00 (2 touches)"`.

6. The minimum candle window requirement increases from 30 to 31 (need one extra day for the setup-day lookback). Update the guard at the top of `detectSignal`.

### Fix 2 -- agent_11_range: Loosen Zone Detection Thresholds

7. The following default param values in `agent_11_range.ts` are updated:
   | Param | Old Default | New Default |
   |---|---|---|
   | minZoneTouches | 4 | 3 |
   | minZoneAgeDays | 7 | 5 |
   | zoneTolerance | 0.015 (1.5%) | 0.020 (2.0%) |
   | minLastTouchGap | 3 | 2 |

8. The "distance from support" check (Step 4, line 110) is loosened from `> 0.015` to `> 0.020` (today's close can be up to 2% above support, not just 1.5%). The lower bound remains at `-0.005`.

9. The minimum candle requirement remains at 61 (no change needed -- 60 lookback candles plus today is sufficient with the new thresholds).

### Fix 3 -- agent_11_range: Remove Hard Suspension in regimeFilter.ts

10. The hard return-false on line 148 of `regimeFilter.ts` (`if (agentId === 'agent_11_range') return false;`) is removed. Agent_11 is re-activated.

11. Agent_11 remains active under `RANGE_BOUND` regime only (matching the existing matrix entry on line 157). It is NOT added to BULL, CORRECTION, BEAR, or HIGH_VOL regimes. Per MASTER.md, agent_11 is in the "Volatile Regime" group (VIX 18-22), and the closest regime state in the 5-state model is RANGE_BOUND (which captures non-trending, non-crash periods). The comment on line 22 (`* agent_11_range SUSPENDED`) is updated to reflect the new status.

12. The position size multiplier for RANGE_BOUND is 0.75 (already set -- no change). This inherently limits agent_11 exposure during range-bound markets.

### Validation

13. After implementation, re-run the backtest for agent_07_oversold over the same date range as the previous run (or 2023-06-01 to 2026-03-31 if no prior run). The new run must produce at least 1 trade. If trades exist, the average loss percentage (`metrics.raw.avgLossPct`) must be smaller in absolute terms than the previous run's value, OR the ratio of avgLossPct to avgWinPct must improve (move closer to 1:1 or better). If agent_07 produces 0 trades, the RSI threshold may need further tuning -- flag as a QA finding, do not fail the sprint.

14. After implementation, re-run the backtest for agent_11_range over 2023-06-01 to 2026-03-31. The new run must produce at least 1 trade (previously: 0 trades in 3 years). This is a hard pass/fail gate.

15. All backtest orders continue to have `isHistorical: true` and `dataSource: 'BACKTEST'`. No change to the isHistorical filter.

16. The survivorship bias caveat (`generateSurvivorshipNote()`) continues to be attached to every BacktestRun. No change.

---

## Technical Approach

### Files to modify

- `server/backtest/signals/agent_07_oversold.ts` -- Restructure `detectSignal` to use two-day pattern: yesterday = setup day (RSI, volume, support, hammer checks), today = confirmation candle (green candle, higher close, RSI turning up). Change `maxRSI` default from 35 to 30. Increase minimum candle guard from 30 to 31. Update setup string.

- `server/backtest/signals/agent_11_range.ts` -- Change four default param values (minZoneTouches: 3, minZoneAgeDays: 5, zoneTolerance: 0.020, minLastTouchGap: 2). Change distance-from-support upper bound from 0.015 to 0.020.

- `server/backtest/regimeFilter.ts` -- Remove the hard `return false` for agent_11_range on line 148. Update the comment block to reflect agent_11 is no longer suspended.

### Files to create: none

### Files NOT modified

- `server/backtest/runner.ts` -- No changes. The runner already executes at next day's open after signal detection. The two-day confirmation pattern is self-contained within the signal detector.
- `server/backtest/signals/types.ts` -- No changes. `computeRSI` already works on arbitrary close arrays; agent_07 will call it twice (for yesterday's and today's RSI).
- `server/backtest/metrics.ts` -- No changes.

### New dependencies: none

### MongoDB schema changes: none

### New cron jobs: none

### New API routes: none

---

## Approval Criteria for QA Gate

**Minimum**: All 16 acceptance criteria pass.

**Test scenarios QA must run:**

1. Build check: `cd /Users/afeesudheenp/Documents/STOCKER/stocker-app && npx tsc --noEmit -p server/tsconfig.json` must pass with no errors in the modified files.

2. Agent_07 backtest:
   ```
   curl -X POST http://localhost:3001/api/backtest-runs \
     -H 'Content-Type: application/json' \
     -d '{"agentId":"agent_07_oversold","dateRange":{"start":"2023-06-01","end":"2026-03-31"}}'
   ```
   Trigger the run. Verify: (a) status reaches COMPLETED, (b) `metrics.raw.totalTrades >= 1`, (c) setup strings contain "confirmed reversal", (d) no order has an entry date on the same day as the oversold setup day.

3. Agent_11 backtest:
   ```
   curl -X POST http://localhost:3001/api/backtest-runs \
     -H 'Content-Type: application/json' \
     -d '{"agentId":"agent_11_range","dateRange":{"start":"2023-06-01","end":"2026-03-31"}}'
   ```
   Trigger the run. Verify: (a) status reaches COMPLETED, (b) `metrics.raw.totalTrades >= 1` (previously 0).

4. Regime filter check: In the backtest log output, verify agent_11_range signals appear during RANGE_BOUND regime days. Verify agent_11 does NOT appear during BULL, CORRECTION, BEAR, or HIGH_VOL days.

5. Verify `isHistorical: true` and `dataSource: 'BACKTEST'` on all new orders from both runs.

6. Verify `survivorshipNote` is present and non-empty on both BacktestRun documents.

**Known edge cases:**

- Agent_07: If the oversold setup day is the last candle in the dataset, there is no confirmation day -- the signal correctly returns null. No crash.
- Agent_07: If RSI returns null for either day (insufficient warm-up), the signal returns null. No crash.
- Agent_11: With zoneTolerance at 2.0%, zones may cluster more aggressively. If this produces zones with artificially high touch counts, the quality filter (zone age + last-touch gap) still applies as a safeguard.
- Agent_11: The sorted-close clustering algorithm recalculates the zone level as the running mean. With wider tolerance, adjacent price clusters may merge into a single wide zone. This is acceptable -- the range-width check (Step 5, rangeSize >= targetProfitPct) ensures the resulting trade has enough profit potential.

---

## Known Risks From LEARNINGS.md

- **[2026-04-04] In-memory sequential counters reset on server restart** -- Not directly applicable (backtest `makeOrderId` is per-run), but confirms the pattern is correct.
- **No other LEARNINGS.md entries apply directly.** Re-read LEARNINGS.md before Engineering starts.

---

## Out of Scope

1. **Exit logic changes for agent_07 or agent_11** -- The ATR trailing stop and minHoldDays gate are being built in the parallel sprint (SPRINT-20260410-exit-improvement.md). This sprint only fixes signal detection (entry logic).

2. **Re-tuning agent_07 stop loss placement** -- The current ATR-based stop logic in the signal detector stays as-is. If the reversal confirmation candle improves avg loss but the stop is still too wide, that is a follow-on investigation.

3. **Adding agent_11 to additional regimes** -- Agent_11 is only active in RANGE_BOUND. Adding it to BULL or other regimes is out of scope.

4. **Adding new params to the Agent DB document** -- The threshold changes are to default values in the signal code. No DB migration or seed script is needed for this sprint.

5. **Dashboard or UI changes** -- No frontend work.

6. **Changes to other agents** -- Only agent_07_oversold and agent_11_range are modified.

---

## Open Questions

None -- all decisions are specified above. Engineering can proceed.

---
