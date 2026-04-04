# PHASE 1 — Foundation
> Status: IN PROGRESS
> Goal: MongoDB up, 20 agents seeded, orders pipeline, EOD checker, basic dashboard.
> No Claude API calls yet. All signals entered manually or via stub.

---

## What We Are Building

The data layer and tracking pipeline that everything else plugs into.
After Phase 1, you can create orders, track their lifecycle, and see them on a dashboard —
without any AI intelligence. Intelligence layers on top in Phase 2.

---

## Deliverables

### 1.1 — MongoDB Connection + Graceful Fallback
- Connect to MongoDB via `MONGODB_URI` env var
- If MongoDB is down at startup, app continues with a warning (no crash)
- `/api/health` endpoint reports DB status (UP | DOWN | DEGRADED)

### 1.2 — Mongoose Schemas
Create schemas for all core collections. See MASTER.md for field specs.

- `Agent` — agentId, name, version, marketRegime, strategy (description, params Map, learningNotes[]), performance, status, strategyHistory[]
- `Order` — orderId, agentId, agentVersion, symbol, exchange, setup, entryPrice, effectiveEntryPrice, stopLoss, target1, target2, riskReward, status, isHistorical, dataSource, priceSnapshots[], postMortem, marketAtEntry
- `DailyRunState` — todayKey, regimeDetected, activeAgents[], signalsCollected, ordersCreated, eodCheckDone, postMortemsDone
- `AgentSignal` — date, agentId, symbolsScanned, signals[], signalsApproved, tokensUsed
- `SynthesisReview` — reviewDate, reviewType, marketRegime, agentUpdates[], overallInsights
- `CandleCache` — compound key, candles[], lastUpdated (TTL: DAILY=7d, WEEKLY=35d)

### 1.3 — Seed 20 Agent Documents
Seed script: `src/scripts/seedAgents.ts`

Seed all 20 agents from MASTER.md with:
- Initial strategy.description (the agent's playbook, ~200 words)
- Initial strategy.params (sensible defaults)
- strategy.learningNotes: []
- performance zeroed out
- status: ACTIVE (bullish/volatile agents) or DORMANT (bearish agents)

### 1.4 — Orders API

```
POST   /api/orders              Create a new order (manual or from cron)
GET    /api/orders              List orders (filter: agentId, status, isHistorical, dateRange)
GET    /api/orders/:id          Single order detail
PATCH  /api/orders/:id/status   Update status (ENTERED, MANUAL_EXIT)
GET    /api/orders/stats        Aggregate P&L stats (always isHistorical: false)
```

All endpoints filter by `isHistorical: false` by default unless `?historical=true` is passed.

### 1.5 — Agents API

```
GET    /api/agents              List all agents with performance summary
GET    /api/agents/:agentId     Agent detail (strategy, learningNotes, recent trades)
PATCH  /api/agents/:agentId     Update status (ACTIVE | DORMANT) — manual override only
```

### 1.6 — EOD Price Checker Cron
File: `src/cron/eodChecker.ts`
Schedule: 16:15 IST, Monday–Friday

```
1. withLock('eodChecker', async () => {
2.   Read DailyRunState for today — if eodCheckDone: true, exit early
3.   Fetch closing prices for all OPEN orders (Groww quote API)
4.   For each order:
      a. Append price snapshot to priceSnapshots[]
      b. If price <= stopLoss → status: STOPPED_OUT, compute P&L
      c. If price >= target1 and not already hit → status: TARGET1_HIT
      d. If price >= target2 → status: TARGET2_HIT
      e. If holdingDays > agent.strategy.holdingDays.max → status: EXPIRED
5.   Update DailyRunState: eodCheckDone: true
6. })
```

P&L must use `effectiveEntryPrice` (post-slippage), not `entryPrice`.

### 1.7 — Basic Dashboard (React)
Minimal UI. No post-mortems, no learning notes yet.

- `/dashboard` — agent leaderboard (sorted by profitFactor), open positions count
- `/dashboard/trades` — order list with filters (status, agent, date range)
- `/dashboard/agents/:id` — agent detail: strategy description, stats, recent orders list

---

## Acceptance Criteria

1. `npm run dev` starts without errors when MONGODB_URI is valid
2. `npm run dev` starts with a warning (not crash) when MongoDB is unreachable
3. `/api/health` returns `{ db: 'UP' | 'DOWN' }` correctly in both states
4. Seed script creates exactly 20 agent documents with correct agentIds and zeroed performance
5. `POST /api/orders` creates an order with `isHistorical: false` and `dataSource: 'LIVE'` by default
6. `GET /api/orders` returns only `isHistorical: false` orders unless `?historical=true` is passed
7. `PATCH /api/orders/:id/status` to STOPPED_OUT correctly sets `exitDate`, `exitPrice`, and `pnlPct`
8. P&L calculation uses `effectiveEntryPrice`, not `entryPrice`
9. EOD cron uses `withLock('eodChecker')` — overlapping runs are impossible
10. EOD cron is idempotent — running twice on the same day produces no duplicate updates
11. EOD cron reads/writes DailyRunState — no global._ variables
12. Dashboard loads with zero JS errors when MongoDB has data
13. Agent leaderboard sorts correctly by profitFactor descending

---

## Out of Scope (Phase 1)
- Claude API calls of any kind
- Synthesis agent
- Post-mortem generation
- Weekly review
- Learning notes updates
- Sub-agent signal generation
- Backtest runner
- Alerts / notifications

---

## Known Risks
- MongoDB TTL index on CandleCache must be created at schema definition time, not after
- strategy.params must be defined as `Map` type in Mongoose schema, not as plain Object
- EOD cron IST timezone: node-cron uses system timezone by default. Must set explicitly.
  Use: `cron.schedule('45 10 * * 1-5', fn, { timezone: 'Asia/Kolkata' })`
- Slippage: create `applySlippage()` utility in Phase 1, even though it's called in Phase 2 onwards

---

## Files to Create

```
src/
├── models/
│   ├── Agent.ts
│   ├── Order.ts
│   ├── DailyRunState.ts
│   ├── AgentSignal.ts
│   ├── SynthesisReview.ts
│   └── CandleCache.ts
├── routes/
│   ├── orders.ts
│   └── agents.ts
├── cron/
│   └── eodChecker.ts
├── lib/
│   ├── withLock.ts
│   ├── slippage.ts
│   └── db.ts          # MongoDB connect with graceful fallback
├── scripts/
│   └── seedAgents.ts
└── components/
    ├── AgentLeaderboard.tsx
    ├── OpenPositions.tsx
    └── TradeJournal.tsx
```

## Dependencies to Add
```bash
npm install mongoose node-cron
npm install --save-dev @types/node-cron
```
