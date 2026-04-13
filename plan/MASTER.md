# Stocker — Multi-Agent Paper Trading System
## Master Architecture Document

> **Last updated:** April 2026  
> **Status:** Planning → Implementation  
> **Scope:** Integrated into existing `stocker-app` (Express + React + MongoDB)

---

## Table of Contents

1. [Vision](#vision)
2. [What We Are Building](#what-we-are-building)
3. [System Overview](#system-overview)
4. [The 20 Agent Archetypes](#the-20-agent-archetypes)
5. [MongoDB Schema — All Collections](#mongodb-schema)
6. [Data Staleness Strategy](#data-staleness-strategy)
7. [Stock-Strategy Fit System](#stock-strategy-fit-system)
8. [Daily Cron Schedule](#daily-cron-schedule)
9. [Order Lifecycle State Machine](#order-lifecycle-state-machine)
10. [Learning Loop Design](#learning-loop-design)
11. [Agent Convergence Prevention](#agent-convergence-prevention)
12. [Backtesting — Approach and Limitations](#backtesting)
13. [Data Pipeline — Indian Market Sources](#data-pipeline)
14. [API Cost Model](#api-cost-model)
15. [Architectural Risks and Mitigations](#architectural-risks)
16. [Document Map — Phase Files](#document-map)

---

## Vision

Build an **evolutionary multi-agent paper trading system** where 20 AI sub-agents each specialise in a different strategy and market condition (bullish, bearish, volatile). Every trading day a Claude Opus synthesis agent detects the current market regime, activates the right sub-agents, reviews their signals, and approves the final paper trades. When trades close, Opus writes a post-mortem explaining why the trade won or lost. Each agent's strategy and learning notes update over time. Agents that consistently underperform are placed on probation and eventually eliminated.

**This is not about predicting markets. It is about building a rigorous evidence-based system for discovering which strategies actually work on Indian equities — and which do not.**

---

## What We Are Building

### Core Components

```
┌─────────────────────────────────────────────────────────────┐
│                    STOCKER-APP (existing)                    │
│  Express API  │  React Frontend  │  MongoDB Atlas            │
├─────────────────────────────────────────────────────────────┤
│                    NEW: AGENT SYSTEM                         │
│                                                             │
│  20 Sub-Agents (Sonnet 4.6)                                 │
│  1 Synthesis Agent (Opus 4.6)                               │
│  Daily Cron Runner (node-cron)                              │
│  Data Pipeline (NSE + News + Fundamentals)                  │
│  Learning Loop (Post-mortems → Strategy updates)            │
│  Agent Dashboard (React)                                    │
└─────────────────────────────────────────────────────────────┘
```

### What Paper Trading Means Here
- No real money, no real orders
- Hypothetical ₹10,00,000 portfolio
- All entries/exits tracked at real market prices
- Slippage modelled mathematically (see Cost Model section)
- Performance metrics computed as if trades were real

### Primary Goal
Discover — with statistical confidence — which of the 20 strategies have a genuine edge on NSE equities across different market regimes.

### Secondary Goal
Build the infrastructure that could, with minimal changes, plug into real order execution in the future.

---

## System Overview

```
06:00 IST  ──►  Market Context Fetch
                Nifty price, VIX, FII/DII, sector data
                NSE announcements for all watchlist stocks
                Google News RSS for all watchlist stocks

06:30 IST  ──►  Earnings Guard Refresh
                NSE event calendar → flag stocks with
                results/board meetings in next 10 days

09:30 IST  ──►  SYNTHESIS AGENT (Opus 4.6)
                1. Detect market regime
                2. Activate appropriate sub-agents
                3. Set max open positions for today
                4. Output JSON decision

09:45 IST  ──►  5–20 SUB-AGENTS run in parallel (Sonnet 4.6)
                Each reads: candles + news + their strategy
                + stock personality data + fit scores
                Each outputs: signals with full reasoning

10:15 IST  ──►  SYNTHESIS AGENT reviews all signals
                1. Approves / rejects each signal
                2. Checks portfolio diversity
                3. Creates approved order records in MongoDB

16:15 IST  ──►  EOD Price Check (pure code, no LLM)
                Fetch closing prices for all open trades
                Check stop-loss and target conditions
                Update order status in MongoDB

17:00 IST  ──►  POST-MORTEM GENERATION (Opus 4.6)
                For each trade closed today:
                Generate structured why-it-won / why-it-lost
                Write learningNotes back to agent document

Friday     ──►  WEEKLY SYNTHESIS REVIEW (Opus 4.6)
17:30 IST       Review all agents' last 20 trades
                Detect patterns in losses
                Propose param changes
                Make probation / elimination decisions

1st Sunday ──►  STOCK PERSONALITY RECLASSIFICATION
of month        Recompute personality metrics for all symbols
                Update agent-stock affinity scores
```

---

## The 20 Agent Archetypes

### Phase 1 Starter Agents (5)
These five are chosen for maximum regime diversity and minimal overlap.

| # | Agent ID | Name | Regime | Holding | Core Edge |
|---|---|---|---|---|---|
| 1 | `agent_01_vcp` | VCP Momentum Hunter | BULLISH | 10–21d | Precision VCP entries near pivot |
| 2 | `agent_02_breakout` | Breakout Chaser | BULLISH | 5–12d | Tight consolidation + 2× vol breakout |
| 3 | `agent_07_oversold` | Oversold Bouncer | BEARISH | 3–7d | RSI<30 + major support + vol spike |
| 4 | `agent_12_volbreakout` | Volatility Breakout | VOLATILE | 3–8d | Low ATR compression → ATR expansion |
| 5 | `agent_04_sector` | Sector Leader | BULLISH | 7–14d | Top sector + strongest stock in it |

### Full 20-Agent Roster (Phases 1–6)

#### Bullish Regime Agents
| # | Name | Strategy | Holding | Edge |
|---|---|---|---|---|
| 1 | VCP Momentum Hunter | VCP + volume dry-up | 10–21d | Precision entries near pivot |
| 2 | Breakout Chaser | Tight consolidation (<7%) + 2× vol | 5–12d | Early in trend moves |
| 3 | Trend Rider | Pullback to rising 20 EMA | 8–15d | High win rate, lower R:R |
| 4 | Sector Leader | Top sector week + strongest stock | 7–14d | Sector momentum tailwind |
| 5 | Post-Earnings Momentum | Gap-up + continuation days 2–5 | 3–7d | Catalyst-driven |

#### Bearish / Defensive Agents
| # | Name | Strategy | Holding | Edge |
|---|---|---|---|---|
| 6 | Cash Sentinel | Stays flat — measures opportunity cost | — | Benchmark |
| 7 | Oversold Bouncer | RSI<30 + major support + vol spike | 3–7d | Mean reversion |
| 8 | Quality Fortress | ROE>15%, debt-free, above 200 DMA | 14–30d | Defensive alpha |
| 9 | Bear Flag Fader | Relief rallies in downtrend, fast exit | 2–5d | Quick profits in bear |
| 10 | Sector Rotator | Rotates into outperforming sector vs Nifty | 7–14d | Relative strength |

#### Volatile Regime Agents
| # | Name | Strategy | Holding | Edge |
|---|---|---|---|---|
| 11 | Range Trader | Buy support / sell resistance, tight stops | 2–5d | Predictable levels |
| 12 | Volatility Breakout | Low ATR compression → expansion entry | 3–8d | Big moves from quiet |
| 13 | News Catalyst | Earnings beat / analyst upgrade | 2–5d | Fundamental trigger |
| 14 | Volume Spike Hunter | 3× avg volume + positive price action | 1–4d | Institutional activity |
| 15 | ORB Player | 9:15–9:45 opening range break | 1–3d | India-specific open volatility |

#### All-Weather / Experimental Agents
| # | Name | Strategy | Holding | Edge |
|---|---|---|---|---|
| 16 | Small Cap Rocket | Midcap momentum setups, higher R:R | 5–15d | Less efficient market |
| 17 | FnO Expiry Trader | Positions around monthly expiry dynamics | 3–7d | Calendar edge |
| 18 | Global Sync | Aligns with SGX Nifty + US overnight | 1–3d | Macro correlation |
| 19 | Multi-TF Confluence | Only when daily + weekly + monthly aligned | 14–30d | Very selective, high conviction |
| 20 | Contrarian Fader | Fades extreme greed/fear in individual stocks | 5–10d | Mean reversion + sentiment |

### Agent 6 — Cash Sentinel (Special)
Deliberately does nothing. Profit factor is always 1.0 (zero trades). This is intentional — it is the benchmark. Any agent with profit factor below 1.2 over 50 trades is statistically worse than doing nothing.

---

## MongoDB Schema

### Collection Index

| Collection | Purpose | Mutability |
|---|---|---|
| `agents` | Strategy documents, params, performance, learning | Mutable |
| `orders` | Individual trade records, post-mortems | Append-mostly |
| `agent_signals` | Daily signal output before synthesis review | Immutable after creation |
| `synthesis_reviews` | Daily/weekly Opus decisions | Immutable |
| `instruments` | Stock universe with personality classification | Monthly refresh |
| `agent_stock_affinity` | Per-agent, per-symbol win/loss history | Mutable |
| `market_patterns` | Cross-agent shared learning pool | Append-mostly |
| `candle_cache` | Daily OHLCV with TTL index | TTL-managed |
| `earnings_calendar` | NSE results + board meeting dates | Weekly refresh |
| `market_context_history` | Daily regime snapshots | Immutable |
| `historical_regimes` | Pre-computed regime for backtest | Immutable |

---

### `agents` Collection

```javascript
{
  _id: ObjectId,
  agentId: "agent_01_vcp",           // stable identifier
  name: "VCP Momentum Hunter",
  version: 3,                         // increments on each strategy rewrite

  marketRegime: "BULLISH",            // BULLISH | BEARISH | VOLATILE | ALL
  holdingDays: { min: 10, max: 21 },

  // === STRATEGY (Opus-maintained) ===
  strategy: {
    description: String,              // ~500 token playbook
    params: {
      minRR: 2.0,
      minConfidence: 0.72,
      maxVix: 20,
      minTurnoverCr: 25,
      rsiEntryMax: 65,
      volumeMultiplier: 1.5,
      consolidationPct: 0.07,
      minFitScore: 70,               // minimum stock-strategy fit score
    },
    learningNotes: [String],         // max 10, FIFO ring buffer — written by Opus
    avoidConditions: [String],       // hard rules derived from loss patterns
    activationConditions: String,    // when synthesis should use this agent
  },

  // === CONSTITUTIONAL CONSTRAINTS (never overwritten by learning) ===
  constitution: {
    coreIdentity: String,            // "I am a VCP specialist..."
    inviolableRules: [String],       // cannot be modified by Opus rewrites
  },

  // === STOCK REQUIREMENTS ===
  stockRequirements: {
    minLiquidityTurnoverCr: 25,
    preferredStockTypes: [String],   // INSTITUTIONAL_TRENDING | RETAIL_VOLATILE | etc
    avoidStockTypes: [String],
    volatilityRange: { minATRPct: 0.8, maxATRPct: 3.5 },
    minPatternClarity: 0.55,
    maxGapFrequency: 0.12,
    maxPromoterPledging: 0.20,
    requiresHighInstitutional: Boolean,
    requiresCleanTrend: Boolean,
  },

  // === SCAN UNIVERSE ===
  scanUniverse: [String],            // NIFTY50_CORE | NIFTY_MIDCAP150 | SECTOR_LEADERS | HIGH_MOMENTUM | OVERSOLD_WATCHLIST

  // === PERFORMANCE ===
  performance: {
    totalTrades: 0,
    wins: 0, losses: 0, breakevens: 0,
    winRate: 0,
    avgWinPct: 0,
    avgLossPct: 0,
    profitFactor: 0,                 // KEY METRIC: gross wins / gross losses
    avgHoldingDays: 0,
    maxConsecutiveLosses: 0,
    maxConsecutiveWins: 0,
    maxDrawdown: 0,
    byRegime: {
      BULLISH:  { trades: 0, winRate: 0, profitFactor: 0 },
      BEARISH:  { trades: 0, winRate: 0, profitFactor: 0 },
      VOLATILE: { trades: 0, winRate: 0, profitFactor: 0 },
    },
    byFitScore: {
      high:     { range: "80-100", trades: 0, winRate: 0 },
      medium:   { range: "60-79",  trades: 0, winRate: 0 },
      low:      { range: "<60",    trades: 0, winRate: 0 },
    },
  },

  // === LIFECYCLE ===
  status: "ACTIVE",                  // ACTIVE | PROBATION | ELIMINATED | DORMANT
  probationReason: null,
  probationStarted: null,
  eliminatedAt: null,
  eliminationReason: null,

  // === EVOLUTION LOG ===
  strategyHistory: [{
    version: Number,
    updatedAt: Date,
    reason: String,
    changesSummary: String,
    performanceBefore: { winRate: Number, profitFactor: Number },
  }],

  // === META ===
  isBacktestable: Boolean,           // false for news-driven agents
  backtestReliability: "HIGH",       // HIGH | MEDIUM | LOW
  createdAt: Date,
  lastActiveAt: Date,
}
```

---

### `orders` Collection

```javascript
{
  _id: ObjectId,
  orderId: "ORD-20260404-A01-0089",  // date + agentShortId + sequential

  // === AGENT ===
  agentId: String,
  agentName: String,
  agentVersion: Number,

  // === SYMBOL ===
  symbol: String,
  exchange: "NSE",
  companyName: String,
  stockType: String,                 // from instruments.personality.stockType

  // === SETUP SNAPSHOT (immutable at entry) ===
  setup: String,                     // VCP | BREAKOUT | TREND_PULLBACK | etc
  entryDate: Date,
  entryPrice: Number,
  stopLoss: Number,
  target1: Number,
  target2: Number,
  riskReward: Number,
  fitScoreAtEntry: Number,           // stock-strategy fit score
  fitFlags: [String],                // any warnings at entry time

  // === POSITION SIZING ===
  positionSizePct: Number,           // % of ₹10L portfolio
  positionSizeShares: Number,
  capitalAtRisk: Number,             // in ₹

  // === SLIPPAGE MODEL ===
  theoreticalEntryPrice: Number,     // signal price
  effectiveEntryPrice: Number,       // after slippage
  slippageApplied: Number,           // % applied

  // === ENTRY REASONING ===
  entryReasoning: String,            // agent's own words

  // === MARKET CONTEXT AT ENTRY ===
  marketAtEntry: {
    niftyPrice: Number,
    niftyBias: String,
    niftyVs20DMA: Number,
    niftyVs200DMA: Number,
    vix: Number,
    fiiActivity: String,             // BUYING | SELLING | NEUTRAL
    diiActivity: String,
    sectorBias: String,
    isFnoExpiryWeek: Boolean,
    hasEarningsRisk: Boolean,
    earningsRiskDetail: String,
    newsHeadlines: [String],
    nseAnnouncements: [String],
  },

  // === LIVE TRACKING ===
  status: "OPEN",
  // OPEN | TARGET1_HIT | TARGET2_HIT | STOPPED_OUT | EXPIRED | MANUAL_EXIT
  patternValid: true,
  patternInvalidatedAt: null,

  priceSnapshots: [{                 // added nightly by cron
    date: Date,
    price: Number,
    dayChange: Number,
    niftyChange: Number,
  }],

  partialExits: [{
    date: Date,
    price: Number,
    pctOfPosition: Number,
    reason: String,
  }],

  // === EXIT ===
  exitDate: null,
  exitPrice: null,
  exitReason: null,

  // === PERFORMANCE (computed on close) ===
  pnlPct: null,
  pnlAbsolute: null,
  holdingDays: null,
  maxAdverseExcursion: null,         // worst drawdown % during trade
  maxFavorableExcursion: null,       // best point % during trade

  // === POST-MORTEM (Opus-generated on close) ===
  postMortem: {
    verdict: String,                 // WIN | LOSS | BREAKEVEN
    reasons: [String],
    whatWentRight: String,
    whatWentWrong: String,
    whatWasLucky: String,
    strategyLearning: String,        // one concrete note for the agent
    paramSuggestion: {               // one param to tune
      param: String,
      currentValue: Number,
      suggestedValue: Number,
      reasoning: String,
    },
    marketContextAtExit: Object,
    fitScoreRelevance: String,       // did fit score predict this outcome?
    generatedBy: "claude-opus-4-6",
    generatedAt: Date,
    tokensUsed: Number,
  },

  // === SYNTHESIS METADATA ===
  synthesisApproved: Boolean,
  synthesisNotes: String,
  conflictingSignals: [String],      // other agents that disagreed

  // === FLAGS ===
  isHistorical: false,               // true = from backtest, never mix with live
  dataSource: "LIVE",                // LIVE | BACKTEST

  createdAt: Date,
  updatedAt: Date,
}
```

---

### `instruments` Collection (Stock Universe + Personality)

```javascript
{
  _id: ObjectId,
  symbol: String,
  companyName: String,
  isin: String,
  sector: String,
  industry: String,
  marketCap: String,                 // LARGE | MID | SMALL
  indexMembership: [String],         // ["NIFTY50", "NIFTY100", ...]

  personality: {
    // Trend behaviour
    trendStrength: Number,           // ADX average 6 months — 0 to 1
    trendConsistency: Number,        // % time price respects 20 EMA
    meanReversionScore: Number,      // low = trends, high = range-bound

    // Volatility
    avgATRPct: Number,               // avg daily range as % of price
    volatilityRegime: String,        // LOW | MEDIUM | HIGH | ERRATIC
    gapFrequency: Number,            // % days with >1.5% gap open

    // Volume
    avgDailyTurnoverCr: Number,
    volumeConsistency: Number,
    institutionalFootprint: Number,  // 0–1: FII/DII driven vs retail

    // Pattern reliability
    patternClarity: Number,          // do patterns resolve cleanly?
    supportResistanceReliability: Number,

    // Index behaviour
    niftyCorrelation: Number,
    betaToNifty: Number,

    // Fundamental risk
    earningsVolatility: String,      // LOW | MEDIUM | HIGH
    promoterPledgingPct: Number,

    // Classification
    stockType: String,
    // INSTITUTIONAL_TRENDING | RETAIL_VOLATILE | RANGE_BOUND
    // NEWS_DRIVEN | SECTOR_BETA | ILLIQUID

    lastComputedAt: Date,
  },

  // Universe membership (recomputed weekly/daily)
  universeFlags: {
    isNifty50Core: Boolean,
    isNiftyMidcap150: Boolean,
    isSectorLeader: Boolean,         // top 2 in its sector this week
    isHighMomentum: Boolean,         // within 5% of 52w high + rising vol
    isOversold: Boolean,             // RSI < 35 + at major support
  },
}
```

---

### `agent_stock_affinity` Collection

```javascript
{
  _id: ObjectId,
  agentId: String,
  symbol: String,
  trades: Number,
  wins: Number,
  losses: Number,
  winRate: Number,
  avgPnlPct: Number,
  affinity: String,                  // PREFER | NEUTRAL | AVOID
  // AUTO-DERIVED: AVOID if winRate < 0.35 after 3+ trades
  //               PREFER if winRate > 0.65 after 3+ trades
  lastTrade: Date,
  updatedAt: Date,
}
```

---

### `market_patterns` Collection (Shared Learning Pool)

```javascript
{
  _id: ObjectId,
  patternId: String,                 // "earnings_gap_failure"
  pattern: String,
  conditions: String,
  outcome: String,                   // LOSS | WIN
  occurrences: Number,
  agents: [String],                  // which agents experienced this
  winRateInPattern: Number,
  confidence: Number,                // reliable after 10+ occurrences
  learningSummary: String,
  createdAt: Date,
  updatedAt: Date,
}
```

---

### `synthesis_reviews` Collection

```javascript
{
  _id: ObjectId,
  reviewDate: Date,
  reviewType: String,                // DAILY | WEEKLY | MONTHLY

  marketRegime: {
    current: String,
    confidence: Number,
    activeAgents: [String],
    dormantAgents: [String],
    reasoning: String,
  },

  diversityScore: {
    regimeCoverage: Number,
    setupVariety: Number,
    holdingPeriodSpread: Number,
    sectorSpread: Number,
    correlationScore: Number,
    overall: Number,
  },

  agentUpdates: [{
    agentId: String,
    action: String,
    // UPDATED_PARAMS | ADDED_LEARNING_NOTE | UPDATED_STRATEGY
    // PLACED_ON_PROBATION | ELIMINATED | REACTIVATED | FLAGGED_CONVERGENCE
    reason: String,
    details: String,
  }],

  convergenceAlerts: [{
    agents: [String],
    similarity: Number,
    action: String,
  }],

  overallInsights: String,
  tradesApproved: [String],          // order IDs
  tradesRejected: [{ orderId: String, reason: String }],
  generatedBy: String,
  tokensUsed: Number,
  createdAt: Date,
}
```

---

### `earnings_calendar` Collection

```javascript
{
  _id: ObjectId,
  symbol: String,
  eventType: String,                 // RESULTS | BOARD_MEETING | DIVIDEND | SPLIT
  eventDate: Date,
  quarter: String,
  source: String,                    // NSE_API | MONEYCONTROL
  fetchedAt: Date,
}
```

---

### `candle_cache` Collection

```javascript
{
  _id: ObjectId,
  symbol: String,
  timeframe: String,                 // DAILY | WEEKLY
  date: Date,
  open: Number, high: Number, low: Number, close: Number, volume: Number,
  fetchedAt: Date,
  // TTL index on fetchedAt — expire after 7 days for daily, 35 days for weekly
}
```

---

## Data Staleness Strategy

**Critical rule: Not all data is equal. Only store data that ages meaningfully and is expensive to recompute.**

| Data | Staleness Horizon | Risk if Stale | Store? |
|---|---|---|---|
| Live quotes | 15 seconds | Minor | ❌ In-memory only |
| Intraday candles | Per bar (5/15 min) | Medium | ❌ Query fresh always |
| Daily OHLCV | After 4:30 PM IST | High | ✅ candle_cache with 7-day TTL |
| Swing scan candidates | ~24h (pattern can break) | Critical | ✅ orders.patternValid re-evaluated nightly |
| Instruments CSV | Weekly | Low | ✅ Weekly refresh |
| Earnings calendar | Daily | High | ✅ NSE API + Moneycontrol |
| NSE announcements | Real-time | High | ✅ Fetched at 06:00 IST daily |
| Fundamentals (PE, EPS) | Quarterly | Low | ✅ fundamentals_cache |
| Stock personality | Monthly | Low | ✅ Monthly reclassification |
| FII/DII flows | EOD daily | Medium | ✅ market_context_history |
| News headlines | Per scan | Medium | ✅ Stored in order.marketAtEntry |

**What NOT to store in MongoDB:**
- Live quotes — in-memory cache already handles this
- News article full text — ephemeral, external APIs cache externally
- Options chains — changes every minute, massive size, no value
- Intraday candles — query Groww fresh every time

---

## Stock-Strategy Fit System

Every strategy only works on certain stock personalities. Applying VCP to a retail-volatile small cap produces garbage signals. The fit system prevents this.

### Three-Layer Filter

```
Layer 1 — Universe Segmentation (free, instant)
"Is this stock in my fishing pond?"

Layer 2 — Fit Score Algorithm (fast, MongoDB data)
"Does this stock's personality match what my strategy needs?"

Layer 3 — Agent-Stock Affinity (zero cost, lookup)
"Has this specific combination worked historically?"
```

### Stock Universe Segments

```
NIFTY50_CORE         50 stocks — highest liquidity, institutional, clean patterns
                     Best for: VCP, Breakout, Trend Rider, Multi-TF Confluence

NIFTY_MIDCAP150      More volatile, faster moves, retail participation
                     Best for: Small Cap Rocket, Volatility Breakout, Volume Spike

SECTOR_LEADERS       Top 2 stocks per NSE sector — recomputed weekly
                     Best for: Sector Leader, Sector Rotator

HIGH_MOMENTUM        Stocks within 5% of 52w high with rising volume — daily
                     Best for: Breakout Chaser, Post-Earnings Momentum

OVERSOLD_WATCHLIST   RSI < 35 at major support — daily
                     Best for: Oversold Bouncer, Range Trader
```

### Fit Score Thresholds

| Score | Action |
|---|---|
| 0 | Hard disqualified (liquidity, pledging, stockType incompatible) |
| 1–49 | SKIP |
| 50–69 | Marginal — analyse but reduce position size 40% |
| 70–100 | Full analysis + full position size |

Agents learn their own minimum fit score from real outcomes and update `strategy.params.minFitScore` automatically.

### Stock Types

| Type | Characteristics | Good For |
|---|---|---|
| INSTITUTIONAL_TRENDING | High FII footprint, clean trends, ADX > 25 | VCP, Trend Rider, Breakout |
| RETAIL_VOLATILE | Low turnover, erratic moves, stop hunts | Avoid for most strategies |
| RANGE_BOUND | Low ADX, bounces between support/resistance | Range Trader |
| NEWS_DRIVEN | Frequent gaps on announcements | News Catalyst, ORB |
| SECTOR_BETA | Moves mostly with its sector index | Sector Leader, Rotator |
| ILLIQUID | < ₹5Cr daily turnover | Hard filter — never trade |

---

## Daily Cron Schedule

```javascript
// All times IST
// File: src/cron/dailyRunner.js

'06:00' → fetchMarketContext()
          // Nifty price, VIX, sector indices, FII/DII
          // NSE announcements for all watchlist stocks
          // Google News RSS for all watchlist stocks

'06:30' → refreshEarningsGuard()
          // NSE event calendar
          // Flag stocks with events in next 10 days

'09:30' → runSynthesisAgentMorning()
          // Opus detects regime
          // Activates agents
          // Sets max positions

'09:45' → runSubAgentsParallel()
          // All active agents scan their universes
          // Batch API for cost saving

'10:15' → runSynthesisAgentReview()
          // Opus reviews all signals
          // Approves / rejects
          // Creates order records

'16:15' → runEODPriceCheck()
          // Fetch closing prices
          // Check stop/target conditions
          // Update patternValid
          // Save priceSnapshots

'17:00' → runPostMortems()
          // Opus generates post-mortems for closed trades
          // Writes learningNotes to agents

'17:30 (Fri)' → runWeeklySynthesisReview()
                // Full agent performance review
                // Probation / elimination decisions
                // Strategy rewrites if threshold met

'00:00 (1st Sun)' → reclassifyStockPersonalities()
                    // Recompute personality metrics
                    // Update universe flags
```

---

## Order Lifecycle State Machine

```
OPEN
  │
  ├──► TARGET1_HIT     (price ≥ target1 at EOD check)
  │      └──► TARGET2_HIT   (price ≥ target2 subsequently)
  │
  ├──► STOPPED_OUT     (price ≤ stopLoss at EOD check)
  │
  ├──► EXPIRED         (patternValid → false, cron marks expired)
  │                    Happens when stock drops through consolidation low
  │
  └──► MANUAL_EXIT     (future: user can force-close a trade)

All terminal states trigger post-mortem generation.
```

**Pattern Invalidation Logic:**

A VCP setup detected today can be invalidated tomorrow if the stock gaps down through the consolidation range. `patternValid` is re-evaluated every night at 16:15 by re-running the setup classifier on updated candles. If the setup condition no longer holds → `patternValid = false` → `status = EXPIRED` → post-mortem generated.

---

## Learning Loop Design

Three mechanisms layered — each operates at different timescales.

### Layer 1 — Learning Notes (every trade)
- Opus writes one concrete `learningNote` for every closed trade
- Stored in `agent.strategy.learningNotes[]`
- **Max 10 notes, FIFO ring buffer** — oldest note is dropped when 11th is added
- These are qualitative observations fed into the agent's next prompt

### Layer 2 — Numeric Param Tuning (weekly)
- Every Friday, compare last 20 trades' conditions against outcomes
- If pattern is clear: nudge one param by ±10%
- Example: "7/12 losses had VIX > 17 → lower `maxVix` from 20 to 17"
- Encoded as a specific JSON suggestion in the weekly review output

### Layer 3 — Strategy Rewrite (threshold-gated)
- Opus rewrites the agent's strategy document only when:
  - `totalTrades >= 25` AND
  - `profitFactor < 1.2` for 3 consecutive weekly reviews
- Strategy rewrite increments `agent.version`
- Previous strategy saved to `agent.strategyHistory[]`

### Learning Thresholds — Hard Floors

```
learningNote added:      → every closed trade (always, no minimum)
param micro-adjustment:  → 10+ trades, clear directional pattern
strategy rewrite:        → 25+ trades AND profitFactor < 1.2 for 3 weeks
probation:               → 40+ trades AND profitFactor < 1.0
elimination:             → 60+ trades AND profitFactor < 0.9
                           (agent archived, never deleted — its data trains future agents)
```

**Never trigger strategy rewrites on fewer than 25 trades. Small samples produce noise-driven "learnings" that make the agent worse, not better.**

### Shared Learning Pool
Cross-agent knowledge base for universal patterns. When any agent loses in a pattern for the 3rd time, it is written to `market_patterns` collection. All other agents gain access to this learning without needing to experience it themselves. Effectively multiplies sample size by the number of agents that faced similar conditions.

---

## Agent Convergence Prevention

The biggest long-term risk: all 20 agents learn the same lessons → they converge into one strategy → portfolio loses diversification → one bad market move wipes all open positions simultaneously.

### Four Tactics

**Tactic 1 — Constitutional Constraints**
Each agent has `constitution.inviolableRules[]` that Opus cannot modify during strategy rewrites. These lock in the agent's core character permanently.

**Tactic 2 — Adversarial Agent Pairs**
Intentionally opposite agents are paired. When their learning notes reach >80% cosine similarity, synthesis flags a convergence alert and forces a divergence review.

| Agent | Pair |
|---|---|
| Breakout Chaser (buys new highs) | Contrarian Fader (sells new highs) |
| Trend Rider (buys 20 EMA bounces) | Range Trader (fades at resistance) |
| VCP Hunter (low vol entries) | Volatility Breakout (high ATR entries) |

**Tactic 3 — Diversity Score in Synthesis**
Synthesis optimises for diversity alongside profit potential. Portfolio-level metrics:
- Regime coverage (all 3 regimes represented in open trades?)
- Setup variety (at least 3 distinct setup types?)
- Sector spread (no more than 2 open trades in same sector)
- Holding period spread (mix of short and medium term)

**Tactic 4 — Regime Quarantine for Learning**
Bullish agents only see bullish-market post-mortems. If the market is bullish for 3 months, bearish agents receive **zero learning updates** — they stay frozen at their original strategy. This preserves their bear market specialisation even when it appears inefficient short-term.

---

## Backtesting

### What Backtesting Solves
- **Cold-start problem:** Each agent gets 30–80 simulated trades before day one
- **Strategy viability filter:** Kill strategies with <45% win rate before wasting live months
- **Param calibration:** Find starting numeric params on real historical data

### What Backtesting Cannot Solve

| Limitation | Impact | Mitigation |
|---|---|---|
| Look-ahead bias | Inflated win rates | Strict point-in-time calculations only |
| Execution fantasy | 2–4% better than reality | Apply slippage model (see below) |
| Survivorship bias | 8–15% inflated win rates | Document as known limitation, apply haircut |
| Missing news context | News-driven agents misrepresented | Mark agents LOW backtestability |
| Reconstructed regime labels | Regime-conditional errors | Pre-compute `historical_regimes` collection |

### Slippage Model (Applied to ALL P&L)

```javascript
const slippage = {
  LARGE:  0.002,   // 0.2% — Nifty 50 stocks
  MID:    0.005,   // 0.5%
  SMALL:  0.012,   // 1.2%
}

effectiveEntryPrice = signalPrice * (1 + slippage[capCategory]);
effectiveStopPrice  = stopLoss   * (1 - slippage[capCategory]);
```

Apply to both live and backtest trades from day one. Never show unslipped P&L.

### Backtestability Classification

| Backtest Reliability | Agent Types |
|---|---|
| HIGH — backtest meaningful | VCP, Breakout, Trend Rider, Sector Leader, Range Trader |
| MEDIUM — partially reliable | Volume Spike, Volatility Breakout, Multi-TF Confluence |
| LOW — backtest misleading | News Catalyst, Post-Earnings, Contrarian Fader, ORB Player |

**Do not eliminate LOW-reliability agents based on backtest performance. Give them a live trial instead.**

### The Haircut Rule
A strategy needs to look good in backtest AND make conceptual sense to get a live trial. Apply a mandatory 40% haircut to all backtest win rates when making decisions. A 65% backtest win rate is treated as ~39% for decision purposes.

### Survivorship Bias Caveat
Your Nifty 50 watchlist contains today's constituents. Stocks removed from the index (because they underperformed) are excluded from backtests. This makes every strategy look better than it truly was. Document this explicitly in backtest results and never present backtest numbers without this caveat attached.

---

## Data Pipeline — Indian Market Sources

### Layer 1 — NSE Direct (Free, Authoritative)

```
NSE Announcements (real-time):
GET https://www.nseindia.com/api/corporate-announcements?index=equities&symbol={SYMBOL}
→ Board meetings, results dates, insider trading, pledging changes

NSE Event Calendar (earnings):
GET https://www.nseindia.com/api/event-calendar

NSE Corporate Actions:
GET https://www.nseindia.com/api/corporates-corporateActions?index=equities&symbol={SYMBOL}

NSE FII/DII:
GET https://www.nseindia.com/api/fiidiiTradeReact

NSE Sector Indices:
GET https://www.nseindia.com/api/allIndices
→ NIFTYIT, NIFTYBANK, NIFTYAUTO, NIFTYPHARMA, etc.
```

NSE requires a session cookie (same pattern as existing Groww crumb handling — already solved in stocker-app).

### Layer 2 — Google News RSS (Free, Good Indian Coverage)

```
https://news.google.com/rss/search?q={SYMBOL}+NSE&hl=en-IN&gl=IN&ceid=IN:en
```
No API key required. Returns last 10 articles per symbol. Parse with `xml2js`. **Store headlines at scan time** — post-mortems need the news from the trade date, not today's news.

### Layer 3 — Screener.in (Fundamentals, Scraping)
Quarterly results, shareholding patterns, promoter pledging. Scrapeable with Cheerio. Cache quarterly data per symbol. Refresh after results season (Jan, Apr, Jul, Oct).

### Earnings Guard

```javascript
async function hasEarningsRisk(symbol, entryDate) {
  const events = await EarningsCalendar.find({ symbol });
  const dangerWindow = events.filter(e => {
    const daysAway = daysBetween(entryDate, e.eventDate);
    return daysAway >= -2 && daysAway <= 10;
  });
  return {
    hasRisk: dangerWindow.length > 0,
    detail: dangerWindow.map(e => `${e.eventType} on ${e.eventDate}`).join(', ')
  };
}
```

Any signal on a stock with events in the danger window is automatically flagged for synthesis review. Synthesis sees the warning and decides consciously — not in ignorance.

---

## API Cost Model

### Pricing (as of April 2026)
- **Sonnet 4.6:** $3.00 input / $15.00 output per million tokens
- **Opus 4.6:** $5.00 input / $25.00 output per million tokens
- **Batch API:** 50% off all models (async, up to 24h)
- **Prompt caching:** 90% off repeated content after 2nd request

### 5-Agent Daily Cost Breakdown

| Component | Model | Input | Output | Cost |
|---|---|---|---|---|
| 5 sub-agents | Sonnet | 72,750 | 7,500 | $0.33 |
| Morning regime | Opus | 3,000 | 1,000 | $0.04 |
| Signal review | Opus | 8,000 | 1,500 | $0.08 |
| Post-mortems (avg 1/day) | Opus | 4,000 | 1,500 | $0.06 |
| Weekly review (daily share) | Opus | 2,150 | 430 | $0.02 |
| **Total** | | | | **$0.53/day** |

### With Optimisations

| Scenario | Daily | Monthly (22 days) |
|---|---|---|
| No optimisation | $0.53 | $11.66 |
| Prompt caching only | $0.47 | $10.34 |
| Batch API for sub-agents + post-mortems | $0.33 | $7.26 |
| **Both combined** | **$0.27** | **$5.94** |

### Full System Monthly Cost (5 agents)

| Item | Cost |
|---|---|
| Claude API (optimised) | ~$6 |
| MongoDB Atlas (M10 shared) | ~$9 |
| Hosting (Railway / DigitalOcean) | ~$7 |
| **Total** | **~$22/month (~₹1,850)** |

Scaling to 20 agents roughly triples API cost → ~$45–50/month total.

### Cost Optimisation Implementation
1. Cache system prompts + strategy documents (static per agent per day)
2. Batch sub-agent calls (results not needed for 30 min, well within batch window)
3. Batch post-mortems (run at 17:00 IST, no urgency)
4. Do NOT batch synthesis regime call or signal review (time-sensitive)

---

## Architectural Risks

| Risk | Severity | Mitigation |
|---|---|---|
| Pattern invalidation latency | Medium | Daily cron re-validates all WATCHING trades nightly. Accept that intraday breaks aren't caught. |
| Agent convergence | High | Constitutional constraints + adversarial pairs + diversity score + regime quarantine |
| Small sample overfitting | High | Hard floors: no strategy rewrites before 25 trades, no elimination before 60 |
| API rate limits (Groww) | Medium | 5 agents × 25 stocks = 125 candle fetches. Well within 5000/day. Add 100ms delay between batches + circuit breaker |
| MongoDB as single point of failure | Medium | DB down → scans still run, results just not persisted. Never block UI on DB availability |
| Scan deduplication | Low | Unique index on (agentId, symbol, status='OPEN', entryDate::date) |
| Survivorship bias in learning | Medium | Document explicitly, apply 40% haircut to backtest metrics |
| Backtesting look-ahead bias | High | All calculations strictly point-in-time. Unit test with known future-data scenarios |
| News context gaps | Medium | 3-layer data stack. Accept that some post-mortems will be less rich. Never eliminate agent based on quality of news context alone |
| Runaway cron loop | Medium | Add circuit breaker: if Groww calls exceed 500 in one hour, pause all crons and alert |
| Data quality → wrong attribution | High | Build data pipeline and verify manually for 2 weeks before enabling AI layer |
| Post-mortem overconfidence | Medium | Opus prompt must include: "State confidence level for each reason. If news context is missing, say so explicitly." |

---

## Document Map — Phase Files

| File | Content | Estimated Dev Time |
|---|---|---|
| `PHASE-1-foundation.md` | MongoDB setup, all schemas, 5 agent seeds, CRUD API, dashboard skeleton | 1–2 weeks |
| `PHASE-2-data-pipeline.md` | NSE data sources, Google News, earnings guard, stock personality classifier, EOD cron | 1–2 weeks |
| `PHASE-3-agent-intelligence.md` | Claude API integration, synthesis agent, sub-agents, signal approval, prompt templates | 2–3 weeks |
| `PHASE-4-learning-system.md` | Post-mortems, learning notes, param tuning, convergence detection, probation/elimination | 2–3 weeks |
| `PHASE-5-dashboard.md` | Agent leaderboard, individual pages, post-mortem feed, performance analytics | 2–3 weeks |
| `PHASE-6-hardening.md` | Backtesting runner, scale to 20 agents, WebSocket, Telegram alerts, A/B variants | 3–4 weeks |

**Total realistic timeline: 4–6 months to full system**

**Recommended approach with Claude Code:**
- One phase at a time
- Each phase file contains exact file paths, function signatures, and test scenarios
- Never start a new phase before the previous phase's core functionality is tested

---

*This document is the single source of truth for the Stocker multi-agent system. All phase files derive from this master.*
