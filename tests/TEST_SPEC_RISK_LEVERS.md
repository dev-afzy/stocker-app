# Test Case Specification -- Risk Management Levers

**Date:** 2026-04-12
**Scope:** Four risk management levers in the backtest engine and live trading pipeline.
**Status:** DRAFT

---

## Table of Contents

1. [Lever 1: Earnings Calendar Blackout](#lever-1-earnings-calendar-blackout)
2. [Lever 2: Gap-Risk Position Sizing](#lever-2-gap-risk-position-sizing)
3. [Lever 3: Sector Index Momentum Filter](#lever-3-sector-index-momentum-filter)
4. [Lever 4: Pre-Market NIFTY Circuit Breaker](#lever-4-pre-market-nifty-circuit-breaker)
5. [Script Tests: syncEarningsCalendar.ts](#script-tests-syncearningscalendarts)
6. [Script Tests: syncSectorIndices.ts](#script-tests-syncsectorindicests)
7. [Script Tests: computeGapRisk.ts](#script-tests-computegapriskts)
8. [Script Tests: checkPreMarketGap.ts](#script-tests-checkpremarketgapts)
9. [Manual QA Checklist](#manual-qa-checklist)

---

## Lever 1: Earnings Calendar Blackout

### Entry Blocking (EARNINGS_SKIP)

**TC-L1-001: Entry blocked when earnings event falls within 7 calendar days ahead**
- Priority: P1
- Preconditions: EarningsCalendar contains a RESULTS event for INFY on 2025-07-15. BacktestCandle data exists for INFY around that date. Backtest date range covers 2025-07-08 to 2025-07-20.
- Steps:
  1. Run backtest for an agent that generates a BUY signal for INFY.
  2. Observe the signal evaluation on 2025-07-09 (6 calendar days before 2025-07-15).
- Expected result: The signal is skipped. Log line contains `EARNINGS_SKIP agent_XX INFY: event on 2025-07-15`.
- Verification method: Grep backtest stdout for `EARNINGS_SKIP.*INFY`. Confirm no Order document is created for INFY with entryDate 2025-07-09.

**TC-L1-002: Entry allowed when earnings event is exactly 8 calendar days away**
- Priority: P1
- Preconditions: EarningsCalendar contains a RESULTS event for TCS on 2025-07-20. Backtest signal for TCS fires on 2025-07-12 (8 calendar days before).
- Steps:
  1. Run backtest covering 2025-07-12.
  2. Observe signal evaluation for TCS on 2025-07-12.
- Expected result: The EARNINGS_SKIP check does NOT block entry. Signal proceeds to subsequent filters (correlation guard, sector check, etc.).
- Verification method: No `EARNINGS_SKIP.*TCS` log on 2025-07-12. If other filters pass, an Order document is created.

**TC-L1-003: Entry blocked for BOARD_MEETING event type**
- Priority: P2
- Preconditions: EarningsCalendar contains a BOARD_MEETING event for RELIANCE on 2025-08-10. Signal fires on 2025-08-05 (5 calendar days before).
- Steps:
  1. Run backtest covering 2025-08-05.
- Expected result: `EARNINGS_SKIP` blocks entry for RELIANCE.
- Verification method: Grep for `EARNINGS_SKIP.*RELIANCE`.

**TC-L1-004: Entry allowed when only AGM event type exists (not RESULTS or BOARD_MEETING)**
- Priority: P2
- Preconditions: EarningsCalendar contains only an AGM event for WIPRO on 2025-09-01. Signal fires on 2025-08-28.
- Steps:
  1. Run backtest covering 2025-08-28.
- Expected result: EARNINGS_SKIP does NOT fire because the earningsMap only loads RESULTS and BOARD_MEETING event types (line 523-527 of runner.ts).
- Verification method: No `EARNINGS_SKIP.*WIPRO` log. Entry proceeds normally.

### Exit Forcing (EARNINGS_EXIT)

**TC-L1-005: Open position exits when earnings within 5 calendar days (overrides minHoldDays)**
- Priority: P1
- Preconditions: An open position for HDFCBANK entered on 2025-06-01 with minHoldDays=5. EarningsCalendar has RESULTS for HDFCBANK on 2025-06-05. Backtest processes 2025-06-02 (3 calendar days before event, within 5-day window).
- Steps:
  1. Run backtest. Position opens 2025-06-01.
  2. On 2025-06-02 (day 1 of hold, within 5 calendar day window of 2025-06-05 event), observe exit loop.
- Expected result: Position is closed with reason `EARNINGS_EXIT` at the day's close price. This fires BEFORE the minHoldDays gate (the position has been held only 1 day but still exits).
- Verification method: Grep for `EARNINGS_EXIT.*HDFCBANK`. Confirm the Order document has `exitReason: 'EARNINGS_EXIT'` and exitDate is 2025-06-02.

**TC-L1-006: EARNINGS_EXIT fires after hard stop-loss check**
- Priority: P2
- Preconditions: Open position for SBIN. Both stop-loss is hit AND earnings are within 5 calendar days on the same day.
- Steps:
  1. Run backtest where SBIN hits stop-loss and has earnings within 5 calendar days on the same candle.
- Expected result: Position exits with reason `STOPPED_OUT` (not `EARNINGS_EXIT`) because the stop-loss check runs first in priority order (priority b1 before b2).
- Verification method: Order document has `exitReason: 'STOPPED_OUT'`.

**TC-L1-007: EARNINGS_EXIT does not fire when event is exactly 6 calendar days away**
- Priority: P2
- Preconditions: Open position for ICICIBANK. EarningsCalendar has event on 2025-07-20. Current backtest date is 2025-07-14 (6 calendar days before).
- Steps:
  1. Run backtest on 2025-07-14.
- Expected result: EARNINGS_EXIT does NOT fire (window is 5 calendar days, not 6). Position stays open.
- Verification method: No `EARNINGS_EXIT.*ICICIBANK` log on 2025-07-14.

### Edge Cases and Failure Modes

**TC-L1-008: Empty EarningsCalendar collection -- backtest runs without blocking any entries**
- Priority: P1
- Preconditions: EarningsCalendar collection is empty (0 documents).
- Steps:
  1. Run backtest.
- Expected result: earningsMap is empty. Log shows `loaded 0 earnings events for 0 symbols`. No EARNINGS_SKIP or EARNINGS_EXIT events fire. All signals proceed to other filters.
- Verification method: Grep for `loaded 0 earnings events`. No `EARNINGS_SKIP` or `EARNINGS_EXIT` in logs.

**TC-L1-009: EarningsCalendar DB query fails -- backtest continues without earnings filter**
- Priority: P1
- Preconditions: Simulate EarningsCalendar.find() failure (e.g., drop the collection index mid-run, or test with a connection error).
- Steps:
  1. Run backtest with EarningsCalendar query error condition.
- Expected result: Warning logged: `EarningsCalendar load failed (non-fatal):`. earningsMap remains empty. Backtest completes successfully without any EARNINGS_SKIP or EARNINGS_EXIT events.
- Verification method: Grep for `EarningsCalendar load failed`. Backtest run completes with status `COMPLETED`.

**TC-L1-010: Symbol has multiple earnings events in the backtest date range**
- Priority: P2
- Preconditions: EarningsCalendar has RESULTS for INFY on 2025-04-15 AND 2025-07-15. Backtest covers 2025-01-01 to 2025-12-31.
- Steps:
  1. Run backtest.
- Expected result: Both events are loaded into earningsMap for INFY (sorted ascending). Entry is blocked within 7 calendar days of each event independently.
- Verification method: Log shows events loaded. Check that entries are blocked near both dates.

**TC-L1-011: DANGER_WINDOW_BEFORE in earningsGuard.ts is 5 (not the old value of 2)**
- Priority: P1
- Preconditions: None.
- Steps:
  1. Read `server/lib/earningsGuard.ts` line 10.
- Expected result: `const DANGER_WINDOW_BEFORE = 5`.
- Verification method: `grep "DANGER_WINDOW_BEFORE" server/lib/earningsGuard.ts` shows value 5.

---

## Lever 2: Gap-Risk Position Sizing

### Happy Path

**TC-L2-001: Symbol with gap score > 50 gets 0.5x position size**
- Priority: P1
- Preconditions: GapRiskScore collection has `{ symbol: 'BAJFINANCE', score: 72 }`. Signal fires for BAJFINANCE. BAJFINANCE is in sector NBFC.
- Steps:
  1. Run backtest where a BUY signal fires for BAJFINANCE.
- Expected result: Position size is halved. Log contains `GAP_RISK_SIZE BAJFINANCE: score=72, sector=NBFC, shares X -> Y` where Y = floor(X * 0.5).
- Verification method: Grep for `GAP_RISK_SIZE.*BAJFINANCE`. Verify the Order document's position size is half of what it would be without the lever.

**TC-L2-002: Symbol in HIGH_GAP_RISK_SECTORS gets 0.5x even with score < 50**
- Priority: P1
- Preconditions: GapRiskScore has `{ symbol: 'DLF', score: 20 }`. DLF is in REALTY sector (in HIGH_GAP_RISK_SECTORS set).
- Steps:
  1. Run backtest where a BUY signal fires for DLF.
- Expected result: Position size is halved because REALTY is in HIGH_GAP_RISK_SECTORS, even though score=20 < 50.
- Verification method: Grep for `GAP_RISK_SIZE.*DLF: score=20, sector=REALTY`.

**TC-L2-003: Symbol NOT in high-gap sector with score <= 50 gets full position size**
- Priority: P1
- Preconditions: GapRiskScore has `{ symbol: 'TCS', score: 15 }`. TCS is in IT sector (NOT in HIGH_GAP_RISK_SECTORS).
- Steps:
  1. Run backtest where a BUY signal fires for TCS.
- Expected result: No `GAP_RISK_SIZE` log for TCS. Full position sizing applied.
- Verification method: No `GAP_RISK_SIZE.*TCS` in logs.

**TC-L2-004: Symbol with no GapRiskScore entry gets full position size**
- Priority: P1
- Preconditions: GapRiskScore has no document for HINDUNILVR. HINDUNILVR is in FMCG sector (not in HIGH_GAP_RISK_SECTORS).
- Steps:
  1. Run backtest where a signal fires for HINDUNILVR.
- Expected result: `gapScores.get('HINDUNILVR')` returns undefined, defaulting to 0 via `?? 0`. No reduction applied.
- Verification method: No `GAP_RISK_SIZE.*HINDUNILVR` in logs.

### Edge Cases

**TC-L2-005: Symbol with exactly score = 50 does NOT get reduced sizing**
- Priority: P2
- Preconditions: GapRiskScore has `{ symbol: 'TATASTEEL', score: 50 }`. TATASTEEL is in METAL sector (not in HIGH_GAP_RISK_SECTORS).
- Steps:
  1. Run backtest with signal for TATASTEEL.
- Expected result: The condition is `gapScore > 50` (strict greater-than). Score of exactly 50 does not trigger the 0.5x multiplier. Full position sizing.
- Verification method: No `GAP_RISK_SIZE.*TATASTEEL` in logs.

**TC-L2-006: Symbol with exactly score = 51 gets reduced sizing**
- Priority: P2
- Preconditions: GapRiskScore has `{ symbol: 'VEDL', score: 51 }`. VEDL is in METAL sector.
- Steps:
  1. Run backtest with signal for VEDL.
- Expected result: `GAP_RISK_SIZE` fires. Position halved.
- Verification method: Grep for `GAP_RISK_SIZE.*VEDL`.

**TC-L2-007: Halved position rounds down to 0 shares -- signal is skipped entirely**
- Priority: P1
- Preconditions: Position sizing calculation results in 1 share before the gap risk multiplier. GapRiskScore score > 50 for the symbol.
- Steps:
  1. Run backtest with very small capital or high-priced stock where base shares = 1.
- Expected result: `Math.floor(1 * 0.5) = 0`. The `if (positionSizeShares <= 0) continue;` guard skips the entry entirely. No Order created.
- Verification method: Grep for `GAP_RISK_SIZE` showing `shares 1 -> 0`. No Order for that symbol on that date.

### Failure Modes

**TC-L2-008: GapRiskScore collection is empty -- all symbols get full sizing**
- Priority: P1
- Preconditions: GapRiskScore collection has 0 documents.
- Steps:
  1. Run backtest.
- Expected result: gapScores map is empty. Log: `loaded gap risk scores for 0 symbols`. No `GAP_RISK_SIZE` events fire. All entries proceed with full position sizing (sector-based reduction still applies for HIGH_GAP_RISK_SECTORS symbols).
- Verification method: Grep for `loaded gap risk scores for 0 symbols`. Symbols in HIGH_GAP_RISK_SECTORS still get 0.5x via the sector check even without a score.

**TC-L2-009: GapRiskScore DB query fails -- backtest continues with full sizing**
- Priority: P1
- Preconditions: Simulate GapRiskScore.find() failure.
- Steps:
  1. Run backtest with GapRiskScore query error.
- Expected result: Warning logged: `GapRiskScore load failed (non-fatal):`. gapScores map remains empty. Backtest completes. HIGH_GAP_RISK_SECTORS still applies because it is a hardcoded Set, not dependent on DB data.
- Verification method: Grep for `GapRiskScore load failed`. Backtest completes with status `COMPLETED`.

### Integration

**TC-L2-010: HIGH_GAP_RISK_SECTORS list matches expected sectors**
- Priority: P2
- Preconditions: None.
- Steps:
  1. Read runner.ts line 148.
- Expected result: `HIGH_GAP_RISK_SECTORS = Set(['PVTBANK', 'PSUBANK', 'NBFC', 'REALTY', 'PHARMA'])`.
- Verification method: `grep "HIGH_GAP_RISK_SECTORS" server/backtest/runner.ts`.

**TC-L2-011: Gap risk sizing applies AFTER correlation guard and earnings filter**
- Priority: P2
- Preconditions: A signal fires for a symbol that passes earnings filter and correlation guard.
- Steps:
  1. Trace the order of checks in the signal evaluation loop of runner.ts.
- Expected result: EARNINGS_SKIP is checked first (line ~1056), then correlation guard, then gap risk sizing (line ~1150). Gap risk sizing only fires on signals that pass all prior filters.
- Verification method: Code inspection of runner.ts signal evaluation order.

---

## Lever 3: Sector Index Momentum Filter

### Happy Path

**TC-L3-001: Entry blocked when sector 5-day return is below -3%**
- Priority: P1
- Preconditions: SectorIndexCandle has data for 'NIFTY BANK' showing a 5-day return of -4.5% as of 2025-05-10. Signal fires for HDFCBANK (sector PVTBANK, mapped to 'NIFTY BANK' via SECTOR_TO_INDEX).
- Steps:
  1. Run backtest covering 2025-05-10.
- Expected result: Entry blocked. Log: `SECTOR_MOMENTUM_SKIP HDFCBANK: NIFTY BANK 5d return = -4.50%`.
- Verification method: Grep for `SECTOR_MOMENTUM_SKIP.*HDFCBANK`. No Order created for HDFCBANK on 2025-05-10.

**TC-L3-002: Entry allowed when sector 5-day return is exactly -3.0%**
- Priority: P2
- Preconditions: SectorIndexCandle data for 'NIFTY IT' shows exactly -3.0% 5-day return on 2025-06-15. Signal fires for TCS (sector IT, mapped to 'NIFTY IT').
- Steps:
  1. Run backtest covering 2025-06-15.
- Expected result: Entry is NOT blocked. The condition is `return5d < -3` (strict less-than). -3.0 is not less than -3. Signal proceeds.
- Verification method: No `SECTOR_MOMENTUM_SKIP.*TCS` on 2025-06-15.

**TC-L3-003: Entry allowed when sector 5-day return is -2.9%**
- Priority: P2
- Preconditions: SectorIndexCandle data for 'NIFTY PHARMA' shows -2.9% 5-day return. Signal fires for SUNPHARMA.
- Steps:
  1. Run backtest.
- Expected result: Entry proceeds. -2.9 > -3.
- Verification method: No `SECTOR_MOMENTUM_SKIP.*SUNPHARMA`.

**TC-L3-004: Entry blocked when sector 5-day return is -3.01%**
- Priority: P2
- Preconditions: SectorIndexCandle data shows -3.01% 5-day return for 'NIFTY BANK'. Signal fires for SBIN (sector PSUBANK, mapped to 'NIFTY BANK').
- Steps:
  1. Run backtest.
- Expected result: `SECTOR_MOMENTUM_SKIP` fires for SBIN.
- Verification method: Grep for `SECTOR_MOMENTUM_SKIP.*SBIN`.

### Edge Cases

**TC-L3-005: Symbol in a sector NOT in SECTOR_TO_INDEX -- filter skipped entirely**
- Priority: P1
- Preconditions: Signal fires for TITAN (sector CONSUMER). CONSUMER is not a key in SECTOR_TO_INDEX.
- Steps:
  1. Run backtest with signal for TITAN.
- Expected result: `SECTOR_TO_INDEX['CONSUMER']` is undefined. The `if (sectorIndex)` guard is false. Filter is skipped. Entry proceeds to subsequent checks.
- Verification method: No `SECTOR_MOMENTUM_SKIP.*TITAN` in logs.

**TC-L3-006: Sector candles exist but insufficient data for 5-day lookback -- filter skipped (fail-safe)**
- Priority: P1
- Preconditions: SectorIndexCandle has only 1 candle for 'NIFTY BANK' (fewer than 2 needed). Signal fires for HDFCBANK.
- Steps:
  1. Run backtest.
- Expected result: `getSector5dReturn()` returns null (line 349: `if (!candles || candles.length < 2) return null`). When return5d is null, the filter is skipped (AC19). Entry proceeds.
- Verification method: No `SECTOR_MOMENTUM_SKIP.*HDFCBANK`. Order may be created if other filters pass.

**TC-L3-007: getSector5dReturn returns null when no candle within 7 calendar days of current date**
- Priority: P2
- Preconditions: SectorIndexCandle has data for 'NIFTY IT' but the latest candle is 10+ calendar days before the current backtest date. Signal fires for INFY.
- Steps:
  1. Run backtest on a date far after the latest sector candle.
- Expected result: `getSector5dReturn()` either finds no candle within range or the 5d lookback pair is too far apart. Returns null. Filter is skipped. Entry proceeds.
- Verification method: No `SECTOR_MOMENTUM_SKIP.*INFY`.

### Failure Modes

**TC-L3-008: SectorIndexCandle collection is empty -- all sector momentum filters skipped**
- Priority: P1
- Preconditions: SectorIndexCandle collection has 0 documents.
- Steps:
  1. Run backtest.
- Expected result: sectorCandles map is empty. Log: `loaded sector candles for 0 sectors`. No `SECTOR_MOMENTUM_SKIP` events fire. All entries proceed past the sector filter.
- Verification method: Grep for `loaded sector candles for 0 sectors`.

**TC-L3-009: SectorIndexCandle DB query fails -- backtest continues without sector filter**
- Priority: P1
- Preconditions: Simulate SectorIndexCandle.find() failure.
- Steps:
  1. Run backtest with SectorIndexCandle query error.
- Expected result: Warning: `SectorIndexCandle load failed (non-fatal):`. sectorCandles map remains empty. Backtest completes.
- Verification method: Grep for `SectorIndexCandle load failed`. Backtest completes with status `COMPLETED`.

### Integration

**TC-L3-010: SECTOR_TO_INDEX maps PVTBANK, PSUBANK, NBFC all to NIFTY BANK**
- Priority: P2
- Preconditions: None.
- Steps:
  1. Inspect SECTOR_TO_INDEX in runner.ts lines 155-168.
- Expected result: PVTBANK -> 'NIFTY BANK', PSUBANK -> 'NIFTY BANK', NBFC -> 'NIFTY BANK'.
- Verification method: `grep -A15 "SECTOR_TO_INDEX" server/backtest/runner.ts`.

**TC-L3-011: Sector candles loaded with 14-day pre-buffer for 5d lookback**
- Priority: P2
- Preconditions: Backtest date range starts 2025-01-01.
- Steps:
  1. Run backtest. Observe the SectorIndexCandle query.
- Expected result: Query uses `$gte: new Date(dateRange.start.getTime() - 14 * 86_400_000)` (14 days before start), so candles from 2024-12-18 onward are loaded. This ensures the 5d lookback has enough prior data for signals on the first few days of the range.
- Verification method: Log inspection or DB query audit.

---

## Lever 4: Pre-Market NIFTY Circuit Breaker

### Happy Path (checkPreMarketGap.ts)

**TC-L4-001: Circuit breaker activates when NIFTY gap is below -1.5%**
- Priority: P1
- Preconditions: DailyRunState for yesterday has `niftyPrevClose: 22000`. Groww quote API returns `last_price: 21600` for NIFTY 50 (gap = -1.82%).
- Steps:
  1. Run `npx tsx server/scripts/checkPreMarketGap.ts`.
- Expected result: `marketCircuitBreaker: true` and `circuitBreakerReason: 'NIFTY gap -1.82%'` written to today's DailyRunState. `niftyPrevClose: 21600` stored for tomorrow's use. Log: `CIRCUIT BREAKER ACTIVATED`.
- Verification method: `db.dailyrunstates.findOne({ todayKey: 'YYYY-MM-DD' })` shows `marketCircuitBreaker: true`.

**TC-L4-002: Circuit breaker NOT activated when gap is exactly -1.5%**
- Priority: P2
- Preconditions: Yesterday's `niftyPrevClose: 22000`. Current price: 21670 (gap = -1.5% exactly).
- Steps:
  1. Run checkPreMarketGap.ts.
- Expected result: `gapPct = -1.5`. Condition is `gapPct < -1.5` (strict less-than). Circuit breaker is NOT activated. `marketCircuitBreaker: false` written.
- Verification method: DailyRunState shows `marketCircuitBreaker: false`.

**TC-L4-003: Circuit breaker NOT activated when gap is -1.49%**
- Priority: P2
- Preconditions: Yesterday's `niftyPrevClose: 22000`. Current price: 21672.
- Steps:
  1. Run checkPreMarketGap.ts.
- Expected result: `marketCircuitBreaker: false`.
- Verification method: DailyRunState shows `marketCircuitBreaker: false`.

**TC-L4-004: Circuit breaker NOT activated on a normal positive gap**
- Priority: P1
- Preconditions: Yesterday's `niftyPrevClose: 22000`. Current price: 22200 (gap = +0.91%).
- Steps:
  1. Run checkPreMarketGap.ts.
- Expected result: `marketCircuitBreaker: false`. Log: `Circuit breaker clear. Gap: 0.91%`.
- Verification method: DailyRunState shows `marketCircuitBreaker: false`.

### Happy Path (dailyRunner.ts)

**TC-L4-005: Daily runner skips all agents when circuit breaker is true**
- Priority: P1
- Preconditions: DailyRunState for today has `marketCircuitBreaker: true`, `circuitBreakerReason: 'NIFTY gap -2.10%'`.
- Steps:
  1. Call `runDailyRunner()`.
- Expected result: Log: `[dailyRunner] CIRCUIT_BREAKER: NIFTY gap -2.10% -- skipping all agents`. Function returns early without dispatching any agent signals.
- Verification method: Grep for `CIRCUIT_BREAKER` in dailyRunner output. No agent signal generation logs appear.

**TC-L4-006: Daily runner proceeds when circuit breaker is false**
- Priority: P1
- Preconditions: DailyRunState for today has `marketCircuitBreaker: false`.
- Steps:
  1. Call `runDailyRunner()`.
- Expected result: Log: `Circuit breaker clear -- agent dispatch not yet implemented`. Function does not return early at the circuit breaker check.
- Verification method: Grep for `Circuit breaker clear`.

### Fallback Chain (checkPreMarketGap.ts)

**TC-L4-007: Falls back to NIFTYBEES when NIFTY 50 quote fails**
- Priority: P1
- Preconditions: Groww API returns 0/error for 'NIFTY 50'. Groww API returns valid price for 'NIFTYBEES'.
- Steps:
  1. Run checkPreMarketGap.ts.
- Expected result: Log: `NIFTY 50 quote unavailable -- trying NIFTYBEES fallback`. Uses NIFTYBEES price for gap calculation.
- Verification method: Grep for `NIFTYBEES fallback`.

**TC-L4-008: Aborts when both NIFTY 50 and NIFTYBEES quotes fail**
- Priority: P1
- Preconditions: Groww API returns 0/error for both symbols.
- Steps:
  1. Run checkPreMarketGap.ts.
- Expected result: Log: `Both NIFTY 50 and NIFTYBEES quotes unavailable -- aborting`. No circuit breaker flag is written. DailyRunState remains unchanged (defaults to `marketCircuitBreaker: false`).
- Verification method: DailyRunState for today either does not exist or has `marketCircuitBreaker: false` (the schema default).

**TC-L4-009: Previous close falls back to BacktestCandle when DailyRunState has no niftyPrevClose**
- Priority: P1
- Preconditions: No DailyRunState for yesterday (or yesterday's doc has no niftyPrevClose). BacktestCandle has a recent DAILY candle for NIFTYBEES.
- Steps:
  1. Run checkPreMarketGap.ts.
- Expected result: Log: `Prev close from BacktestCandle: XXXX`. Gap is computed using BacktestCandle close.
- Verification method: Grep for `Prev close from BacktestCandle`.

**TC-L4-010: No previous close found anywhere -- circuit breaker NOT set**
- Priority: P1
- Preconditions: No DailyRunState for yesterday. No BacktestCandle for NIFTY/NIFTYBEES in the 3-day lookback window.
- Steps:
  1. Run checkPreMarketGap.ts.
- Expected result: Log: `No previous close found (DailyRunState or BacktestCandle) -- circuit breaker NOT set`. Script exits without writing marketCircuitBreaker.
- Verification method: Grep for `No previous close found`. DailyRunState for today has default `marketCircuitBreaker: false`.

### Edge Cases

**TC-L4-011: DailyRunState read fails in dailyRunner -- agents proceed (non-fatal)**
- Priority: P1
- Preconditions: Simulate DailyRunState.findOne() failure in dailyRunner.ts.
- Steps:
  1. Call `runDailyRunner()` with DB read error.
- Expected result: Warning: `DailyRunState read failed (non-fatal):`. `state` is null. `state?.marketCircuitBreaker === true` evaluates to false. Agents are NOT skipped. This is the safe default -- proceed cautiously rather than block all trading on a DB glitch.
- Verification method: Grep for `DailyRunState read failed`. Agent dispatch (or "not yet implemented" log) proceeds.

**TC-L4-012: checkPreMarketGap.ts stores niftyPrevClose even when circuit breaker is NOT triggered**
- Priority: P2
- Preconditions: Normal market open, gap is +0.5%.
- Steps:
  1. Run checkPreMarketGap.ts.
- Expected result: Today's DailyRunState has `niftyPrevClose` set to the current price. This is stored for tomorrow's reference regardless of circuit breaker outcome (lines 139, 151).
- Verification method: `db.dailyrunstates.findOne({ todayKey: 'YYYY-MM-DD' })` shows `niftyPrevClose` is a positive number.

**TC-L4-013: checkPreMarketGap.ts uses withLock('preMarketCheck')**
- Priority: P2
- Preconditions: None.
- Steps:
  1. Read checkPreMarketGap.ts line 60.
- Expected result: `withLock('preMarketCheck', async () => { ... })`.
- Verification method: `grep "withLock" server/scripts/checkPreMarketGap.ts` shows `preMarketCheck`.

**TC-L4-014: DailyRunState schema has correct field types and defaults**
- Priority: P2
- Preconditions: None.
- Steps:
  1. Read DailyRunState model.
- Expected result: `marketCircuitBreaker: { type: Boolean, default: false }`, `circuitBreakerReason: { type: String, default: '' }`, `niftyPrevClose: { type: Number }`.
- Verification method: Code inspection of server/models/DailyRunState.ts.

---

## Script Tests: syncEarningsCalendar.ts

**TC-SYNC-001: Script acquires lock, calls refreshEarningsCalendar, and logs count**
- Priority: P1
- Preconditions: MongoDB is running. EarningsCalendar collection exists.
- Steps:
  1. Run `npx tsx server/scripts/syncEarningsCalendar.ts`.
- Expected result: Log: `[syncEarningsCalendar] Starting...` followed by `[syncEarningsCalendar] Done -- N events upserted`. Process exits with code 0.
- Verification method: Check process exit code and log output.

**TC-SYNC-002: Script uses withLock('syncEarningsCalendar')**
- Priority: P1
- Preconditions: None.
- Steps:
  1. Read syncEarningsCalendar.ts line 24.
- Expected result: `withLock('syncEarningsCalendar', async () => { ... })`.
- Verification method: `grep "withLock" server/scripts/syncEarningsCalendar.ts` shows `syncEarningsCalendar`.

**TC-SYNC-003: Concurrent runs are blocked by lock**
- Priority: P2
- Preconditions: First instance of the script is still running.
- Steps:
  1. Start `npx tsx server/scripts/syncEarningsCalendar.ts` in terminal A.
  2. Immediately start the same command in terminal B.
- Expected result: Terminal B either waits for the lock to release or fails with a lock-acquired error (depends on withLock implementation). Both runs should NOT corrupt data.
- Verification method: Observe logs from both terminals. Check that EarningsCalendar documents are not duplicated.

**TC-SYNC-004: Script exits with code 1 on fatal error**
- Priority: P2
- Preconditions: No MongoDB connection available (e.g., MONGO_URI is wrong).
- Steps:
  1. Run with invalid MONGO_URI.
- Expected result: Log: `[syncEarningsCalendar] Fatal error:`. Process exits with code 1.
- Verification method: Check process exit code is 1.

---

## Script Tests: syncSectorIndices.ts

**TC-SYNC-010: Backfill mode fetches candles for all 4 ETFs and upserts to SectorIndexCandle**
- Priority: P1
- Preconditions: Groww API key is valid. SectorIndexCandle collection exists (may be empty).
- Steps:
  1. Run `npx tsx server/scripts/syncSectorIndices.ts --backfill --start 2025-01-01 --end 2025-01-31`.
- Expected result: Logs show fetching for BANKBEES, ITETF, PHARMABEES, SETFNIF50. Each logs candle count and upsert count. SectorIndexCandle has documents for 'NIFTY BANK', 'NIFTY IT', 'NIFTY PHARMA', 'NIFTY 50'.
- Verification method: `db.sectorindexcandles.distinct('sectorName')` returns the 4 sector names. `db.sectorindexcandles.countDocuments()` is > 0.

**TC-SYNC-011: Backfill computes change1D from consecutive close prices**
- Priority: P1
- Preconditions: Backfill has run for a date range.
- Steps:
  1. Query SectorIndexCandle for 'NIFTY 50' ordered by date.
  2. Verify that change1D on the second candle = ((close2 - close1) / close1) * 100.
- Expected result: change1D values are correctly computed from consecutive closes. First candle in the range has change1D = 0 (no prior close available within the batch).
- Verification method: DB query and manual calculation comparison.

**TC-SYNC-012: Backfill dates are normalized to midnight UTC**
- Priority: P1
- Preconditions: Backfill has run.
- Steps:
  1. Query `db.sectorindexcandles.findOne()` and inspect the `date` field.
- Expected result: All `date` values end in `T00:00:00.000Z`. No IST offsets stored.
- Verification method: `db.sectorindexcandles.find().limit(5).forEach(d => print(d.date.toISOString()))` -- all end in `T00:00:00.000Z`.

**TC-SYNC-013: Backfill is idempotent -- running twice does not duplicate records**
- Priority: P1
- Preconditions: Backfill already completed for 2025-01-01 to 2025-01-31.
- Steps:
  1. Count documents: `db.sectorindexcandles.countDocuments()` = N.
  2. Run backfill again for the same date range.
  3. Count documents again.
- Expected result: Count is still N. The compound unique index `{ sectorName, date }` ensures upsert behavior.
- Verification method: Document count before and after is identical.

**TC-SYNC-014: Backfill mode requires --start and --end flags**
- Priority: P2
- Preconditions: None.
- Steps:
  1. Run `npx tsx server/scripts/syncSectorIndices.ts --backfill` (without --start/--end).
- Expected result: Log: `--backfill requires --start YYYY-MM-DD --end YYYY-MM-DD`. Process exits with code 1.
- Verification method: Check process exit code and log.

**TC-SYNC-015: Live mode upserts today's sector performance**
- Priority: P1
- Preconditions: Market hours (or NSE/Groww returning data). SectorIndexCandle collection exists.
- Steps:
  1. Run `npx tsx server/scripts/syncSectorIndices.ts` (no flags).
- Expected result: Log: `Live mode: fetching today's sector performance...` followed by sector count and source. SectorIndexCandle has documents for today's date.
- Verification method: `db.sectorindexcandles.find({ date: ISODate('YYYY-MM-DDT00:00:00Z') }).count()` > 0.

**TC-SYNC-016: Live mode handles UNAVAILABLE source gracefully**
- Priority: P2
- Preconditions: fetchSectorPerformance() returns `{ source: 'UNAVAILABLE', all: [] }` (e.g., market closed, weekend).
- Steps:
  1. Run live mode when data is unavailable.
- Expected result: Log: `Sector data unavailable -- nothing to persist`. No documents written. Process exits 0.
- Verification method: No new SectorIndexCandle documents for today.

**TC-SYNC-017: Single ETF failure during backfill does not abort other ETFs**
- Priority: P1
- Preconditions: Groww API returns error for ITETF but succeeds for BANKBEES, PHARMABEES, SETFNIF50.
- Steps:
  1. Run backfill.
- Expected result: Error logged for ITETF: `Failed to fetch ITETF: ...`. Other 3 ETFs are still fetched and upserted. Process exits 0.
- Verification method: SectorIndexCandle has documents for 'NIFTY BANK', 'NIFTY PHARMA', 'NIFTY 50' but possibly not 'NIFTY IT'.

**TC-SYNC-018: Script uses withLock('syncSectorIndices')**
- Priority: P2
- Preconditions: None.
- Steps:
  1. Read syncSectorIndices.ts line 239.
- Expected result: `withLock('syncSectorIndices', async () => { ... })`.
- Verification method: `grep "withLock" server/scripts/syncSectorIndices.ts`.

---

## Script Tests: computeGapRisk.ts

**TC-GAP-001: Computes gap frequency and average magnitude correctly**
- Priority: P1
- Preconditions: BacktestCandle has DAILY NSE candles for at least one symbol with known gap-down events (open < prior_close * 0.97).
- Steps:
  1. Run `npx tsx server/scripts/computeGapRisk.ts`.
- Expected result: Table printed to stdout with columns: Symbol, TotalDays, GapDowns, GapFreq%, AvgGapMag%, Score. Values match manual calculation.
- Verification method: Pick one symbol from the output. Query BacktestCandle for that symbol. Manually count days where `open < prior_close * 0.97`. Compare to GapDowns. Verify `AvgGapMag% = mean(abs(gapPct))` for gap-down events.

**TC-GAP-002: Scores persisted to GapRiskScore collection via bulkWrite upsert**
- Priority: P1
- Preconditions: BacktestCandle has sufficient data.
- Steps:
  1. Run computeGapRisk.ts.
  2. Query `db.gapriskscores.find()`.
- Expected result: One document per symbol that had >= 20 trading days and >= 5 candles. Each document has: symbol, gapFrequency, avgGapMagnitude, score (0-100), tradingDays, gapCount, computedAt.
- Verification method: `db.gapriskscores.countDocuments()` > 0. Spot-check one document's fields.

**TC-GAP-003: Score computation uses 60% frequency + 40% magnitude weighting**
- Priority: P1
- Preconditions: computeGapRisk.ts has run.
- Steps:
  1. Pick the symbol with the highest gap frequency from the output.
  2. Manually compute: `gapFreqNorm = (gapFreq / maxGapFreq) * 100`, `avgMagNorm = (avgMag / maxAvgMag) * 100`, `score = round(gapFreqNorm * 0.6 + avgMagNorm * 0.4)`.
- Expected result: The computed score matches the value in GapRiskScore.
- Verification method: Manual calculation matches DB value.

**TC-GAP-004: Symbols with fewer than 5 candles are skipped**
- Priority: P2
- Preconditions: BacktestCandle has a symbol with exactly 4 DAILY candles.
- Steps:
  1. Run computeGapRisk.ts.
- Expected result: That symbol does not appear in the output table or in GapRiskScore.
- Verification method: `db.gapriskscores.findOne({ symbol: 'THAT_SYMBOL' })` returns null.

**TC-GAP-005: Symbols with fewer than 20 trading days (after excluding invalid candles) are skipped**
- Priority: P2
- Preconditions: BacktestCandle has a symbol with 25 candles but many have `close <= 0` or `open <= 0`, leaving fewer than 20 valid trading days.
- Steps:
  1. Run computeGapRisk.ts.
- Expected result: Symbol is skipped (`if (totalDays < 20) continue`). Not in output or GapRiskScore.
- Verification method: Symbol absent from output table.

**TC-GAP-006: Re-running is idempotent -- scores are upserted, not duplicated**
- Priority: P1
- Preconditions: computeGapRisk.ts has already run once.
- Steps:
  1. Note the count: `db.gapriskscores.countDocuments()`.
  2. Run computeGapRisk.ts again.
  3. Check count again.
- Expected result: Count is the same. `computedAt` timestamps are updated. Unique index on `symbol` ensures no duplicates.
- Verification method: Count before and after is identical.

**TC-GAP-007: Custom --threshold and --days CLI arguments are respected**
- Priority: P2
- Preconditions: None.
- Steps:
  1. Run `npx tsx server/scripts/computeGapRisk.ts --threshold 0.05 --days 180`.
- Expected result: The "Suggested Blacklist" section uses 5% threshold. Only candles from the last 180 days are analyzed.
- Verification method: Output header shows `gap frequency > 5%`. Check that the earliest candle date in the analysis is approximately 180 days ago.

**TC-GAP-008: GapRiskScore persist failure is caught and logged (non-fatal)**
- Priority: P2
- Preconditions: Simulate bulkWrite failure (e.g., corrupt index).
- Steps:
  1. Run computeGapRisk.ts with a DB write error.
- Expected result: Log: `[computeGapRisk] Failed to persist scores:`. Script still prints the full table and blacklist candidates. Exits 0.
- Verification method: Grep for `Failed to persist scores`.

---

## Script Tests: checkPreMarketGap.ts

**TC-CB-001: Creates today's DailyRunState if it does not exist**
- Priority: P1
- Preconditions: No DailyRunState document for today.
- Steps:
  1. Run `npx tsx server/scripts/checkPreMarketGap.ts`.
- Expected result: A DailyRunState document is created for today's todayKey. `niftyPrevClose` is populated.
- Verification method: `db.dailyrunstates.findOne({ todayKey: 'YYYY-MM-DD' })` exists.

**TC-CB-002: Uses existing today's DailyRunState if it already exists**
- Priority: P2
- Preconditions: DailyRunState for today already exists (e.g., created by another cron job).
- Steps:
  1. Run checkPreMarketGap.ts.
- Expected result: Does not create a duplicate. Updates the existing document with circuit breaker fields.
- Verification method: `db.dailyrunstates.countDocuments({ todayKey: 'YYYY-MM-DD' })` = 1.

**TC-CB-003: Previous close lookback uses 3-day buffer for weekends/holidays**
- Priority: P2
- Preconditions: Today is Monday. No DailyRunState for yesterday (Sunday). BacktestCandle for NIFTYBEES exists for Friday (2 days ago).
- Steps:
  1. Run checkPreMarketGap.ts on Monday.
- Expected result: BacktestCandle query uses `$gte: twoDaysAgo` where twoDaysAgo is 3 days before today (line 99: `dayjs().subtract(3, 'day')`). Finds Friday's candle.
- Verification method: Log shows `Prev close from BacktestCandle: XXXX`.

**TC-CB-004: Script acquires withLock('preMarketCheck')**
- Priority: P1
- Preconditions: None.
- Steps:
  1. Inspect checkPreMarketGap.ts line 60.
- Expected result: `withLock('preMarketCheck', async () => { ... })`.
- Verification method: `grep "withLock" server/scripts/checkPreMarketGap.ts`.

**TC-CB-005: Script exits with code 0 on success**
- Priority: P2
- Preconditions: Valid Groww API key and MongoDB connection.
- Steps:
  1. Run checkPreMarketGap.ts.
- Expected result: Process exits with code 0.
- Verification method: `echo $?` after script completes shows 0.

**TC-CB-006: Script exits with code 1 on fatal error**
- Priority: P2
- Preconditions: No MongoDB connection.
- Steps:
  1. Run with invalid MONGO_URI.
- Expected result: Log: `[checkPreMarketGap] Fatal error:`. Process exits with code 1.
- Verification method: `echo $?` shows 1.

---

## Manual QA Checklist

Run these commands from the `stocker-app/` directory. Assumes MongoDB is running locally and `.env` is configured.

### Prerequisites

```bash
# Verify MongoDB is running
mongosh --eval "db.adminCommand('ping')"

# Verify Groww API key is set
grep GROWW_API_KEY .env
```

### Lever 1: Earnings Calendar

- [ ] **Sync earnings data:**
  ```bash
  npx tsx server/scripts/syncEarningsCalendar.ts
  ```
  Expect: `Done -- N events upserted` with N > 0.

- [ ] **Verify earnings documents exist:**
  ```bash
  mongosh --eval "db.earningscalendars.countDocuments({ eventType: { \$in: ['RESULTS', 'BOARD_MEETING'] } })"
  ```
  Expect: count > 0.

- [ ] **Verify DANGER_WINDOW_BEFORE is 5:**
  ```bash
  grep "DANGER_WINDOW_BEFORE" server/lib/earningsGuard.ts
  ```
  Expect: `const DANGER_WINDOW_BEFORE = 5`.

- [ ] **Run a backtest and check for EARNINGS_SKIP/EARNINGS_EXIT logs:**
  ```bash
  # Trigger a backtest via the API or CLI for an agent with a broad date range
  # Then grep for earnings-related log lines:
  # Look for: EARNINGS_SKIP, EARNINGS_EXIT, "loaded N earnings events"
  ```

### Lever 2: Gap Risk Scores

- [ ] **Compute gap risk scores:**
  ```bash
  npx tsx server/scripts/computeGapRisk.ts
  ```
  Expect: Table output with Symbol, TotalDays, GapDowns, GapFreq%, AvgGapMag%, Score. Scores persisted log.

- [ ] **Verify GapRiskScore documents exist:**
  ```bash
  mongosh --eval "db.gapriskscores.countDocuments()"
  ```
  Expect: count > 0.

- [ ] **Verify score range is 0-100:**
  ```bash
  mongosh --eval "db.gapriskscores.find({ \$or: [{ score: { \$lt: 0 } }, { score: { \$gt: 100 } }] }).count()"
  ```
  Expect: 0.

- [ ] **Verify unique index on symbol:**
  ```bash
  mongosh --eval "db.gapriskscores.getIndexes()"
  ```
  Expect: index on `{ symbol: 1 }` with `unique: true`.

- [ ] **Run a backtest and check for GAP_RISK_SIZE logs:**
  ```bash
  # Look for: GAP_RISK_SIZE, "loaded gap risk scores for N symbols"
  ```

### Lever 3: Sector Index Momentum

- [ ] **Backfill sector candles:**
  ```bash
  npx tsx server/scripts/syncSectorIndices.ts --backfill --start 2024-01-01 --end 2026-04-12
  ```
  Expect: Candle counts for BANKBEES, ITETF, PHARMABEES, SETFNIF50.

- [ ] **Verify SectorIndexCandle documents exist:**
  ```bash
  mongosh --eval "db.sectorindexcandles.distinct('sectorName')"
  ```
  Expect: `['NIFTY 50', 'NIFTY BANK', 'NIFTY IT', 'NIFTY PHARMA']`.

- [ ] **Verify dates are midnight UTC:**
  ```bash
  mongosh --eval "db.sectorindexcandles.findOne().date.toISOString()"
  ```
  Expect: ends in `T00:00:00.000Z`.

- [ ] **Verify compound unique index:**
  ```bash
  mongosh --eval "db.sectorindexcandles.getIndexes()"
  ```
  Expect: index on `{ sectorName: 1, date: 1 }` with `unique: true`.

- [ ] **Run live mode:**
  ```bash
  npx tsx server/scripts/syncSectorIndices.ts
  ```
  Expect: `Live run complete` or `Sector data unavailable` (if market closed).

- [ ] **Run a backtest and check for SECTOR_MOMENTUM_SKIP logs:**
  ```bash
  # Look for: SECTOR_MOMENTUM_SKIP, "loaded sector candles for N sectors"
  ```

### Lever 4: Pre-Market Circuit Breaker

- [ ] **Run pre-market gap check:**
  ```bash
  npx tsx server/scripts/checkPreMarketGap.ts
  ```
  Expect: Current price logged. Gap percentage logged. Circuit breaker state written.

- [ ] **Verify DailyRunState has circuit breaker fields:**
  ```bash
  mongosh --eval "db.dailyrunstates.findOne({ todayKey: '$(date +%Y-%m-%d)' }, { marketCircuitBreaker: 1, circuitBreakerReason: 1, niftyPrevClose: 1 })"
  ```
  Expect: `marketCircuitBreaker` is boolean, `niftyPrevClose` is a positive number.

- [ ] **Verify withLock is used in all scripts:**
  ```bash
  grep -n "withLock" server/scripts/syncEarningsCalendar.ts server/scripts/syncSectorIndices.ts server/scripts/checkPreMarketGap.ts
  ```
  Expect: Each script has a withLock call.

### Cross-Lever Integration

- [ ] **Run a full backtest with all levers active (earnings data, gap scores, and sector candles populated):**
  ```bash
  # Trigger a backtest for agent_03_trend_rider covering 2024-06-01 to 2025-12-31
  # Inspect logs for all lever interactions:
  grep -E "EARNINGS_SKIP|EARNINGS_EXIT|GAP_RISK_SIZE|SECTOR_MOMENTUM_SKIP" <backtest_log>
  ```
  Expect: At least some of each lever type appearing in logs (depends on data).

- [ ] **Verify backtest completes successfully even with empty lever data:**
  ```bash
  # Drop all lever collections:
  mongosh --eval "db.earningscalendars.drop(); db.gapriskscores.drop(); db.sectorindexcandles.drop()"
  # Run backtest -- should complete without errors
  # Re-populate collections after test
  ```

---

**End of Test Specification**
