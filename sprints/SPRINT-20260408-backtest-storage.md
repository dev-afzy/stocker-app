---
SPRINT CONTRACT -- Backtest Run Storage -- 2026-04-08
Status: DRAFT

## What We Are Building

A `BacktestRun` collection and supporting schema changes that allow storing, grouping, and querying historical backtest simulation results per agent. Each run captures the agent's parameter snapshot at run time, the date range tested, per-trade orders (as existing Order documents), and pre-computed aggregate metrics with mandatory survivorship bias disclosure and 40% haircut adjustment. A `BacktestCandle` collection provides long-lived historical candle storage separate from the TTL-managed live cache.

This sprint builds the **storage layer only**. The backtest runner (the engine that actually replays candles through an agent's strategy) is out of scope.

## Acceptance Criteria

1. A new Mongoose model `BacktestRun` exists at `src/models/BacktestRun.ts` with the schema defined in the Technical Approach section below. The model compiles without TypeScript errors.

2. The `BacktestRun` schema enforces that `survivorshipNote` is a required field with `minlength: 10`. A document saved with an empty string or missing `survivorshipNote` must throw a Mongoose validation error.

3. The `BacktestRun` schema stores both raw metrics (`metrics.raw.*`) and haircut-adjusted metrics (`metrics.adjusted.*`). The `haircutPct` field defaults to `40` (representing the 40% mandatory haircut from MASTER.md).

4. The `Order` model gains a new optional field `backtestRunId: string` (indexed). When `isHistorical` is `true` and `dataSource` is `'BACKTEST'`, this field links the order to its parent `BacktestRun`. The field is optional (not required) so existing orders are unaffected.

5. The `Order` model's `dataSource` enum is extended from `'LIVE' | 'BACKTEST'` to `'LIVE' | 'BACKTEST' | 'VARIANT'` to future-proof for Phase 6 A/B variant testing. No other code changes for VARIANT in this sprint.

6. The `Agent` model gains a new optional field `latestBacktestRunId: string`. This is a lightweight pointer -- no embedded arrays of backtest history.

7. A new Mongoose model `BacktestCandle` exists at `src/models/BacktestCandle.ts`. Schema mirrors `CandleCache` fields (`symbol`, `exchange`, `interval`, `date`, `open`, `high`, `low`, `close`, `volume`) but has NO TTL index. Has a compound unique index on `{ symbol, exchange, interval, date }` to prevent duplicate candle storage.

8. A new API route `GET /api/backtest-runs` returns all backtest runs, sorted by `completedAt` descending. Supports query params: `agentId` (filter by agent), `status` (filter by RUNNING/COMPLETED/FAILED). Response includes haircut-adjusted metrics as primary and raw metrics as secondary.

9. A new API route `GET /api/backtest-runs/:runId` returns a single backtest run with its full metrics. Does NOT embed all orders -- the client fetches orders separately.

10. A new API route `GET /api/backtest-runs/:runId/orders` returns all Order documents where `backtestRunId` matches, sorted by `entryDate`. Each response includes the `survivorshipNote` from the parent BacktestRun in a top-level field.

11. A new API route `POST /api/backtest-runs` creates a new BacktestRun document in RUNNING status. Accepts: `agentId`, `dateRange.start`, `dateRange.end`, `description`. Auto-populates `agentVersion`, `agentParamsSnapshot` from the current Agent document. Returns the created document with `runId`.

12. A new API route `PATCH /api/backtest-runs/:runId/complete` transitions a run from RUNNING to COMPLETED. Accepts the full metrics payload (raw metrics). The endpoint computes and stores the adjusted metrics by applying the haircut. Returns the updated document.

13. Every API response that includes backtest metrics attaches `survivorshipNote` and displays adjusted metrics as the primary numbers. Raw metrics are present but clearly labeled as `raw`.

14. Live and backtest records are never mixed in any aggregation. All new queries include `isHistorical` filter. The `GET /api/backtest-runs/:runId/orders` endpoint hardcodes `isHistorical: true, dataSource: 'BACKTEST'` in its query.

15. `MASTER.md` is updated to include the `backtest_runs` and `backtest_candles` collections in the MongoDB Collections section.

## Technical Approach

### Files to create:
- `src/models/BacktestRun.ts`
- `src/models/BacktestCandle.ts`
- `src/routes/backtestRuns.ts`

### Files to modify:
- `src/models/Order.ts` -- add `backtestRunId` field + index
- `src/models/Agent.ts` -- add `latestBacktestRunId` field
- `src/routes/index.ts` (or wherever routes are registered) -- mount new route
- `MASTER.md` -- add new collections to schema section

### New dependencies:
- None. All functionality uses existing Mongoose + Express.

### MongoDB schema changes:

**New collection: `backtest_runs`**
```
{
  runId: String (required, unique),         // "bt_agent01_20260408_001"
  agentId: String (required, indexed),
  agentName: String,
  agentVersion: Number,
  agentParamsSnapshot: Map<String, Mixed>,  // frozen copy of strategy.params at run time
  strategyDescriptionSnapshot: String,      // frozen copy of strategy.description

  dateRange: {
    start: Date (required),
    end: Date (required),
  },
  description: String,                      // human-readable note about this run

  status: String (enum: RUNNING | COMPLETED | FAILED, default: RUNNING),

  metrics: {
    raw: {
      totalTrades: Number,
      wins: Number,
      losses: Number,
      winRate: Number,
      profitFactor: Number,
      maxDrawdown: Number,
      sharpeRatio: Number,
      avgHoldDays: Number,
      avgRR: Number,
      avgWinPct: Number,
      avgLossPct: Number,
      maxConsecutiveLosses: Number,
    },
    adjusted: {
      // Same shape as raw -- values after 40% haircut applied to winRate
      // and corresponding adjustments to profitFactor
      winRate: Number,
      profitFactor: Number,
      // Other fields copied from raw (drawdown, sharpe, hold days not haircut-adjusted)
    },
    haircutPct: Number (default: 40),
  },

  equityCurve: [{
    date: Date,
    cumulativePnlPct: Number,
  }],

  totalOrdersCreated: Number,

  survivorshipNote: String (required, minlength: 10),
  backtestReliability: String (enum: HIGH | MEDIUM | LOW),

  startedAt: Date (default: Date.now),
  completedAt: Date,
  durationMs: Number,

  createdAt: Date,
  updatedAt: Date,
}
```

Indexes:
- `{ runId: 1 }` unique
- `{ agentId: 1, completedAt: -1 }`
- `{ status: 1 }`

**New collection: `backtest_candles`**
```
{
  symbol: String (required),
  exchange: String (default: 'NSE'),
  interval: String (enum: DAILY | WEEKLY),
  date: Date (required),
  open: Number,
  high: Number,
  low: Number,
  close: Number,
  volume: Number,
  fetchedAt: Date,
}
```

Indexes:
- `{ symbol: 1, exchange: 1, interval: 1, date: -1 }` unique compound
- No TTL index

**Modified: `orders` collection**
- Add field: `backtestRunId: String` (optional, indexed)

**Modified: `agents` collection**
- Add field: `latestBacktestRunId: String` (optional)

### New cron jobs:
- None in this sprint (backtest runner is out of scope).

### New API routes:
- `GET    /api/backtest-runs` -- list runs with filtering
- `GET    /api/backtest-runs/:runId` -- single run detail
- `GET    /api/backtest-runs/:runId/orders` -- orders for a run
- `POST   /api/backtest-runs` -- create a new run
- `PATCH  /api/backtest-runs/:runId/complete` -- mark run completed with metrics

### RunId generation:
Use format `bt_{agentId}_{YYYYMMDD}_{sequence}`. The sequence must be DB-backed (query max existing runId for this agent+date, increment). Do NOT use in-memory counters -- per LEARNINGS.md entry on counter reset.

### Haircut computation (pseudocode):
```
adjusted.winRate = raw.winRate * (1 - haircutPct / 100)
adjusted.profitFactor = recomputed from adjusted win/loss expectations
// maxDrawdown, sharpeRatio, avgHoldDays, avgRR: copied from raw (not haircut-adjusted)
```

## Approval Criteria for QA Gate

- Minimum: all 15 acceptance criteria pass.
- Test scenarios QA must run:

```bash
# 1. Create a backtest run
curl -X POST http://localhost:3001/api/backtest-runs \
  -H 'Content-Type: application/json' \
  -d '{"agentId":"agent_01","dateRange":{"start":"2025-01-01","end":"2025-12-31"},"description":"Initial VCP backtest"}'
# Expect: 201 with runId, status RUNNING, survivorshipNote auto-populated or error if missing

# 2. Try to create without survivorshipNote (if endpoint requires it)
# Expect: 400 validation error

# 3. Complete the run with metrics
curl -X PATCH http://localhost:3001/api/backtest-runs/bt_agent_01_20260408_001/complete \
  -H 'Content-Type: application/json' \
  -d '{"raw":{"totalTrades":50,"wins":30,"losses":20,"winRate":60,"profitFactor":1.8,"maxDrawdown":12,"sharpeRatio":1.2,"avgHoldDays":8,"avgRR":2.1,"avgWinPct":4.5,"avgLossPct":2.1,"maxConsecutiveLosses":4}}'
# Expect: 200, adjusted.winRate = 36 (60 * 0.6), status COMPLETED

# 4. List runs for agent
curl http://localhost:3001/api/backtest-runs?agentId=agent_01
# Expect: array sorted by completedAt desc, adjusted metrics shown

# 5. Get orders for a run
curl http://localhost:3001/api/backtest-runs/bt_agent_01_20260408_001/orders
# Expect: orders with isHistorical:true, backtestRunId matching, survivorshipNote in response

# 6. Verify Order model accepts backtestRunId
# Create an order with isHistorical:true, dataSource:'BACKTEST', backtestRunId:'bt_...'
# Expect: saved successfully

# 7. Verify BacktestCandle has no TTL
# Insert a candle, wait > 7 days (or check index definition)
# Expect: no expireAfterSeconds on any index

# 8. Verify dataSource enum now includes VARIANT
# Create order with dataSource:'VARIANT'
# Expect: saved successfully (no validation error)
```

- Known edge cases:
  - RunId generation race condition: two simultaneous POST requests for same agent on same date must not collide (DB-backed counter)
  - Agent document may not exist for given agentId -- return 404, not 500
  - Empty metrics on complete -- return 400 with clear message

## Known Risks From LEARNINGS.md

1. **[2026-04-04] In-memory sequential counters reset on server restart** -- RunId generation must use DB-backed counter (`findOneAndUpdate` with `$inc`), not in-memory. Directly applicable.

2. **[2026-04-04] Compound unique index with Date field does not enforce calendar-day uniqueness** -- BacktestCandle uses `date` in its unique compound index. Since backtest candles represent a specific calendar day and the date field should be normalized to midnight UTC, this is acceptable. But Engineering must ensure candle dates are normalized to `YYYY-MM-DD 00:00:00Z` before insert to avoid near-miss duplicates.

3. **[2026-04-04] Mongoose 8 pre-save hook -- next() is not callable** -- Any pre-save hooks on BacktestRun or BacktestCandle must not declare `next` parameter.

4. **[2026-04-05] NSE website API requires session cookie** -- Not directly applicable to this sprint (no NSE calls), but the backtest candle fetcher (out of scope) will need this. Flag for the runner sprint.

## Out of Scope

- **Backtest runner engine** -- the code that actually replays candles through an agent strategy and generates orders. That is a separate sprint.
- **BacktestCandle data fetcher** -- the code that bulk-downloads historical candles from Groww into BacktestCandle. Separate sprint.
- **Dashboard UI for backtest results** -- React components to display runs, equity curves, comparison charts. Phase 5.
- **A/B variant testing** -- the VARIANT dataSource is added for future-proofing but no variant logic is built. Phase 6.
- **Forward test / futuretest** -- this is the existing live paper trading system. No changes needed. If variant testing is desired, that is Phase 6.
- **Regime-conditional backtest analysis** -- storing results by regime within a run. Could be added later as a sub-document.
- **Historical regime pre-computation** -- the `historical_regimes` collection mentioned in plan MASTER.md. Needed by the runner, not by storage.

## Open Questions

1. **SurvivorshipNote auto-generation vs manual entry:** Should `POST /api/backtest-runs` auto-populate `survivorshipNote` with a standard disclaimer (from a `generateSurvivorshipNote()` utility), or require the caller to provide it? Recommendation: auto-generate a default via utility function, allow override.

2. **Haircut on profitFactor:** The 40% haircut is defined for win rates. How to adjust profitFactor? Option A: reduce winRate by 40%, recompute expected profitFactor from adjusted win/loss ratio. Option B: apply 40% haircut directly to profitFactor. Recommendation: Option A (mathematically consistent). Engineering needs to implement the formula.

3. **BacktestCandle date normalization:** Should dates be stored as midnight UTC or midnight IST (UTC+5:30)? IST aligns with NSE trading days. UTC is the MongoDB convention. Recommendation: store as `YYYY-MM-DDT00:00:00Z` UTC with the understanding that "2025-06-15" means the NSE trading day of June 15. Document this convention.

---
