# MASTER.md — Stocker System Architecture
> Authoritative reference for the Planning, Engineering, and QA agents.
> Update this document when any architectural decision changes.
> Re-upload to all three Claude.ai Projects after any update.

---

## System Overview

Stocker is a **20-agent paper trading simulation system** on NSE Indian equities.
No real trades are placed. The system simulates trade decisions, tracks outcomes,
learns from mistakes, and evolves agent strategies over time.

A Claude Opus **synthesis agent** orchestrates everything: detects the market regime
each morning, activates the right sub-agents, aggregates signals into orders, and
runs weekly performance reviews that trigger strategy rewrites and eliminations.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Backend server | Node.js + TypeScript + Express |
| Frontend | React + Vite + Tailwind CSS |
| Database | MongoDB + Mongoose |
| Scheduling | node-cron |
| AI | Anthropic SDK (Claude Opus 4.6 + Sonnet 4.6) |
| Market data | Groww API (NSE equities) |
| Process | ts-node / tsx (dev), compiled JS (prod) |

---

## Project Structure

```
stocker-app/
├── src/
│   ├── agents/              # Sub-agent definitions, runner, signal builder
│   │   ├── definitions/     # One file per agent (strategy prompts + params)
│   │   ├── agentRunner.ts   # Parallel Claude API caller for sub-agents
│   │   └── parseJSON.ts     # Safe JSON parser (handles markdown fences)
│   ├── cron/                # Scheduled jobs
│   │   ├── dailyRunner.ts   # 09:30 — regime detection + agent dispatch
│   │   ├── eodChecker.ts    # 16:15 — price check, stop/target evaluation
│   │   ├── postMortem.ts    # 17:00 — Opus post-mortem generation
│   │   └── weeklyReview.ts  # Friday 17:30 — agent ranking + strategy rewrites
│   ├── models/              # Mongoose schemas
│   │   ├── Agent.ts
│   │   ├── Order.ts
│   │   ├── AgentSignal.ts
│   │   ├── SynthesisReview.ts
│   │   ├── DailyRunState.ts
│   │   └── CandleCache.ts
│   ├── routes/              # Express API endpoints
│   │   ├── orders.ts
│   │   ├── agents.ts
│   │   ├── dashboard.ts
│   │   └── synthesis.ts
│   ├── lib/                 # Shared utilities
│   │   ├── withLock.ts      # Cron concurrency guard
│   │   ├── slippage.ts      # applySlippage() — always call before order creation
│   │   ├── marketContext.ts # Nifty trend, VIX, FII/DII fetcher
│   │   └── claude.ts        # Anthropic SDK wrapper with cost tracking
│   └── components/          # React dashboard components
│       ├── AgentLeaderboard.tsx
│       ├── AgentDetail.tsx
│       ├── OpenPositions.tsx
│       ├── TradeJournal.tsx
│       ├── PostMortemFeed.tsx
│       └── RegimeDashboard.tsx
├── server/                  # Existing Express proxy (Groww, Yahoo Finance)
├── sprints/                 # Sprint contracts: SPRINT-{YYYYMMDD}-{feature}.md
├── git-hooks/               # Hook source files (installed via install-hooks.sh)
├── MASTER.md                # This file
├── LEARNINGS.md             # Shared mistake log
├── PHASE-1-foundation.md    # Phase 1 deliverables
└── PHASE-2-intelligence.md  # Phase 2 deliverables (create when Phase 1 closes)
```

---

## MongoDB Collections

### `agents`
One document per agent. Mutable — strategy, params, and learningNotes evolve.

Key fields: `agentId`, `name`, `version`, `marketRegime`, `strategy.description`,
`strategy.params` (Mongoose Map — use `.get()`/`.set()`),
`strategy.learningNotes` (array, max 10, FIFO),
`performance.profitFactor`, `status` (ACTIVE | PROBATION | ELIMINATED | DORMANT),
`strategyHistory` (immutable version log).

### `orders`
One document per trade. Created at signal approval. Updated at stop/target/exit.

Key fields: `orderId`, `agentId`, `agentVersion`, `symbol`, `exchange`,
`setup`, `entryPrice`, `effectiveEntryPrice` (post-slippage), `stopLoss`,
`target1`, `target2`, `status`, `isHistorical` (false = live, true = backtest),
`dataSource` (LIVE | BACKTEST), `postMortem`, `marketAtEntry`.

**Critical**: Always query with `isHistorical` filter. Never mix live and backtest.

### `agent_signals`
Daily log of every signal each agent produced (approved or rejected).
Preserves rejected signals for later analysis — important to avoid survivorship bias.

### `synthesis_reviews`
Daily and weekly Opus review outputs: regime call, agent activations, performance notes, strategy update decisions.

### `daily_run_state`
Singleton document keyed by `todayKey` (YYYY-MM-DD). Shared state between cron jobs.
Contains: `regimeDetected`, `activeAgents`, `signalsCollected`, `ordersCreated`,
`eodCheckDone`, `postMortemsDone`, `approvalCriteria`.

Never pass inter-job state via `global._`. Always read/write DailyRunState.

### `candle_cache`
TTL indexes: DAILY interval = 7 days. WEEKLY interval = 35 days.
Key: `${symbol}_${exchange}_${interval}`.

### `backtest_runs`
One document per backtest simulation run per agent. Created by `POST /api/backtest-runs`, completed by `PATCH /api/backtest-runs/:runId/complete`.

Key fields: `runId` (format: `bt_{agentId}_{YYYYMMDD}_{seq}`), `agentId`, `agentVersion`,
`agentParamsSnapshot` (Mongoose Map — frozen copy of strategy.params at run time),
`strategyDescriptionSnapshot`, `dateRange.start`, `dateRange.end`,
`status` (RUNNING | COMPLETED | FAILED),
`metrics.raw.*` (totalTrades, winRate, profitFactor, maxDrawdown, sharpeRatio, avgHoldDays, avgRR, avgWinPct, avgLossPct, maxConsecutiveLosses),
`metrics.adjusted.*` (winRate and profitFactor after 40% haircut; other fields copied from raw),
`metrics.haircutPct` (default: 40),
`survivorshipNote` (required, minlength 10 — auto-generated if not provided),
`backtestReliability` (HIGH | MEDIUM | LOW), `startedAt`, `completedAt`, `durationMs`.

Indexes: `{ runId: 1 }` unique, `{ agentId: 1, completedAt: -1 }`, `{ status: 1 }`.

**Critical**: `runId` is DB-backed (query max sequence, increment) — never use in-memory counter.
**Critical**: Always attach `survivorshipNote` to every response that includes backtest metrics.

### `backtest_candles`
Long-lived historical OHLCV candle storage — **no TTL index**. Unlike `candle_cache`, these records are retained indefinitely for backtesting reproducibility.

Key fields: `symbol`, `exchange` (default: NSE), `interval` (DAILY | WEEKLY), `date` (midnight UTC),
`open`, `high`, `low`, `close`, `volume`, `fetchedAt`.

Compound unique index: `{ symbol: 1, exchange: 1, interval: 1, date: -1 }`.

**Critical**: Dates must be normalised to midnight UTC before insert: `new Date(dateString + 'T00:00:00Z')`.
This ensures the compound unique index enforces calendar-day uniqueness — raw `new Date()` timestamps are millisecond-precise and would not de-duplicate correctly (see LEARNINGS.md).

---

## The 20 Agents

### Bullish Regime (active when Nifty > 20 DMA and 200 DMA)
| ID | Name | Strategy | Hold Days |
|---|---|---|---|
| agent_01 | VCP Momentum Hunter | Volatility Contraction Pattern + volume dry-up | 10–21 |
| agent_02 | Breakout Chaser | Tight consolidation (<7%) + 2× volume breakout | 5–12 |
| agent_03 | Trend Rider | Pullback to rising 20 EMA in confirmed uptrend | 8–15 |
| agent_04 | Sector Leader | Strongest stock in leading sector this week | 7–14 |
| agent_05 | Post-Earnings Momentum | Gap-up on earnings beat, continuation day 2–5 | 3–7 |

### Bearish / Defensive (active when Nifty < 200 DMA or trending down)
| ID | Name | Strategy | Hold Days |
|---|---|---|---|
| agent_06 | Cash Sentinel | Stays flat — measures opportunity cost of cash | — |
| agent_07 | Oversold Bouncer | RSI < 30 at major support + volume spike | 3–7 |
| agent_08 | Quality Fortress | ROE > 15%, debt-free, above 200 DMA only | 14–30 |
| agent_09 | Bear Flag Fader | Relief rallies in downtrend, fast exit | 2–5 |
| agent_10 | Sector Rotator | Always in the outperforming sector relative to Nifty | 7–14 |

### Volatile Regime (active when VIX > 18 or Nifty in wide range)
| ID | Name | Strategy | Hold Days |
|---|---|---|---|
| agent_11 | Range Trader | Buy support / sell resistance, tight stops | 2–5 |
| agent_12 | Volatility Breakout | Low ATR compression → ATR expansion entry | 3–8 |
| agent_13 | News Catalyst | Earnings beat / analyst upgrade catalyst trade | 2–5 |
| agent_14 | Volume Spike Hunter | 3× avg volume + positive price action | 1–4 |
| agent_15 | ORB Player | 9:15–9:45 AM opening range breakout (India-specific) | 1–3 |

### All-Weather / Experimental
| ID | Name | Strategy | Hold Days |
|---|---|---|---|
| agent_16 | Small Cap Rocket | Midcap momentum setups, higher R:R | 5–15 |
| agent_17 | FnO Expiry Trader | Positions around monthly expiry week dynamics | 3–7 |
| agent_18 | Global Sync | SGX Nifty + US overnight directional correlation | 1–3 |
| agent_19 | Multi-TF Confluence | Daily + weekly + monthly all aligned — very selective | 14–30 |
| agent_20 | Contrarian Fader | Fades extreme greed/fear in individual stocks | 5–10 |

---

## Daily Cron Schedule (All times IST)

| Time | Job | Responsible |
|---|---|---|
| 06:00 | Market context fetch (Nifty, VIX, FII/DII) | `marketContext.ts` |
| 06:30 | News fetch (last 24h headlines, all watchlist stocks) | `newsService.ts` |
| 09:30 | Synthesis agent: regime detection + agent activation | `dailyRunner.ts` |
| 09:45 | 20 sub-agents run in parallel (Sonnet) | `agentRunner.ts` |
| 10:15 | Synthesis aggregates signals → creates orders | `dailyRunner.ts` |
| 16:15 | EOD price check: stop/target evaluation, status update | `eodChecker.ts` |
| 17:00 | Post-mortem generation for closed trades (Opus) | `postMortem.ts` |
| Fri 17:30 | Weekly review: agent ranking, strategy rewrites (Opus) | `weeklyReview.ts` |

**All jobs must use `withLock(name, fn)` — no overlapping runs.**
**All jobs must be idempotent — safe to run twice on same day.**
**All jobs read/write state via DailyRunState — never global._.**

---

## Claude API Usage Rules

| Use case | Model | Rationale |
|---|---|---|
| Sub-agent scanning (20 agents) | `claude-sonnet-4-6` | Volume — 20 calls/day |
| Synthesis agent | `claude-opus-4-6` | Regime detection quality matters |
| Post-mortem generation | `claude-opus-4-6` | Learning quality matters |
| Weekly review | `claude-opus-4-6` | Strategy rewrite quality matters |

**Daily cost cap: $2.** If exceeded, log a warning and skip non-critical calls.
**Always log token usage** after every Claude API call.
**Always use `parseJSON()`** — never bare `JSON.parse()` on Claude responses.
Claude sometimes wraps JSON output in markdown fences (` ```json ... ``` `).

---

## Learning System Thresholds
**These are architectural constants. Never change without a MASTER.md update and team review.**

| Threshold | Trades Required | Effect |
|---|---|---|
| Strategy rewrite eligible | ≥ 25 trades | Opus may rewrite strategy.description |
| Probation | ≥ 40 trades AND profitFactor < 1.0 | Synthesis rarely activates agent |
| Elimination | ≥ 60 trades AND profitFactor < 1.0 | Agent status → ELIMINATED |
| Learning notes cap | Always | FIFO at 10 — oldest note removed when 11th added |

---

## Financial Correctness Rules

1. **Slippage**: Always call `applySlippage(entryPrice, direction)` before creating an Order document. Default slippage: 0.05% (5 basis points). Store result as `effectiveEntryPrice`.
2. **P&L calculation**: Always use `effectiveEntryPrice`, never raw `entryPrice`.
3. **Profit factor**: `grossWins / Math.abs(grossLosses)` — not win count / total.
4. **Backtest metrics**: Apply 40% haircut. Attach `generateSurvivorshipNote()` to all output.
5. **isHistorical**: Live orders: `false`. Backtest orders: `true`. Never aggregate both.

---

## Key Patterns (memorise these)

```typescript
// ✅ Cron jobs — always use withLock
await withLock('eodChecker', async () => { ... })

// ✅ Inter-job state — always DailyRunState, never global._
const state = await DailyRunState.findOne({ todayKey })
await state.updateOne({ $set: { eodCheckDone: true } })

// ✅ strategy.params — Mongoose Map, never dot notation
agent.strategy.params.get('minRR')        // read
agent.strategy.params.set('minRR', 2.5)   // write

// ✅ learningNotes — always guard against undefined
const notes = agent.strategy.learningNotes || []

// ✅ Slippage — always before order creation
const effectiveEntryPrice = applySlippage(rawEntry, 'BUY')

// ✅ isHistorical — always in order queries
Order.find({ isHistorical: false, status: 'OPEN' })

// ✅ parseJSON — never bare JSON.parse on Claude output
const parsed = parseJSON(claudeResponseText)
```

---

## Agent Status Lifecycle

```
DORMANT ←────────────────────── (regime not active today)
   │
ACTIVE
   │  profitFactor < 1.0 after 40 trades
   ▼
PROBATION
   │  profitFactor < 1.0 after 60 trades
   ▼
ELIMINATED ──────► archived (documents kept, isActive: false)
   │
   │  (recovered: profitFactor > 1.2 over next 10 trades)
   ▼
ACTIVE (reactivated by synthesis agent)
```

---

## Environment Variables

```
GROWW_API_KEY=        # Groww API key
GROWW_API_SECRET=     # Groww API secret
ANTHROPIC_API_KEY=    # Claude API key
MONGODB_URI=          # MongoDB connection string
PORT=3001             # Express server port
NODE_ENV=development  # development | production
HYPOTHETICAL_CAPITAL= # Default: 1000000 (₹10 lakh paper portfolio)
SLIPPAGE_BPS=5        # Default: 5 basis points
```

---

## Sprint Contract Storage

All sprint contracts live in `sprints/` as:
`SPRINT-{YYYYMMDD}-{short-feature-name}.md`

Status values: `DRAFT` → `ENGINEERING SIGNED` → `QA SIGNED` → `CLOSED`
