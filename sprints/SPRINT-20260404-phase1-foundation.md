---
SPRINT CONTRACT — Phase 1 Foundation (MongoDB, Models, Seeds, CRUD API) — 2026-04-04
Status: DRAFT

## What We Are Building

The data layer and API skeleton for Stocker: MongoDB connection, Mongoose models (Agent, Order, AgentSignal, SynthesisReview, DailyRunState, CandleCache), slippage utility, order ID generator, CRUD routes for agents and orders, and a seed script that inserts 5 starter agents. No AI, no cron jobs, no React changes -- just the backend foundation that everything else builds on.

## Acceptance Criteria

1. `npm run dev:server` starts without errors and connects to MongoDB (logs `[DB] MongoDB connected`).
2. `GET /api/agents` returns `{ agents: [], count: 0 }` on a fresh database.
3. Running `npx tsx src/seeds/seedAgents.ts` inserts exactly 5 agents (agent_01, agent_02, agent_06, agent_07, agent_11). Running it again inserts zero (idempotent).
4. `GET /api/agents` returns all 5 agents. Response includes `agentId`, `name`, `status`, `marketRegime`, `performance` fields. Does NOT include `strategyHistory` or `strategy.learningNotes`.
5. `GET /api/agents/agent_01_vcp` returns the full agent document including `strategyHistory` and `strategy.learningNotes`.
6. `GET /api/agents/nonexistent` returns `404` with `{ error: "Agent not found" }`.
7. `PATCH /api/agents/agent_01_vcp/status` with `{ "status": "PROBATION", "reason": "test" }` updates the agent. Response shows `status: "PROBATION"`, `probationReason: "test"`, and `probationStarted` is a valid date.
8. `PATCH /api/agents/agent_01_vcp/status` with `{ "status": "INVALID" }` returns `400` with `{ error: "Invalid status" }`.
9. `POST /api/orders` with valid body creates an order. The response includes `orderId` matching pattern `ORD-YYYYMMDD-XXXXXX-NNNN`, `effectiveEntryPrice` that is exactly `entryPrice * 1.0005` (5 basis points slippage), and `slippageApplied: 0.0005`.
10. `GET /api/orders` returns orders with `isHistorical: false` filter applied by default.
11. `GET /api/orders?status=OPEN` filters correctly.
12. `GET /api/orders/:orderId` returns a single order. Unknown orderId returns 404.
13. `PATCH /api/orders/:orderId` with `{ "status": "TARGET1_HIT", "exitPrice": 150 }` computes `pnlPct`, `pnlAbsolute`, and `holdingDays` correctly. P&L uses `effectiveEntryPrice`, not raw `entryPrice`.
14. `GET /api/orders/stats/summary` returns aggregate stats with `profitFactor` computed as `grossWins / Math.abs(grossLosses)`.
15. Duplicate open order for same agent+symbol+day returns `409`.
16. Agent model `strategy.params` is a Mongoose `Map`. All seed data uses `new Map()` entries. Reading uses `.get()`, writing uses `.set()`.
17. `AgentSignal`, `SynthesisReview`, and `DailyRunState` models exist and can be imported without error. They are minimal placeholder schemas for Phase 2.
18. `CandleCache` model has a TTL index on `fetchedAt` with `expireAfterSeconds: 604800`.
19. `slippage.ts` uses a flat 5 basis points (0.0005) for all stocks -- not variable by market cap. This matches MASTER.md.
20. All new files are TypeScript `.ts` files, not `.js`.
21. No new React/frontend code in this sprint.

## Technical Approach

### Files to Create

All paths relative to `stocker-app/`:

```
src/models/Agent.ts
src/models/Order.ts
src/models/AgentSignal.ts
src/models/SynthesisReview.ts
src/models/DailyRunState.ts
src/models/CandleCache.ts
src/routes/agents.ts
src/routes/orders.ts
src/lib/db.ts
src/lib/slippage.ts
src/lib/orderId.ts
src/seeds/seedAgents.ts
```

### Files to Modify

```
server/index.ts          — import db.ts, mount /api/agents and /api/orders routes
server/tsconfig.json     — add ../src to include paths so server can import from src/
```

### New Dependencies

```bash
npm install mongoose dayjs express
npm install --save-dev @types/express
```

Notes:
- `mongoose` 6+ ships its own types -- do NOT install `@types/mongoose`.
- `express` is needed because the current server uses raw `http.createServer`. The routes use Express Router. We add Express as a layer alongside the existing raw HTTP server.
- `dayjs` for date formatting in orderId generator.
- `node-cron` is NOT needed in Phase 1 (no cron jobs yet).

### MongoDB Schema Changes

Six new collections: `agents`, `orders`, `agent_signals`, `synthesis_reviews`, `daily_run_states`, `candle_caches`.

### New Cron Jobs

None in Phase 1.

### New API Routes

| Method | Path | Description |
|--------|------|-------------|
| GET | /api/agents | List all agents (optional `?status=` filter) |
| GET | /api/agents/:agentId | Single agent full detail |
| PATCH | /api/agents/:agentId/status | Update agent status |
| GET | /api/agents/:agentId/performance | Agent performance + recent trades |
| GET | /api/orders | List orders (filters: status, agentId, symbol) |
| GET | /api/orders/stats/summary | Aggregate performance stats |
| GET | /api/orders/:orderId | Single order detail |
| POST | /api/orders | Create order (manual, for testing) |
| PATCH | /api/orders/:orderId | Update order (exit, status change) |

---

## Full TypeScript Source

### `src/lib/db.ts`

```typescript
import mongoose from 'mongoose';

let isConnected = false;

export async function connectDB(): Promise<void> {
  if (isConnected) return;

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('[DB] MONGODB_URI not set — skipping connection');
    return;
  }

  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 5000,
    });
    isConnected = true;
    console.log('[DB] MongoDB connected');
  } catch (err) {
    console.error('[DB] Connection failed:', (err as Error).message);
    isConnected = false;
  }
}

export function getIsConnected(): boolean {
  return isConnected;
}

// Graceful reconnect on disconnect
mongoose.connection.on('disconnected', () => {
  console.warn('[DB] MongoDB disconnected — will retry in 5s');
  isConnected = false;
  setTimeout(() => { connectDB(); }, 5000);
});
```

---

### `src/lib/slippage.ts`

```typescript
/**
 * Slippage utility.
 *
 * MASTER.md mandates: flat 5 basis points (0.05%) for all stocks.
 * Always call applySlippage() before creating an Order document.
 * Always use effectiveEntryPrice for P&L — never raw entryPrice.
 */

const DEFAULT_SLIPPAGE_BPS = 5;

function getSlippageRate(): number {
  const envBps = process.env.SLIPPAGE_BPS;
  const bps = envBps ? parseInt(envBps, 10) : DEFAULT_SLIPPAGE_BPS;
  return bps / 10000; // 5 bps = 0.0005
}

export interface SlippageResult {
  effectiveEntryPrice: number;
  slippageApplied: number;
}

/**
 * Apply slippage to an entry price.
 * direction: 'BUY' adds slippage (worse fill), 'SELL' subtracts.
 */
export function applySlippage(
  entryPrice: number,
  direction: 'BUY' | 'SELL' = 'BUY'
): SlippageResult {
  const rate = getSlippageRate();
  const multiplier = direction === 'BUY' ? 1 + rate : 1 - rate;
  return {
    effectiveEntryPrice: parseFloat((entryPrice * multiplier).toFixed(2)),
    slippageApplied: rate,
  };
}

/**
 * Compute P&L percentage using effective entry price.
 * Exit also incurs slippage (selling at a worse price).
 */
export function computePnl(
  effectiveEntry: number,
  exitPrice: number
): { effectiveExit: number; pnlPct: number } {
  const rate = getSlippageRate();
  const effectiveExit = parseFloat((exitPrice * (1 - rate)).toFixed(2));
  const pnlPct = ((effectiveExit - effectiveEntry) / effectiveEntry) * 100;
  return { effectiveExit, pnlPct };
}
```

---

### `src/lib/orderId.ts`

```typescript
import dayjs from 'dayjs';

// In-memory counter per day — resets when the date changes.
const counters: Record<string, number> = {};

export function generateOrderId(agentId: string): string {
  const dateStr = dayjs().format('YYYYMMDD');
  const shortAgent = agentId
    .split('_')
    .slice(0, 2)
    .join('')
    .toUpperCase()
    .slice(0, 6);

  if (!counters[dateStr]) {
    // Clear previous days to avoid memory leak
    for (const key of Object.keys(counters)) {
      if (key !== dateStr) delete counters[key];
    }
    counters[dateStr] = 0;
  }
  counters[dateStr]++;

  const seq = String(counters[dateStr]).padStart(4, '0');
  return `ORD-${dateStr}-${shortAgent}-${seq}`;
}
```

---

### `src/models/Agent.ts`

```typescript
import mongoose, { Schema, Document, Types } from 'mongoose';

// --- Sub-schemas ---

const strategyHistorySchema = new Schema(
  {
    version: { type: Number },
    updatedAt: { type: Date },
    reason: { type: String },
    changesSummary: { type: String },
    performanceBefore: {
      winRate: { type: Number },
      profitFactor: { type: Number },
    },
  },
  { _id: false }
);

const regimeStatsSchema = new Schema(
  {
    trades: { type: Number, default: 0 },
    winRate: { type: Number, default: 0 },
    profitFactor: { type: Number, default: 0 },
  },
  { _id: false }
);

const fitScoreStatsSchema = new Schema(
  {
    trades: { type: Number, default: 0 },
    winRate: { type: Number, default: 0 },
  },
  { _id: false }
);

// --- Main Agent schema ---

export interface IAgent extends Document {
  agentId: string;
  name: string;
  version: number;
  marketRegime: 'BULLISH' | 'BEARISH' | 'VOLATILE' | 'ALL';
  holdingDays: { min: number; max: number };
  strategy: {
    description: string;
    params: Types.Map<unknown>;
    learningNotes: string[];
    avoidConditions: string[];
    activationConditions: string;
  };
  constitution: {
    coreIdentity: string;
    inviolableRules: string[];
  };
  stockRequirements: {
    minLiquidityTurnoverCr: number;
    preferredStockTypes: string[];
    avoidStockTypes: string[];
    volatilityRange: { minATRPct: number; maxATRPct: number };
    minPatternClarity: number;
    maxGapFrequency: number;
    maxPromoterPledging: number;
    requiresHighInstitutional: boolean;
    requiresCleanTrend: boolean;
  };
  scanUniverse: string[];
  performance: {
    totalTrades: number;
    wins: number;
    losses: number;
    breakevens: number;
    winRate: number;
    avgWinPct: number;
    avgLossPct: number;
    profitFactor: number;
    avgHoldingDays: number;
    maxConsecutiveLosses: number;
    maxConsecutiveWins: number;
    maxDrawdown: number;
    byRegime: {
      BULLISH: { trades: number; winRate: number; profitFactor: number };
      BEARISH: { trades: number; winRate: number; profitFactor: number };
      VOLATILE: { trades: number; winRate: number; profitFactor: number };
    };
    byFitScore: {
      high: { trades: number; winRate: number };
      medium: { trades: number; winRate: number };
      low: { trades: number; winRate: number };
    };
  };
  status: 'ACTIVE' | 'PROBATION' | 'ELIMINATED' | 'DORMANT';
  probationReason?: string;
  probationStarted?: Date;
  eliminatedAt?: Date;
  eliminationReason?: string;
  strategyHistory: Array<{
    version: number;
    updatedAt: Date;
    reason: string;
    changesSummary: string;
    performanceBefore: { winRate: number; profitFactor: number };
  }>;
  isBacktestable: boolean;
  backtestReliability: 'HIGH' | 'MEDIUM' | 'LOW';
  createdAt: Date;
  lastActiveAt?: Date;
}

const agentSchema = new Schema<IAgent>({
  agentId: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  version: { type: Number, default: 1 },
  marketRegime: {
    type: String,
    enum: ['BULLISH', 'BEARISH', 'VOLATILE', 'ALL'],
  },
  holdingDays: {
    min: { type: Number },
    max: { type: Number },
  },

  strategy: {
    description: { type: String },
    // CRITICAL: This is a Mongoose Map. Use .get() / .set() — never dot notation.
    params: { type: Map, of: Schema.Types.Mixed },
    learningNotes: { type: [String], default: [] }, // max 10 — FIFO enforced in code
    avoidConditions: { type: [String], default: [] },
    activationConditions: { type: String },
  },

  constitution: {
    coreIdentity: { type: String },
    inviolableRules: { type: [String], default: [] },
  },

  stockRequirements: {
    minLiquidityTurnoverCr: { type: Number, default: 25 },
    preferredStockTypes: { type: [String], default: [] },
    avoidStockTypes: { type: [String], default: [] },
    volatilityRange: {
      minATRPct: { type: Number },
      maxATRPct: { type: Number },
    },
    minPatternClarity: { type: Number },
    maxGapFrequency: { type: Number },
    maxPromoterPledging: { type: Number },
    requiresHighInstitutional: { type: Boolean },
    requiresCleanTrend: { type: Boolean },
  },

  scanUniverse: { type: [String], default: [] },

  performance: {
    totalTrades: { type: Number, default: 0 },
    wins: { type: Number, default: 0 },
    losses: { type: Number, default: 0 },
    breakevens: { type: Number, default: 0 },
    winRate: { type: Number, default: 0 },
    avgWinPct: { type: Number, default: 0 },
    avgLossPct: { type: Number, default: 0 },
    profitFactor: { type: Number, default: 0 },
    avgHoldingDays: { type: Number, default: 0 },
    maxConsecutiveLosses: { type: Number, default: 0 },
    maxConsecutiveWins: { type: Number, default: 0 },
    maxDrawdown: { type: Number, default: 0 },
    byRegime: {
      BULLISH: { type: regimeStatsSchema, default: () => ({}) },
      BEARISH: { type: regimeStatsSchema, default: () => ({}) },
      VOLATILE: { type: regimeStatsSchema, default: () => ({}) },
    },
    byFitScore: {
      high: { type: fitScoreStatsSchema, default: () => ({}) },
      medium: { type: fitScoreStatsSchema, default: () => ({}) },
      low: { type: fitScoreStatsSchema, default: () => ({}) },
    },
  },

  status: {
    type: String,
    enum: ['ACTIVE', 'PROBATION', 'ELIMINATED', 'DORMANT'],
    default: 'ACTIVE',
  },
  probationReason: { type: String },
  probationStarted: { type: Date },
  eliminatedAt: { type: Date },
  eliminationReason: { type: String },

  strategyHistory: { type: [strategyHistorySchema], default: [] },

  isBacktestable: { type: Boolean, default: true },
  backtestReliability: {
    type: String,
    enum: ['HIGH', 'MEDIUM', 'LOW'],
    default: 'HIGH',
  },

  createdAt: { type: Date, default: Date.now },
  lastActiveAt: { type: Date },
});

export const Agent = mongoose.model<IAgent>('Agent', agentSchema);
```

---

### `src/models/Order.ts`

```typescript
import mongoose, { Schema, Document } from 'mongoose';

const priceSnapshotSchema = new Schema(
  {
    date: { type: Date },
    price: { type: Number },
    dayChange: { type: Number },
    niftyChange: { type: Number },
  },
  { _id: false }
);

const partialExitSchema = new Schema(
  {
    date: { type: Date },
    price: { type: Number },
    pctOfPosition: { type: Number },
    reason: { type: String },
  },
  { _id: false }
);

export interface IOrder extends Document {
  orderId: string;
  agentId: string;
  agentName?: string;
  agentVersion?: number;
  symbol: string;
  exchange: string;
  companyName?: string;
  stockType?: string;
  setup?: string;
  entryDate: Date;
  entryPrice?: number;
  stopLoss?: number;
  target1?: number;
  target2?: number;
  riskReward?: number;
  fitScoreAtEntry?: number;
  fitFlags?: string[];
  positionSizePct?: number;
  positionSizeShares?: number;
  capitalAtRisk?: number;
  theoreticalEntryPrice?: number;
  effectiveEntryPrice?: number;
  slippageApplied?: number;
  entryReasoning?: string;
  marketAtEntry?: {
    niftyPrice?: number;
    niftyBias?: string;
    niftyVs20DMA?: number;
    niftyVs200DMA?: number;
    vix?: number;
    fiiActivity?: string;
    diiActivity?: string;
    sectorBias?: string;
    isFnoExpiryWeek?: boolean;
    hasEarningsRisk?: boolean;
    earningsRiskDetail?: string;
    newsHeadlines?: string[];
    nseAnnouncements?: string[];
  };
  status: 'OPEN' | 'TARGET1_HIT' | 'TARGET2_HIT' | 'STOPPED_OUT' | 'EXPIRED' | 'MANUAL_EXIT';
  patternValid?: boolean;
  patternInvalidatedAt?: Date;
  priceSnapshots?: Array<{ date: Date; price: number; dayChange: number; niftyChange: number }>;
  partialExits?: Array<{ date: Date; price: number; pctOfPosition: number; reason: string }>;
  exitDate?: Date;
  exitPrice?: number;
  exitReason?: string;
  pnlPct?: number;
  pnlAbsolute?: number;
  holdingDays?: number;
  maxAdverseExcursion?: number;
  maxFavorableExcursion?: number;
  postMortem?: {
    verdict?: string;
    reasons?: string[];
    whatWentRight?: string;
    whatWentWrong?: string;
    whatWasLucky?: string;
    strategyLearning?: string;
    paramSuggestion?: {
      param?: string;
      currentValue?: number;
      suggestedValue?: number;
      reasoning?: string;
    };
    fitScoreRelevance?: string;
    generatedBy?: string;
    generatedAt?: Date;
    tokensUsed?: number;
  };
  synthesisApproved?: boolean;
  synthesisNotes?: string;
  conflictingSignals?: string[];
  isHistorical: boolean;
  dataSource: 'LIVE' | 'BACKTEST';
  createdAt: Date;
  updatedAt: Date;
}

const orderSchema = new Schema<IOrder>({
  orderId: { type: String, required: true, unique: true },

  // Agent
  agentId: { type: String, required: true, index: true },
  agentName: { type: String },
  agentVersion: { type: Number },

  // Symbol
  symbol: { type: String, required: true, index: true },
  exchange: { type: String, default: 'NSE' },
  companyName: { type: String },
  stockType: { type: String },

  // Setup
  setup: { type: String },
  entryDate: { type: Date, required: true },
  entryPrice: { type: Number },
  stopLoss: { type: Number },
  target1: { type: Number },
  target2: { type: Number },
  riskReward: { type: Number },
  fitScoreAtEntry: { type: Number },
  fitFlags: { type: [String], default: [] },

  // Position sizing
  positionSizePct: { type: Number },
  positionSizeShares: { type: Number },
  capitalAtRisk: { type: Number },

  // Slippage
  theoreticalEntryPrice: { type: Number },
  effectiveEntryPrice: { type: Number },
  slippageApplied: { type: Number },

  // Entry reasoning
  entryReasoning: { type: String },

  // Market context at entry
  marketAtEntry: {
    niftyPrice: { type: Number },
    niftyBias: { type: String },
    niftyVs20DMA: { type: Number },
    niftyVs200DMA: { type: Number },
    vix: { type: Number },
    fiiActivity: { type: String },
    diiActivity: { type: String },
    sectorBias: { type: String },
    isFnoExpiryWeek: { type: Boolean },
    hasEarningsRisk: { type: Boolean },
    earningsRiskDetail: { type: String },
    newsHeadlines: { type: [String], default: [] },
    nseAnnouncements: { type: [String], default: [] },
  },

  // Live tracking
  status: {
    type: String,
    enum: ['OPEN', 'TARGET1_HIT', 'TARGET2_HIT', 'STOPPED_OUT', 'EXPIRED', 'MANUAL_EXIT'],
    default: 'OPEN',
    index: true,
  },
  patternValid: { type: Boolean, default: true },
  patternInvalidatedAt: { type: Date },

  priceSnapshots: { type: [priceSnapshotSchema], default: [] },
  partialExits: { type: [partialExitSchema], default: [] },

  // Exit
  exitDate: { type: Date },
  exitPrice: { type: Number },
  exitReason: { type: String },

  // Performance (computed on close)
  pnlPct: { type: Number },
  pnlAbsolute: { type: Number },
  holdingDays: { type: Number },
  maxAdverseExcursion: { type: Number },
  maxFavorableExcursion: { type: Number },

  // Post-mortem
  postMortem: {
    verdict: { type: String },
    reasons: { type: [String], default: [] },
    whatWentRight: { type: String },
    whatWentWrong: { type: String },
    whatWasLucky: { type: String },
    strategyLearning: { type: String },
    paramSuggestion: {
      param: { type: String },
      currentValue: { type: Number },
      suggestedValue: { type: Number },
      reasoning: { type: String },
    },
    fitScoreRelevance: { type: String },
    generatedBy: { type: String },
    generatedAt: { type: Date },
    tokensUsed: { type: Number },
  },

  // Synthesis metadata
  synthesisApproved: { type: Boolean, default: false },
  synthesisNotes: { type: String },
  conflictingSignals: { type: [String], default: [] },

  // Flags — CRITICAL: always filter on isHistorical. Never mix live and backtest.
  isHistorical: { type: Boolean, default: false },
  dataSource: { type: String, enum: ['LIVE', 'BACKTEST'], default: 'LIVE' },

  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

// Compound index prevents duplicate OPEN orders for same agent+symbol on same day
orderSchema.index(
  { agentId: 1, symbol: 1, status: 1, entryDate: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'OPEN' },
    name: 'unique_open_order_per_agent_symbol_day',
  }
);

// Performance queries
orderSchema.index({ status: 1, exitDate: -1 });
orderSchema.index({ agentId: 1, status: 1 });
orderSchema.index({ isHistorical: 1, dataSource: 1 });

orderSchema.pre('save', function (next) {
  this.updatedAt = new Date();
  next();
});

export const Order = mongoose.model<IOrder>('Order', orderSchema);
```

---

### `src/models/AgentSignal.ts`

```typescript
import mongoose, { Schema, Document } from 'mongoose';

/**
 * Minimal placeholder for Phase 1.
 * Full schema with signal fields, approval status, and rejection reasons
 * will be implemented in Phase 2 when the AI pipeline is built.
 */

export interface IAgentSignal extends Document {
  agentId: string;
  todayKey: string; // YYYY-MM-DD
  symbol: string;
  direction: 'BUY' | 'SELL' | 'HOLD';
  confidence: number;
  approved: boolean;
  rejectionReason?: string;
  rawOutput?: string;
  createdAt: Date;
}

const agentSignalSchema = new Schema<IAgentSignal>({
  agentId: { type: String, required: true, index: true },
  todayKey: { type: String, required: true, index: true },
  symbol: { type: String, required: true },
  direction: { type: String, enum: ['BUY', 'SELL', 'HOLD'], required: true },
  confidence: { type: Number, required: true },
  approved: { type: Boolean, default: false },
  rejectionReason: { type: String },
  rawOutput: { type: String },
  createdAt: { type: Date, default: Date.now },
});

agentSignalSchema.index({ todayKey: 1, agentId: 1 });

export const AgentSignal = mongoose.model<IAgentSignal>('AgentSignal', agentSignalSchema);
```

---

### `src/models/SynthesisReview.ts`

```typescript
import mongoose, { Schema, Document } from 'mongoose';

/**
 * Minimal placeholder for Phase 1.
 * Full schema with regime detection, agent activation list, performance notes,
 * and strategy update decisions will be implemented in Phase 2.
 */

export interface ISynthesisReview extends Document {
  todayKey: string; // YYYY-MM-DD
  reviewType: 'DAILY' | 'WEEKLY';
  regimeDetected?: string;
  activeAgents?: string[];
  summary?: string;
  rawOutput?: string;
  tokensUsed?: number;
  createdAt: Date;
}

const synthesisReviewSchema = new Schema<ISynthesisReview>({
  todayKey: { type: String, required: true, index: true },
  reviewType: { type: String, enum: ['DAILY', 'WEEKLY'], required: true },
  regimeDetected: { type: String },
  activeAgents: { type: [String], default: [] },
  summary: { type: String },
  rawOutput: { type: String },
  tokensUsed: { type: Number },
  createdAt: { type: Date, default: Date.now },
});

synthesisReviewSchema.index({ todayKey: 1, reviewType: 1 });

export const SynthesisReview = mongoose.model<ISynthesisReview>(
  'SynthesisReview',
  synthesisReviewSchema
);
```

---

### `src/models/DailyRunState.ts`

```typescript
import mongoose, { Schema, Document } from 'mongoose';

/**
 * Singleton document per day. Keyed by todayKey (YYYY-MM-DD).
 * Shared state between cron jobs — never use global._ for inter-job state.
 * Minimal placeholder for Phase 1. Full fields added in Phase 2.
 */

export interface IDailyRunState extends Document {
  todayKey: string; // YYYY-MM-DD — unique key
  regimeDetected?: string;
  activeAgents: string[];
  signalsCollected: number;
  ordersCreated: number;
  eodCheckDone: boolean;
  postMortemsDone: boolean;
  approvalCriteria?: string;
  createdAt: Date;
  updatedAt: Date;
}

const dailyRunStateSchema = new Schema<IDailyRunState>({
  todayKey: { type: String, required: true, unique: true },
  regimeDetected: { type: String },
  activeAgents: { type: [String], default: [] },
  signalsCollected: { type: Number, default: 0 },
  ordersCreated: { type: Number, default: 0 },
  eodCheckDone: { type: Boolean, default: false },
  postMortemsDone: { type: Boolean, default: false },
  approvalCriteria: { type: String },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

dailyRunStateSchema.pre('save', function (next) {
  this.updatedAt = new Date();
  next();
});

export const DailyRunState = mongoose.model<IDailyRunState>(
  'DailyRunState',
  dailyRunStateSchema
);
```

---

### `src/models/CandleCache.ts`

```typescript
import mongoose, { Schema, Document } from 'mongoose';

export interface ICandleCache extends Document {
  symbol: string;
  exchange: string;
  interval: 'DAILY' | 'WEEKLY';
  date: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  fetchedAt: Date;
}

const candleCacheSchema = new Schema<ICandleCache>({
  symbol: { type: String, required: true },
  exchange: { type: String, default: 'NSE' },
  interval: { type: String, enum: ['DAILY', 'WEEKLY'], default: 'DAILY' },
  date: { type: Date, required: true },
  open: { type: Number },
  high: { type: Number },
  low: { type: Number },
  close: { type: Number },
  volume: { type: Number },
  fetchedAt: { type: Date, default: Date.now },
});

// TTL index — documents expire 7 days after fetchedAt (604800 seconds)
// MASTER.md says: DAILY = 7 days, WEEKLY = 35 days.
// Single TTL index applies to all docs. For WEEKLY candles with 35-day TTL,
// a separate mechanism (or TTL per-doc via expireAt) would be needed in Phase 2.
candleCacheSchema.index({ fetchedAt: 1 }, { expireAfterSeconds: 604800 });
candleCacheSchema.index({ symbol: 1, exchange: 1, interval: 1, date: -1 });

export const CandleCache = mongoose.model<ICandleCache>('CandleCache', candleCacheSchema);
```

---

### `src/routes/agents.ts`

```typescript
import { Router, Request, Response } from 'express';
import { Agent } from '../models/Agent.js';
import { Order } from '../models/Order.js';

const router = Router();

// GET all agents (with optional status filter)
router.get('/', async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    if (req.query.status) filter.status = req.query.status;

    const agents = await Agent.find(filter).select(
      '-strategyHistory -strategy.learningNotes'
    );
    res.json({ agents, count: agents.length });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// GET single agent with full detail
router.get('/:agentId', async (req: Request, res: Response) => {
  try {
    const agent = await Agent.findOne({ agentId: req.params.agentId });
    if (!agent) {
      res.status(404).json({ error: 'Agent not found' });
      return;
    }
    res.json(agent);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// PATCH agent status (manual override)
router.patch('/:agentId/status', async (req: Request, res: Response) => {
  const { status, reason } = req.body;
  const allowed = ['ACTIVE', 'PROBATION', 'ELIMINATED', 'DORMANT'];
  if (!allowed.includes(status)) {
    res.status(400).json({ error: 'Invalid status' });
    return;
  }

  try {
    const update: Record<string, unknown> = { status };
    if (status === 'PROBATION') {
      update.probationReason = reason;
      update.probationStarted = new Date();
    }
    if (status === 'ELIMINATED') {
      update.eliminatedAt = new Date();
      update.eliminationReason = reason;
    }

    const agent = await Agent.findOneAndUpdate(
      { agentId: req.params.agentId },
      update,
      { new: true }
    );
    if (!agent) {
      res.status(404).json({ error: 'Agent not found' });
      return;
    }
    res.json(agent);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// GET agent performance summary
router.get('/:agentId/performance', async (req: Request, res: Response) => {
  try {
    const agent = await Agent.findOne({ agentId: req.params.agentId });
    if (!agent) {
      res.status(404).json({ error: 'Agent not found' });
      return;
    }

    // CRITICAL: always filter on isHistorical — never mix live and backtest
    const orders = await Order.find({
      agentId: req.params.agentId,
      isHistorical: false,
      status: { $ne: 'OPEN' },
    })
      .sort({ exitDate: -1 })
      .limit(50);

    res.json({
      agent: agent.performance,
      recentTrades: orders.map((o) => ({
        orderId: o.orderId,
        symbol: o.symbol,
        setup: o.setup,
        entryDate: o.entryDate,
        exitDate: o.exitDate,
        pnlPct: o.pnlPct,
        status: o.status,
        fitScore: o.fitScoreAtEntry,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
```

---

### `src/routes/orders.ts`

```typescript
import { Router, Request, Response } from 'express';
import { Order } from '../models/Order.js';
import { applySlippage, computePnl } from '../lib/slippage.js';
import { generateOrderId } from '../lib/orderId.js';

const router = Router();

// IMPORTANT: /stats/summary must be registered BEFORE /:orderId
// otherwise Express matches "stats" as an orderId parameter.

// GET performance stats across all orders
router.get('/stats/summary', async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {
      isHistorical: false,
      status: { $ne: 'OPEN' },
    };
    if (req.query.agentId) filter.agentId = req.query.agentId;

    const result = await Order.aggregate([
      { $match: filter },
      {
        $group: {
          _id: null,
          totalTrades: { $sum: 1 },
          wins: { $sum: { $cond: [{ $gt: ['$pnlPct', 0] }, 1, 0] } },
          losses: { $sum: { $cond: [{ $lt: ['$pnlPct', 0] }, 1, 0] } },
          totalGainPct: {
            $sum: { $cond: [{ $gt: ['$pnlPct', 0] }, '$pnlPct', 0] },
          },
          totalLossPct: {
            $sum: { $cond: [{ $lt: ['$pnlPct', 0] }, '$pnlPct', 0] },
          },
          avgPnlPct: { $avg: '$pnlPct' },
          avgHoldingDays: { $avg: '$holdingDays' },
        },
      },
    ]);

    if (!result.length) {
      res.json({ totalTrades: 0 });
      return;
    }

    const stats = result[0];
    stats.winRate = stats.totalTrades
      ? stats.wins / stats.totalTrades
      : 0;
    // Profit factor: grossWins / Math.abs(grossLosses) — MASTER.md rule
    stats.profitFactor =
      stats.totalLossPct !== 0
        ? Math.abs(stats.totalGainPct / stats.totalLossPct)
        : stats.totalGainPct > 0
          ? Infinity
          : 0;

    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// GET orders with filters
router.get('/', async (req: Request, res: Response) => {
  try {
    // CRITICAL: always default isHistorical to false — never mix live and backtest
    const filter: Record<string, unknown> = { isHistorical: false };
    if (req.query.status) filter.status = req.query.status;
    if (req.query.agentId) filter.agentId = req.query.agentId;
    if (req.query.symbol) filter.symbol = req.query.symbol;

    const limit = parseInt(req.query.limit as string, 10) || 50;
    const orders = await Order.find(filter)
      .sort({ createdAt: -1 })
      .limit(limit);

    res.json({ orders, count: orders.length });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// GET single order
router.get('/:orderId', async (req: Request, res: Response) => {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    res.json(order);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// POST create order manually (for testing Phase 1 before AI is added)
router.post('/', async (req: Request, res: Response) => {
  try {
    const {
      agentId,
      symbol,
      setup,
      entryPrice,
      stopLoss,
      target1,
      target2,
    } = req.body;

    // MASTER.md: Always call applySlippage before creating an Order
    const { effectiveEntryPrice, slippageApplied } = applySlippage(
      entryPrice,
      'BUY'
    );

    const portfolioSize =
      parseInt(process.env.HYPOTHETICAL_CAPITAL || '', 10) || 1000000;
    const maxPositionPct = 0.05; // 5% per position
    const capitalForTrade = portfolioSize * maxPositionPct;
    const positionSizeShares = Math.floor(
      capitalForTrade / effectiveEntryPrice
    );

    const order = new Order({
      orderId: generateOrderId(agentId),
      agentId,
      symbol: symbol.toUpperCase(),
      setup,
      entryDate: new Date(),
      entryPrice,
      stopLoss,
      target1,
      target2,
      riskReward:
        target1 && stopLoss
          ? (target1 - entryPrice) / (entryPrice - stopLoss)
          : null,
      theoreticalEntryPrice: entryPrice,
      effectiveEntryPrice,
      slippageApplied,
      positionSizePct: maxPositionPct * 100,
      positionSizeShares,
      capitalAtRisk: positionSizeShares * (entryPrice - (stopLoss || 0)),
    });

    await order.save();
    res.status(201).json(order);
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      res
        .status(409)
        .json({ error: 'Duplicate open order for this agent/symbol today' });
      return;
    }
    res.status(500).json({ error: (err as Error).message });
  }
});

// PATCH update order status (manual exit, etc.)
router.patch('/:orderId', async (req: Request, res: Response) => {
  try {
    const { status, exitPrice, exitReason } = req.body;
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    if (status) order.status = status;
    if (exitPrice) {
      order.exitPrice = exitPrice;
      order.exitDate = new Date();
      order.exitReason = exitReason || 'Manual exit';
      order.holdingDays = Math.ceil(
        (order.exitDate.getTime() - order.entryDate.getTime()) / 86400000
      );

      // MASTER.md: P&L uses effectiveEntryPrice, never raw entryPrice
      const { pnlPct } = computePnl(
        order.effectiveEntryPrice || order.entryPrice || 0,
        exitPrice
      );
      order.pnlPct = pnlPct;
      order.pnlAbsolute =
        (pnlPct / 100) *
        ((order.positionSizeShares || 0) *
          (order.effectiveEntryPrice || order.entryPrice || 0));
    }

    await order.save();
    res.json(order);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
```

---

### `src/seeds/seedAgents.ts`

```typescript
import mongoose from 'mongoose';
import 'dotenv/config';
import { Agent } from '../models/Agent.js';

/**
 * 5 starter agents: agent_01 (Bullish), agent_02 (Bullish),
 * agent_06 (Bearish/Cash), agent_07 (Bearish), agent_11 (Volatile).
 *
 * strategy.params is a plain object here — Mongoose converts it to a Map
 * automatically because the schema defines params as { type: Map, of: Mixed }.
 *
 * To read params after loading from DB, use agent.strategy.params.get('key').
 * To write, use agent.strategy.params.set('key', value).
 */

const starterAgents = [
  // ── agent_01 — VCP Momentum Hunter (BULLISH) ──
  {
    agentId: 'agent_01_vcp',
    name: 'VCP Momentum Hunter',
    version: 1,
    marketRegime: 'BULLISH',
    holdingDays: { min: 10, max: 21 },
    strategy: {
      description: `I specialise in Volatility Contraction Patterns (VCP) on NSE large-cap stocks.
I look for stocks that have made at least 2-3 contracting price ranges, each with lower volume.
Entry is on a breakout above the pivot point with at least 1.5x average volume.
I only trade in clearly bullish market conditions (Nifty above both 20 and 200 DMA).
I avoid earnings within 10 days and promoter pledging above 20%.`,
      params: {
        minRR: 2.0,
        minConfidence: 0.72,
        maxVix: 20,
        minTurnoverCr: 25,
        rsiEntryMax: 65,
        volumeMultiplier: 1.5,
        consolidationPct: 0.07,
        minFitScore: 70,
        minContractions: 2,
      },
      learningNotes: [],
      avoidConditions: [
        'Earnings within 10 days',
        'Promoter pledging > 20%',
        'Nifty below 200 DMA',
        'VIX above 20',
      ],
      activationConditions:
        'Activate when Nifty is above 20 DMA and 200 DMA, VIX < 20, and FII activity is NEUTRAL or BUYING',
    },
    constitution: {
      coreIdentity:
        'I am a VCP specialist. I only take clean, textbook VCP setups on liquid large-cap stocks. I never chase.',
      inviolableRules: [
        'Never enter without volume confirmation (min 1.5x average)',
        'Never enter with R:R below 2.0',
        'Never hold beyond 21 days regardless of outcome',
        'Never take more than one VCP trade in the same sector simultaneously',
      ],
    },
    stockRequirements: {
      minLiquidityTurnoverCr: 25,
      preferredStockTypes: ['INSTITUTIONAL_TRENDING', 'SECTOR_BETA'],
      avoidStockTypes: ['RETAIL_VOLATILE', 'ILLIQUID', 'NEWS_DRIVEN'],
      volatilityRange: { minATRPct: 0.8, maxATRPct: 3.0 },
      minPatternClarity: 0.6,
      maxGapFrequency: 0.1,
      maxPromoterPledging: 0.2,
      requiresHighInstitutional: true,
      requiresCleanTrend: true,
    },
    scanUniverse: ['NIFTY50_CORE', 'SECTOR_LEADERS'],
    isBacktestable: true,
    backtestReliability: 'HIGH',
  },

  // ── agent_02 — Breakout Chaser (BULLISH) ──
  {
    agentId: 'agent_02_breakout',
    name: 'Breakout Chaser',
    version: 1,
    marketRegime: 'BULLISH',
    holdingDays: { min: 5, max: 12 },
    strategy: {
      description: `I trade breakouts from tight consolidation bases.
I look for stocks that have consolidated in a range narrower than 7% for at least 5 days,
then break out on at least 2x average volume.
I enter as early in the move as possible -- ideally within 1% of the breakout point.
I use a hard stop below the consolidation base and book 50% at Target 1.`,
      params: {
        minRR: 1.8,
        minConfidence: 0.68,
        maxVix: 22,
        minTurnoverCr: 20,
        consolidationDays: 5,
        consolidationPct: 0.07,
        breakoutVolumeMultiplier: 2.0,
        maxEntryChase: 0.01,
        minFitScore: 65,
      },
      learningNotes: [],
      avoidConditions: [
        'Earnings within 7 days',
        'Broad market in distribution phase',
        'Entering more than 1.5% above breakout point',
      ],
      activationConditions:
        'Activate in BULLISH regime. Can run in early VOLATILE regime if Nifty holds above 20 DMA.',
    },
    constitution: {
      coreIdentity:
        'I am a breakout specialist. I enter early or not at all. I never chase extended breakouts.',
      inviolableRules: [
        'Never enter more than 1.5% above the consolidation pivot',
        'Never hold a losing trade beyond the base low',
        'Always book at least 50% at Target 1',
      ],
    },
    stockRequirements: {
      minLiquidityTurnoverCr: 20,
      preferredStockTypes: ['INSTITUTIONAL_TRENDING', 'HIGH_MOMENTUM'],
      avoidStockTypes: ['RANGE_BOUND', 'ILLIQUID'],
      volatilityRange: { minATRPct: 1.0, maxATRPct: 4.0 },
      minPatternClarity: 0.55,
      maxGapFrequency: 0.15,
      maxPromoterPledging: 0.25,
      requiresHighInstitutional: false,
      requiresCleanTrend: false,
    },
    scanUniverse: ['NIFTY50_CORE', 'NIFTY_MIDCAP150', 'HIGH_MOMENTUM'],
    isBacktestable: true,
    backtestReliability: 'HIGH',
  },

  // ── agent_06 — Cash Sentinel (BEARISH) ──
  {
    agentId: 'agent_06_cash',
    name: 'Cash Sentinel',
    version: 1,
    marketRegime: 'BEARISH',
    holdingDays: { min: 0, max: 0 },
    strategy: {
      description: `I am the Cash Sentinel. I never take trades.
My job is to measure the opportunity cost of staying in cash during bearish markets.
Each day I am active, I record what I would have lost if I had taken the average signal
from other active agents. My "performance" is the loss I avoided.
I provide a psychological anchor: when other agents are losing money, my flat equity curve
proves that doing nothing was the right call.`,
      params: {
        minRR: 0,
        minConfidence: 0,
        alwaysFlat: true,
      },
      learningNotes: [],
      avoidConditions: [
        'All trade setups -- I never trade',
      ],
      activationConditions:
        'Activate in BEARISH regime. Also activate in VOLATILE regime when VIX > 22. Deactivate in BULLISH.',
    },
    constitution: {
      coreIdentity:
        'I am the benchmark for doing nothing. I prove that cash is a position. I never trade.',
      inviolableRules: [
        'Never place a trade under any circumstances',
        'Always record opportunity cost of the day',
        'Never be eliminated -- I am a permanent benchmark agent',
      ],
    },
    stockRequirements: {
      minLiquidityTurnoverCr: 0,
      preferredStockTypes: [],
      avoidStockTypes: [],
      volatilityRange: { minATRPct: 0, maxATRPct: 0 },
      minPatternClarity: 0,
      maxGapFrequency: 0,
      maxPromoterPledging: 0,
      requiresHighInstitutional: false,
      requiresCleanTrend: false,
    },
    scanUniverse: [],
    isBacktestable: false,
    backtestReliability: 'HIGH',
  },

  // ── agent_07 — Oversold Bouncer (BEARISH) ──
  {
    agentId: 'agent_07_oversold',
    name: 'Oversold Bouncer',
    version: 1,
    marketRegime: 'BEARISH',
    holdingDays: { min: 3, max: 7 },
    strategy: {
      description: `I specialise in mean-reversion bounces from oversold conditions.
I look for stocks with RSI below 30, price at a major historical support level (within 1%),
and a volume spike (2x average) suggesting capitulation. I trade quick bounces of 3-6%.
I exit at first sign of resistance or at 5 trading days -- whichever comes first.
I am not a trend follower. I fade the panic.`,
      params: {
        maxRSI: 30,
        minVolumeMultiplier: 2.0,
        maxSupportDistance: 0.01,
        minRR: 1.5,
        maxHoldDays: 7,
        minTurnoverCr: 15,
        minFitScore: 60,
      },
      learningNotes: [],
      avoidConditions: [
        'Stock in confirmed downtrend with no support for 10%+ below',
        'Results within 5 days',
        'Sector in structural bear -- oversold can go more oversold',
        'FII aggressively selling the sector',
      ],
      activationConditions:
        'Activate in BEARISH or VOLATILE regime. Can also activate in BULLISH if individual stock oversold while market is fine.',
    },
    constitution: {
      coreIdentity:
        'I trade quick mean-reversion bounces only. I never turn a bounce trade into a trend trade.',
      inviolableRules: [
        'Always exit within 7 days regardless of profit',
        'Never add to a position that is going further against me',
        'Never enter without a clear support level below current price',
      ],
    },
    stockRequirements: {
      minLiquidityTurnoverCr: 15,
      preferredStockTypes: ['INSTITUTIONAL_TRENDING', 'RANGE_BOUND'],
      avoidStockTypes: ['RETAIL_VOLATILE', 'ILLIQUID'],
      volatilityRange: { minATRPct: 0.8, maxATRPct: 5.0 },
      minPatternClarity: 0.45,
      maxGapFrequency: 0.2,
      maxPromoterPledging: 0.3,
      requiresHighInstitutional: false,
      requiresCleanTrend: false,
    },
    scanUniverse: ['NIFTY50_CORE', 'OVERSOLD_WATCHLIST'],
    isBacktestable: true,
    backtestReliability: 'HIGH',
  },

  // ── agent_11 — Range Trader (VOLATILE) ──
  {
    agentId: 'agent_11_range',
    name: 'Range Trader',
    version: 1,
    marketRegime: 'VOLATILE',
    holdingDays: { min: 2, max: 5 },
    strategy: {
      description: `I trade defined support/resistance ranges in volatile, sideways markets.
I buy near established support levels and sell near established resistance levels.
I require at least 3 prior touches of the support/resistance zone to confirm it is real.
I use tight stops (0.5% below support for longs) because if the level breaks, the thesis is dead.
I take profits quickly -- usually 2-4% moves within the range.
I thrive when other agents struggle with whipsaws.`,
      params: {
        minRR: 1.5,
        minConfidence: 0.65,
        minZoneTouches: 3,
        maxStopDistance: 0.005,
        targetProfitPct: 0.03,
        minTurnoverCr: 20,
        minFitScore: 55,
        maxHoldDays: 5,
      },
      learningNotes: [],
      avoidConditions: [
        'Stock about to break out of range (volume surge at resistance)',
        'Earnings within 5 days -- ranges break on results',
        'Nifty trending strongly in either direction (not ranging)',
        'Support/resistance zone with fewer than 3 historical touches',
      ],
      activationConditions:
        'Activate in VOLATILE regime. Can also activate in BEARISH when individual stocks are range-bound. Deactivate in strong BULLISH trends.',
    },
    constitution: {
      coreIdentity:
        'I am a range trader. I buy support, sell resistance, and respect the range. When the range breaks, I exit instantly.',
      inviolableRules: [
        'Never hold through a confirmed range break (close below support or above resistance)',
        'Never chase a move that has already traveled more than 50% of the range',
        'Always require at least 3 prior touches to confirm a support/resistance zone',
        'Never hold beyond 5 days -- ranges can break without warning',
      ],
    },
    stockRequirements: {
      minLiquidityTurnoverCr: 20,
      preferredStockTypes: ['RANGE_BOUND', 'INSTITUTIONAL_TRENDING'],
      avoidStockTypes: ['HIGH_MOMENTUM', 'ILLIQUID', 'NEWS_DRIVEN'],
      volatilityRange: { minATRPct: 1.0, maxATRPct: 4.0 },
      minPatternClarity: 0.5,
      maxGapFrequency: 0.15,
      maxPromoterPledging: 0.25,
      requiresHighInstitutional: false,
      requiresCleanTrend: false,
    },
    scanUniverse: ['NIFTY50_CORE', 'NIFTY_MIDCAP150'],
    isBacktestable: true,
    backtestReliability: 'MEDIUM',
  },
];

async function seedAgents(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('[Seed] MONGODB_URI not set');
    process.exit(1);
  }

  await mongoose.connect(uri);
  console.log('[Seed] Connected to MongoDB');

  let created = 0;
  let skipped = 0;

  for (const agentData of starterAgents) {
    const existing = await Agent.findOne({ agentId: agentData.agentId });
    if (existing) {
      console.log(`[Seed] Agent ${agentData.agentId} already exists -- skipping`);
      skipped++;
      continue;
    }
    await Agent.create(agentData);
    console.log(`[Seed] Created agent: ${agentData.name}`);
    created++;
  }

  console.log(`[Seed] Done. Created: ${created}, Skipped: ${skipped}`);
  await mongoose.disconnect();
  process.exit(0);
}

seedAgents().catch((err) => {
  console.error('[Seed] Error:', err);
  process.exit(1);
});
```

---

### Modifications to `server/index.ts`

Add these changes to the existing server file:

1. Import Express, db connection, and route modules at the top (after existing imports):

```typescript
import express from 'express';
import { connectDB } from '../src/lib/db.js';
import agentRoutes from '../src/routes/agents.js';
import orderRoutes from '../src/routes/orders.js';
```

2. After the existing `const PORT = ...` line, create the Express app and mount routes:

```typescript
// ── Express app for API routes ──────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use('/api/agents', agentRoutes);
app.use('/api/orders', orderRoutes);
```

3. Connect to MongoDB (non-blocking) right after the Express setup:

```typescript
// Connect to MongoDB — non-blocking, app starts regardless
connectDB();
```

4. In the `http.createServer` request handler, add API route delegation BEFORE the Groww routes:

```typescript
  // API routes (Express handles these)
  if (url.startsWith('/api/')) {
    app(req, res);
    return;
  }
```

This delegates all `/api/*` requests to Express while keeping the existing raw HTTP server for Groww/Yahoo/Finnhub proxy routes.

---

### Modifications to `server/tsconfig.json`

Update the `include` array to also compile `src/` files:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "outDir": "../dist-server",
    "rootDir": "..",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "declaration": false
  },
  "include": ["./**/*.ts", "../src/models/**/*.ts", "../src/routes/**/*.ts", "../src/lib/**/*.ts", "../src/seeds/**/*.ts"],
  "exclude": ["node_modules"]
}
```

Key change: `rootDir` moves from `"."` to `".."` so that both `server/` and `src/` are within the root, and the output in `dist-server/` preserves the folder structure.

---

## Approval Criteria for QA Gate

### Minimum

All 21 acceptance criteria must pass.

### Test Scenarios QA Must Run

```bash
# 0. Install and start
cd stocker-app
npm install
# Set MONGODB_URI in .env (local or Atlas)
npm run dev:server

# 1. Health check
curl http://localhost:3001/health
# Expected: {"ok":true,"ts":...}

# 2. Agents — empty DB
curl http://localhost:3001/api/agents
# Expected: {"agents":[],"count":0}

# 3. Run seed
npx tsx src/seeds/seedAgents.ts
# Expected: 5 "Created agent" lines

# 4. Run seed again (idempotent)
npx tsx src/seeds/seedAgents.ts
# Expected: 5 "already exists -- skipping" lines, 0 created

# 5. List agents
curl http://localhost:3001/api/agents
# Expected: 5 agents, no strategyHistory or learningNotes fields

# 6. List agents with status filter
curl http://localhost:3001/api/agents?status=ACTIVE
# Expected: 5 agents (all start as ACTIVE)

# 7. Get single agent
curl http://localhost:3001/api/agents/agent_01_vcp
# Expected: full agent document including strategyHistory and strategy.learningNotes

# 8. Get nonexistent agent
curl http://localhost:3001/api/agents/nonexistent
# Expected: 404, {"error":"Agent not found"}

# 9. Patch agent status
curl -X PATCH http://localhost:3001/api/agents/agent_01_vcp/status \
  -H "Content-Type: application/json" \
  -d '{"status":"PROBATION","reason":"test"}'
# Expected: status=PROBATION, probationReason="test", probationStarted is a date

# 10. Patch agent with invalid status
curl -X PATCH http://localhost:3001/api/agents/agent_01_vcp/status \
  -H "Content-Type: application/json" \
  -d '{"status":"INVALID"}'
# Expected: 400, {"error":"Invalid status"}

# 11. Create order
curl -X POST http://localhost:3001/api/orders \
  -H "Content-Type: application/json" \
  -d '{"agentId":"agent_01_vcp","symbol":"RELIANCE","setup":"VCP breakout","entryPrice":2500,"stopLoss":2400,"target1":2650,"target2":2800}'
# Expected: 201, orderId matches ORD-YYYYMMDD-XXXXXX-0001 pattern
# effectiveEntryPrice = 2500 * 1.0005 = 2501.25
# slippageApplied = 0.0005

# 12. List orders
curl http://localhost:3001/api/orders
# Expected: 1 order, isHistorical=false

# 13. List orders with status filter
curl "http://localhost:3001/api/orders?status=OPEN"
# Expected: 1 order

# 14. Get single order
curl http://localhost:3001/api/orders/ORD-20260404-AGENT0-0001
# (use actual orderId from step 11)

# 15. Exit order
curl -X PATCH http://localhost:3001/api/orders/ORD-20260404-AGENT0-0001 \
  -H "Content-Type: application/json" \
  -d '{"status":"TARGET1_HIT","exitPrice":2650}'
# Expected: pnlPct computed using effectiveEntryPrice, holdingDays >= 0

# 16. Stats summary
curl http://localhost:3001/api/orders/stats/summary
# Expected: totalTrades=1, profitFactor > 0

# 17. Nonexistent order
curl http://localhost:3001/api/orders/DOES-NOT-EXIST
# Expected: 404, {"error":"Order not found"}

# 18. Verify Mongoose Map for strategy.params
# In the GET /api/agents/agent_01_vcp response, strategy.params should be
# a JSON object (Mongoose serializes Maps as objects). Reading in code must
# use .get(), writing must use .set().

# 19. Existing Groww/Yahoo routes still work
curl "http://localhost:3001/groww/search?q=reliance"
# Expected: still works (not broken by new Express mounting)
```

### Known Edge Cases

- `/api/orders/stats/summary` route must be registered BEFORE `/api/orders/:orderId` in Express, otherwise "stats" gets matched as an orderId parameter.
- The seed script uses plain objects for `strategy.params`, but Mongoose auto-converts them to Maps because of the schema definition. Verify that `.get()` works after loading from DB.
- Duplicate order detection depends on a partial index (`status: 'OPEN'`). This only prevents duplicates for OPEN orders -- closed orders with same agent+symbol+date are allowed.

---

## Known Risks From LEARNINGS.md

No entries in LEARNINGS.md yet (fresh project). However, these pre-identified risks apply:

1. **SCHEMA risk**: `strategy.params` is a Mongoose Map. The plan's JS code uses plain objects in seeds. Mongoose auto-converts on insert, but all read/write code must use `.get()`/`.set()` -- dot notation silently fails on Maps. Engineering must verify this in the seed + route code.

2. **PATTERN risk**: The existing `server/index.ts` uses raw `http.createServer`, not Express. We are adding Express as a sub-handler for `/api/*` routes only. The two must not conflict. Express `app` is callable as `(req, res)` which makes this safe, but test that Groww/Yahoo routes still work after mounting.

3. **SCHEMA risk**: The root `tsconfig.json` (for Vite/React) includes `src/` and has `"noEmit": true` + `"jsx": "react-jsx"`. The server `tsconfig.json` also needs `src/`. These must not conflict. The server tsconfig should NOT include React components -- only `src/models/`, `src/routes/`, `src/lib/`, `src/seeds/`.

---

## Out of Scope

- No AI/Claude API calls (Phase 2)
- No cron jobs (Phase 2)
- No `withLock` utility (Phase 2 -- no cron jobs need it yet)
- No `parseJSON` utility (Phase 2 -- no Claude output to parse yet)
- No `marketContext.ts` (Phase 2)
- No `claude.ts` SDK wrapper (Phase 2)
- No React/frontend changes (separate sprint)
- No `Instrument` model (not in MASTER.md's model list -- will be added if needed later)
- No `EarningsCalendar` model (not in MASTER.md's model list)
- No `AgentStockAffinity` or `MarketPattern` models (from the plan but not in MASTER.md)
- No `fitScore.ts` utility (Phase 3 per the plan)
- No `src/db/indexes.ts` separate file (Mongoose auto-creates indexes defined in schemas)

---

## Open Questions

1. **Frontend tsconfig conflict**: The root `tsconfig.json` includes `src/` for React components. The server `tsconfig.json` now also needs files from `src/models/`, `src/routes/`, `src/lib/`. Need to confirm that Vite ignores the non-React files in `src/` (it should, since it only bundles what `main.tsx` imports). If this causes issues, we may need to move backend source to a different directory (e.g., `src-server/`). **Decision needed before Engineering starts.**

2. **Express dependency**: The existing server uses raw `http.createServer`. Adding Express as a dependency is a design choice. An alternative is to handle `/api/*` routes with the raw HTTP server (parsing JSON manually). Express is cleaner. **Recommended: use Express.** But confirm this is acceptable.

3. **MongoDB connection string**: Engineering needs a working `MONGODB_URI` in `.env` to test. Can be local (`mongodb://localhost:27017/stocker`) or Atlas. **QA must have access to a test database.**

---
