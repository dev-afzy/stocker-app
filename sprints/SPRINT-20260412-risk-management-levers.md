---
SPRINT CONTRACT -- Four Risk Management Levers -- 2026-04-12
Status: DRAFT

## What We Are Building

Four risk management levers integrated into the backtest runner and live trading pipeline: (1) earnings calendar blackout that blocks entries near board meetings and force-exits open positions before results, (2) gap-risk position sizing that halves allocations for historically gap-prone symbols and sectors, (3) sector index momentum filter that blocks or reduces entries when a sector's 5-day return is deeply negative, and (4) a pre-market NIFTY circuit breaker that halts all new entries on large gap-down mornings. Levers 1-3 work in both backtest and live; Lever 4 is live-only.

---

## Existing Infrastructure (already built, DO NOT recreate)

The following modules already exist and must be reused, not duplicated:

- `server/models/EarningsCalendar.ts` -- Mongoose model with `{ symbol, todayKey, eventDate, eventType, quarter, source, fetchedAt }`, compound unique index on `{ symbol, todayKey, eventType }`.
- `server/data/nse/nseClient.ts` -- Session-cookie NSE client with `nseGet(path)`. Handles cookie refresh, bot detection.
- `server/data/nse/eventCalendar.ts` -- `refreshEarningsCalendar()` fetches `/api/event-calendar` and upserts into EarningsCalendar. Already handles field name variations.
- `server/data/nse/sectorIndices.ts` -- `fetchSectorPerformance()` with NSE primary + Groww ETF fallback. Returns `SectorEntry[]` with `{ name, price, change1D }`.
- `server/lib/earningsGuard.ts` -- `hasEarningsRisk(symbol, entryDate)` checks EarningsCalendar for events within a 2-day-before / 10-day-after window. Returns `{ hasRisk, detail }`. NEVER throws.
- `server/lib/circuitBreaker.ts` -- Generic circuit breaker pattern.
- `server/scripts/computeGapRisk.ts` -- CLI script that computes gap-down frequency per symbol from BacktestCandle data. Currently only logs output, does not persist to DB.
- `SECTOR_MAP` in `runner.ts` (lines 38-137) -- Maps ~250 symbols to sector strings. Already covers NIFTY100 + MIDCAP150. Sectors include: PVTBANK, PSUBANK, NBFC, PHARMA, REALTY, IT, AUTO, METAL, OILGAS, INFRA, etc.

---

## Acceptance Criteria

### LEVER 1: Earnings Calendar Blackout (Runner Integration)

**Pre-conditions: EarningsCalendar model and refreshEarningsCalendar() already exist. This lever adds runner integration only.**

1. At the start of `runBacktest()`, after loading candles but before the day-by-day loop, the runner queries EarningsCalendar for all events in the backtest date range and builds an in-memory lookup: `Map<string, Date[]>` keyed by symbol, values are sorted event dates. Only `RESULTS` and `BOARD_MEETING` event types are included.

2. In the signal evaluation loop (section 6c of runner.ts), before calling the signal detector for a symbol, the runner checks if the symbol has any earnings event within the next 5 trading days (from the current replay date). If yes, the signal is skipped. Log: `[runner] {dateStr} EARNINGS_SKIP {agentId} {symbol}: {eventType} on {eventDate}`.

3. In the exit evaluation loop (section 6b of runner.ts), for each open position, if the symbol has an earnings event within the next 3 trading days (from the current replay date), the position is closed at today's close price with exit reason `EARNINGS_EXIT`. This check runs after hard stop checks (gap-down, intraday stop) but before all other exit rules.

4. "Trading days" approximation for the blackout window: use calendar days multiplied by 5/7 (round up). Specifically: `hasEarningsInWindow(symbol, currentDate, windowDays)` checks if any event date falls in `[currentDate, currentDate + windowDays * 7/5]` calendar days. This avoids maintaining a trading calendar.

5. The earnings lookup is pre-loaded as a single batch query at backtest start (not per-day DB queries). The query uses `{ eventType: { $in: ['RESULTS', 'BOARD_MEETING'] }, eventDate: { $gte: dateRange.start, $lte: futureBuffer } }` where `futureBuffer = dateRange.end + 10 days` to cover the last-day lookahead window.

6. For live trading (dailyRunner / agentRunner): the existing `earningsGuard.ts` `hasEarningsRisk()` function must be updated to use a 5-day-before window for entry blocking (currently 2 days). The 10-day-after window is unchanged. The `DANGER_WINDOW_BEFORE` constant changes from 2 to 5.

7. A new CLI wrapper script `server/scripts/syncEarningsCalendar.ts` is created. It calls `refreshEarningsCalendar()` from `server/data/nse/eventCalendar.ts`, logs the count, and disconnects. This is a thin wrapper -- the real logic is already in eventCalendar.ts.

### LEVER 2: Gap-Risk Position Sizing

8. New Mongoose model: `server/models/GapRiskScore.ts` with schema:
   ```
   GapRiskScore {
     symbol: String (required, unique index)
     gapFrequency: Number    // fraction, 0-1 (e.g., 0.15 = 15% of days had >3% gaps)
     avgGapMagnitude: Number  // average gap size in percent (e.g., 5.2 = 5.2%)
     score: Number            // 0-100 composite score
     tradingDays: Number      // sample size for auditability
     gapCount: Number         // raw count of gap events
     computedAt: Date
   }
   ```
   Index: `{ symbol: 1 }` unique.
   No TTL index -- scores are refreshed by re-running the script.

9. `server/scripts/computeGapRisk.ts` is modified: after computing stats, it persists results to the `GapRiskScore` collection via `bulkWrite` with upsert on `{ symbol }`. The score formula is: `score = Math.round((gapFrequency_normalized * 60) + (avgGapMagnitude_normalized * 40))` where `gapFrequency_normalized = Math.min(gapFrequency / maxGapFrequency * 100, 100)` and `avgGapMagnitude_normalized = Math.min(avgGapMagnitude / maxAvgGapMagnitude * 100, 100)` -- both normalized against the max value in the current dataset. The existing console logging is preserved.

10. The runner loads gap risk scores at backtest start: `const gapScores = new Map<string, number>()` from `GapRiskScore.find({}).lean()`. If the collection is empty or the query fails, the map is empty (no-op -- gap risk sizing is additive, failure must not block backtests).

11. Define `HIGH_GAP_RISK_SECTORS` as a constant in runner.ts:
    ```
    const HIGH_GAP_RISK_SECTORS = new Set(['PVTBANK', 'PSUBANK', 'NBFC', 'REALTY', 'PHARMA']);
    ```
    Note: uses the sector key strings from the existing `SECTOR_MAP`, not display names.

12. In the position sizing section of the runner (after computing `positionSizeShares` at approximately line 930), apply a gap risk multiplier:
    - Look up `gapScores.get(symbol)` and `SECTOR_MAP[symbol]`.
    - If `score > 50` OR sector is in `HIGH_GAP_RISK_SECTORS`: multiply `positionSizeShares` by 0.5 (round down, skip if result is 0).
    - Log: `[runner] {dateStr} GAP_RISK_SIZE {symbol}: score={score}, sector={sector}, shares {original} -> {reduced}`.

13. `computeGapRisk.ts` must also compute `avgGapMagnitude`: for each symbol, average the absolute gap percentage `|(open - priorClose) / priorClose * 100|` across all gap-down events (where gap > 3%).

### LEVER 3: Sector Index Momentum Filter

14. New Mongoose model: `server/models/SectorIndexCandle.ts` with schema:
    ```
    SectorIndexCandle {
      sectorName: String     // e.g., 'NIFTY BANK', 'NIFTY IT'
      date: Date             // midnight UTC
      close: Number
      change1D: Number       // daily % change (optional, computed from close series)
      source: 'NSE' | 'GROWW'
      fetchedAt: Date
    }
    ```
    Compound unique index: `{ sectorName: 1, date: -1 }` unique.
    Dates must be normalised to midnight UTC before insert (LEARNINGS.md).

15. New script: `server/scripts/syncSectorIndices.ts`. For LIVE data: calls `fetchSectorPerformance()` from `server/data/nse/sectorIndices.ts`, upserts today's close prices into `SectorIndexCandle`. For BACKTEST data: fetches daily candles for sector ETFs (BANKBEES, ITETF, etc. from existing `SECTOR_ETFS` in groww.ts) via Groww historical candle API, and stores them as `SectorIndexCandle` documents with the corresponding sector name. This script accepts a `--backfill` flag for historical data loading.

16. The runner loads sector index candles at backtest start for the date range. For each trading day, it computes the 5-day return for each sector: `return5d = (latestClose - close5daysAgo) / close5daysAgo * 100`. This is computed from the pre-loaded candle array, not from DB queries per day.

17. Sector-to-index mapping (constant in runner.ts or a shared file):
    ```
    SECTOR_TO_INDEX: Record<string, string> = {
      PVTBANK: 'NIFTY BANK', PSUBANK: 'NIFTY BANK',
      IT: 'NIFTY IT', PHARMA: 'NIFTY PHARMA',
      METAL: 'NIFTY METAL', AUTO: 'NIFTY AUTO', AUTOANCIL: 'NIFTY AUTO',
      REALTY: 'NIFTY REALTY', OILGAS: 'NIFTY ENERGY',
      INFRA: 'NIFTY INFRA', POWER: 'NIFTY INFRA',
    }
    ```
    Sectors not in this map are exempt from the sector momentum filter (no index to check against).

18. In the signal evaluation loop, after the earnings blackout check (AC2) and before calling the signal detector: look up the stock's sector from `SECTOR_MAP`, then the sector's index from `SECTOR_TO_INDEX`. If the sector index's 5-day return is below -3%: skip the entry entirely. Log: `[runner] {dateStr} SECTOR_MOMENTUM_SKIP {symbol}: {sectorIndex} 5d return = {return5d}%`.

19. If `SectorIndexCandle` data is unavailable for a sector (no candles in the loaded map), the filter is SKIPPED for that sector -- never block entries due to missing data.

### LEVER 4: Pre-Market NIFTY Circuit Breaker (Live Only)

20. New script: `server/scripts/checkPreMarketGap.ts`. Designed to run at 9:10 AM IST via cron. Steps:
    a. Fetch current NIFTY50 quote via Groww API (`/v1/live-data/quote` with `trading_symbol: 'NIFTY 50'`).
    b. Read previous day's NIFTY close from `DailyRunState` (the `regimeDetected` or a new `niftyPrevClose` field).
    c. Compute gap: `(currentPrice - prevClose) / prevClose * 100`.
    d. If gap < -1.5%: write `{ marketCircuitBreaker: true, circuitBreakerReason: 'NIFTY gap -X.X%' }` to today's DailyRunState document.
    e. If gap >= -1.5%: write `{ marketCircuitBreaker: false }`.

21. The live `dailyRunner.ts` reads `DailyRunState.marketCircuitBreaker` before dispatching agents. If `true`, skip all agent signal generation for the day. Log: `[dailyRunner] CIRCUIT_BREAKER: {reason} -- skipping all agents`.

22. This lever is NOT integrated into the backtest runner. The backtest runner does not check `marketCircuitBreaker`. Rationale: the backtest already has regime-based position size reduction for BEAR/HIGH_VOL regimes, and backtesting a binary on/off circuit breaker adds false precision (we cannot accurately simulate the 9:10 AM pre-market snapshot from daily OHLCV candles).

23. `DailyRunState` schema must be extended with two optional fields:
    ```
    marketCircuitBreaker: { type: Boolean, default: false }
    circuitBreakerReason: { type: String, default: '' }
    niftyPrevClose: { type: Number }
    ```
    These are additive fields -- no migration needed, existing documents get the defaults.

24. The `checkPreMarketGap.ts` script must use `withLock('preMarketCheck', ...)` to prevent overlapping runs. It must write state to DailyRunState -- no global variables.

---

## Technical Approach

### Files to Create

| File | Purpose |
|---|---|
| `server/models/GapRiskScore.ts` | Mongoose model for per-symbol gap risk scores (AC8) |
| `server/models/SectorIndexCandle.ts` | Mongoose model for sector index daily close prices (AC14) |
| `server/scripts/syncEarningsCalendar.ts` | CLI wrapper around existing `refreshEarningsCalendar()` (AC7) |
| `server/scripts/syncSectorIndices.ts` | Fetches + stores sector index candles for live + backfill (AC15) |
| `server/scripts/checkPreMarketGap.ts` | Pre-market NIFTY gap checker, writes to DailyRunState (AC20) |

### Files to Modify

| File | Changes |
|---|---|
| `server/backtest/runner.ts` | Load earnings map, gap scores, sector index candles at start. Add EARNINGS_SKIP, EARNINGS_EXIT, GAP_RISK_SIZE, SECTOR_MOMENTUM_SKIP checks in the day-by-day loop. Add constants HIGH_GAP_RISK_SECTORS, SECTOR_TO_INDEX. |
| `server/scripts/computeGapRisk.ts` | Add avgGapMagnitude calculation. Add bulk upsert to GapRiskScore collection after computation. Import GapRiskScore model. |
| `server/lib/earningsGuard.ts` | Change `DANGER_WINDOW_BEFORE` from 2 to 5 (AC6). |
| `server/models/DailyRunState.ts` | Add `marketCircuitBreaker`, `circuitBreakerReason`, `niftyPrevClose` fields (AC23). |
| `src/cron/dailyRunner.ts` | Read `marketCircuitBreaker` from DailyRunState before agent dispatch. Short-circuit if true (AC21). |

### New Dependencies

None. All data sources (NSE, Groww) already have clients. No new npm packages.

### MongoDB Schema Changes

1. New collection: `gap_risk_scores` (from GapRiskScore model)
2. New collection: `sector_index_candles` (from SectorIndexCandle model)
3. Extended fields on `daily_run_states`: `marketCircuitBreaker`, `circuitBreakerReason`, `niftyPrevClose`
4. No changes to existing collections: `earnings_calendars`, `orders`, `agents`, `backtest_runs`, `backtest_candles`

### New Cron Jobs

| Script | Schedule | Lock Name |
|---|---|---|
| `syncEarningsCalendar.ts` | Daily 06:00 IST (manual or cron) | `syncEarningsCalendar` |
| `syncSectorIndices.ts` | Daily 06:05 IST (manual or cron) | `syncSectorIndices` |
| `checkPreMarketGap.ts` | Daily 09:10 IST | `preMarketCheck` |

All three must use `withLock`. All three must write state to DB, not global variables.

### New API Routes

None in this sprint. All levers are integrated at the runner and cron level.

### Data Flow: Backtest vs Live

| Lever | Backtest | Live |
|---|---|---|
| Earnings Blackout | Pre-loads EarningsCalendar into Map at start, checks per-day in-memory | `earningsGuard.ts` with updated 5-day window, called per-signal |
| Gap-Risk Sizing | Pre-loads GapRiskScore into Map at start | Same -- GapRiskScore loaded once at daily runner start |
| Sector Momentum | Pre-loads SectorIndexCandle for date range, computes 5d return in-memory | `fetchSectorPerformance()` for today's data + last 5 days from SectorIndexCandle |
| Circuit Breaker | NOT used (AC22) | DailyRunState flag checked before agent dispatch |

### Implementation Order (dependency chain)

1. **Lever 1 (Earnings Blackout)** -- no new models needed, EarningsCalendar exists. Only runner integration + earningsGuard constant change + sync wrapper script. Can be tested immediately if EarningsCalendar has data.

2. **Lever 2 (Gap-Risk Sizing)** -- depends on new GapRiskScore model. computeGapRisk.ts must run first to populate scores. Runner integration is independent of Lever 1.

3. **Lever 3 (Sector Momentum)** -- depends on new SectorIndexCandle model AND syncSectorIndices.ts script AND Groww backfill of sector ETF candles. Most complex data dependency. Should be third.

4. **Lever 4 (Circuit Breaker)** -- depends on DailyRunState schema extension. Live-only, so does not need backtest candle data. Independent of Levers 1-3 but lowest priority.

---

## Approval Criteria for QA Gate

### Minimum

All 24 acceptance criteria pass.

### Test Scenarios QA Must Run

**Lever 1: Earnings Blackout**

```bash
# 1. Ensure EarningsCalendar has data
npx tsx server/scripts/syncEarningsCalendar.ts

# 2. Run backtest for agent_01_vcp with a date range that includes known earnings dates
# Verify logs contain EARNINGS_SKIP entries for symbols near earnings
# Verify logs contain EARNINGS_EXIT entries for open positions near earnings
npx tsx server/scripts/runBacktest.ts --agent agent_01_vcp --start 2025-01-01 --end 2025-06-30

# 3. Verify: grep backtest orders for exitReason='EARNINGS_EXIT'
# Should have non-zero count if earnings data overlaps with positions
```

**Lever 2: Gap-Risk Sizing**

```bash
# 1. Run computeGapRisk to populate GapRiskScore collection
npx tsx server/scripts/computeGapRisk.ts --days 730

# 2. Verify GapRiskScore documents exist in MongoDB
# mongosh: db.gap_risk_scores.countDocuments()
# mongosh: db.gap_risk_scores.find({ score: { $gt: 50 } }).limit(5)

# 3. Run backtest and verify GAP_RISK_SIZE log entries appear
npx tsx server/scripts/runBacktest.ts --agent agent_02_breakout --start 2025-01-01 --end 2025-06-30

# 4. Verify: symbols in HIGH_GAP_RISK_SECTORS get reduced sizing even if score <= 50
```

**Lever 3: Sector Momentum**

```bash
# 1. Backfill sector index candles
npx tsx server/scripts/syncSectorIndices.ts --backfill --start 2024-01-01 --end 2026-04-12

# 2. Verify SectorIndexCandle documents exist
# mongosh: db.sector_index_candles.countDocuments()

# 3. Run backtest and verify SECTOR_MOMENTUM_SKIP log entries during sector downturns
npx tsx server/scripts/runBacktest.ts --agent agent_01_vcp --start 2025-01-01 --end 2025-06-30

# 4. Verify: entries are skipped only when sector 5d return < -3%, not otherwise
```

**Lever 4: Circuit Breaker**

```bash
# 1. Manually test checkPreMarketGap with a simulated gap
npx tsx server/scripts/checkPreMarketGap.ts

# 2. Check DailyRunState for marketCircuitBreaker field
# mongosh: db.daily_run_states.findOne({ todayKey: '2026-04-12' })

# 3. Verify dailyRunner skips agents when marketCircuitBreaker=true
# (manual test: set field to true in DB, trigger dailyRunner, check logs)
```

### Edge Cases

- Backtest with zero EarningsCalendar documents: all four levers should degrade gracefully (no-op), backtest completes normally.
- Backtest with zero GapRiskScore documents: gap sizing lever is no-op, all positions get full size.
- Backtest with zero SectorIndexCandle documents: sector momentum filter is skipped for all sectors.
- Symbol not in SECTOR_MAP: exempt from both gap-risk sector check and sector momentum filter.
- computeGapRisk.ts run with --days 30 (very short window): should still compute valid scores, just with smaller sample sizes.

---

## Known Risks From LEARNINGS.md

1. **[2026-04-05] NSE website API requires session cookie and returns HTML when missing** -- Directly relevant to Lever 1 (syncEarningsCalendar) and Lever 3 (syncSectorIndices). Both MUST go through `nseClient.ts` which handles cookie refresh. The `refreshEarningsCalendar()` function already does this. The new `syncSectorIndices.ts` must also use the existing `fetchSectorPerformance()` which already has NSE-primary / Groww-fallback. NEVER call NSE endpoints directly from the new scripts.

2. **[2026-04-04] Compound unique index with Date field does not enforce calendar-day uniqueness** -- Directly relevant to `SectorIndexCandle` model (AC14). Dates must be normalised to midnight UTC (`new Date(dateString + 'T00:00:00Z')`) before insert. The compound unique index on `{ sectorName, date }` will only work if dates are midnight-normalised.

3. **[2026-04-04] Mongoose 8 pre-save hook -- next() is not callable** -- Relevant if any new model uses pre-save hooks. GapRiskScore does not need one (no derived fields). SectorIndexCandle should NOT use a pre-save hook for date normalisation -- normalise in the script before insert instead.

4. **[2026-04-04] In-memory sequential counters reset on server restart** -- Not directly relevant (no new ID generators), but the GapRiskScore collection uses symbol as the unique key (not a sequential counter), which is correct.

---

## Out of Scope

- Dividend/split event handling (only RESULTS and BOARD_MEETING trigger blackout)
- Real-time intraday circuit breaker updates (Lever 4 checks once at 9:10 AM, not continuously)
- Sector rotation agent (agent_10) strategy changes based on sector momentum data
- VIX-based position sizing (separate lever, not in this sprint)
- Dashboard UI for any of these levers (no React changes)
- Cron job registration in the Express app (scripts are run manually or via system cron; Express cron registration is a separate sprint)
- Groww API rate limit handling beyond what already exists in `growwFetch`
- Backfilling EarningsCalendar with historical NSE data (NSE event calendar only returns upcoming events; historical earnings dates would need a separate data source)
- A/B testing of lever parameters (e.g., is 5-day blackout better than 3-day?)

---

## Open Questions

1. **Earnings blackout window for entries: 5 trading days or 5 calendar days?** The spec says 5 trading days, but the runner uses calendar dates. Recommendation: use 7 calendar days (which approximates 5 trading days). Engineering should confirm this mapping in the implementation.

2. **Earnings exit window: should it respect minHoldDays?** If a position is within its minHoldDays window and earnings are approaching, should the EARNINGS_EXIT override the hold gate? Recommendation: YES -- earnings risk is a hard risk, not a trade-management decision. EARNINGS_EXIT should run in the same priority tier as gap-down and intraday stops (before the minHoldDays gate).

3. **Gap-risk score normalisation: relative or absolute?** AC9 normalises against the max value in the current dataset. If a new computeGapRisk run changes the max, all scores shift. Alternative: use absolute thresholds (e.g., gapFrequency > 10% = high risk regardless of peers). Recommendation: use relative normalisation for the initial implementation, revisit if scores are unstable across runs.

4. **Sector momentum filter: skip entry or reduce size?** The spec mentions both options. Recommendation: skip entirely (no entry) when 5d return < -3%. A 50% size reduction adds complexity and still exposes capital to sector headwinds.

5. **Should Lever 4 (circuit breaker) use Groww NIFTY50 index quote or NIFTYBEES ETF quote?** Groww may not support index-level quotes via the same API. If NIFTY50 index quote is unavailable, NIFTYBEES close is a viable proxy. Engineering should test Groww API with `trading_symbol: 'NIFTY 50'` and fall back to NIFTYBEES.

---
