# Phase 1 — Foundation
## MongoDB Setup, Schemas, 5 Agent Seeds, CRUD API, Dashboard Skeleton

> **Prerequisite:** Existing `stocker-app` running with Express + React + Groww integration  
> **Estimated time:** 1–2 weeks  
> **Goal:** A working order ledger and agent roster before any AI is added

---

## What Gets Built in Phase 1

```
stocker-app/
├── src/
│   ├── db/
│   │   ├── connection.js            ← MongoDB connection with graceful fallback
│   │   └── indexes.js               ← All index definitions
│   ├── models/
│   │   ├── Agent.js                 ← Mongoose schema
│   │   ├── Order.js
│   │   ├── Instrument.js
│   │   ├── AgentStockAffinity.js
│   │   ├── EarningsCalendar.js
│   │   ├── SynthesisReview.js
│   │   ├── MarketPattern.js
│   │   └── CandleCache.js
│   ├── routes/
│   │   ├── agents.js                ← GET, PATCH agent endpoints
│   │   └── orders.js                ← Full CRUD + performance endpoint
│   ├── seeds/
│   │   └── seedAgents.js            ← Seeds 5 starter agents
│   └── utils/
│       ├── slippage.js              ← Slippage model
│       └── fitScore.js              ← Placeholder (implemented in Phase 3)
```

---

## Step 1.1 — Install Dependencies

```bash
cd stocker-app
npm install mongoose node-cron xml2js cheerio dayjs
npm install --save-dev @types/mongoose
```

---

## Step 1.2 — MongoDB Connection

**File: `src/db/connection.js`**

```javascript
const mongoose = require('mongoose');

let isConnected = false;

const connectDB = async () => {
  if (isConnected) return;

  try {
    await mongoose.connect(process.env.MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
      serverSelectionTimeoutMS: 5000,
    });
    isConnected = true;
    console.log('[DB] MongoDB connected');
  } catch (err) {
    console.error('[DB] Connection failed:', err.message);
    // CRITICAL: Never crash the app if DB is unavailable.
    // Scans still run — results just aren't persisted.
    isConnected = false;
  }
};

// Graceful reconnect on disconnect
mongoose.connection.on('disconnected', () => {
  console.warn('[DB] MongoDB disconnected — will retry');
  isConnected = false;
  setTimeout(connectDB, 5000);
});

module.exports = { connectDB, isConnected: () => isConnected };
```

**In `src/app.js` (or `server.js`):**

```javascript
const { connectDB } = require('./db/connection');
connectDB(); // Non-blocking — app starts regardless
```

---

## Step 1.3 — Environment Variables

**Add to `.env`:**

```
MONGODB_URI=mongodb+srv://<user>:<pass>@cluster.mongodb.net/stocker?retryWrites=true
PORTFOLIO_SIZE_INR=1000000
MAX_POSITION_PCT=0.05
MAX_OPEN_POSITIONS=10
ANTHROPIC_API_KEY=sk-ant-...
```

---

## Step 1.4 — Mongoose Models

### `src/models/Agent.js`

```javascript
const mongoose = require('mongoose');

const strategyHistorySchema = new mongoose.Schema({
  version: Number,
  updatedAt: Date,
  reason: String,
  changesSummary: String,
  performanceBefore: {
    winRate: Number,
    profitFactor: Number,
  },
}, { _id: false });

const agentSchema = new mongoose.Schema({
  agentId: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  version: { type: Number, default: 1 },
  marketRegime: { type: String, enum: ['BULLISH', 'BEARISH', 'VOLATILE', 'ALL'] },
  holdingDays: { min: Number, max: Number },

  strategy: {
    description: String,
    params: { type: Map, of: mongoose.Schema.Types.Mixed },
    learningNotes: { type: [String], default: [] },     // max 10
    avoidConditions: { type: [String], default: [] },
    activationConditions: String,
  },

  constitution: {
    coreIdentity: String,
    inviolableRules: [String],
  },

  stockRequirements: {
    minLiquidityTurnoverCr: { type: Number, default: 25 },
    preferredStockTypes: [String],
    avoidStockTypes: [String],
    volatilityRange: { minATRPct: Number, maxATRPct: Number },
    minPatternClarity: Number,
    maxGapFrequency: Number,
    maxPromoterPledging: Number,
    requiresHighInstitutional: Boolean,
    requiresCleanTrend: Boolean,
  },

  scanUniverse: [String],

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
      BULLISH:  { trades: Number, winRate: Number, profitFactor: Number },
      BEARISH:  { trades: Number, winRate: Number, profitFactor: Number },
      VOLATILE: { trades: Number, winRate: Number, profitFactor: Number },
    },
    byFitScore: {
      high:   { trades: Number, winRate: Number },
      medium: { trades: Number, winRate: Number },
      low:    { trades: Number, winRate: Number },
    },
  },

  status: { type: String, enum: ['ACTIVE', 'PROBATION', 'ELIMINATED', 'DORMANT'], default: 'ACTIVE' },
  probationReason: String,
  probationStarted: Date,
  eliminatedAt: Date,
  eliminationReason: String,

  strategyHistory: [strategyHistorySchema],

  isBacktestable: { type: Boolean, default: true },
  backtestReliability: { type: String, enum: ['HIGH', 'MEDIUM', 'LOW'], default: 'HIGH' },

  createdAt: { type: Date, default: Date.now },
  lastActiveAt: Date,
});

module.exports = mongoose.model('Agent', agentSchema);
```

---

### `src/models/Order.js`

```javascript
const mongoose = require('mongoose');

const priceSnapshotSchema = new mongoose.Schema({
  date: Date,
  price: Number,
  dayChange: Number,
  niftyChange: Number,
}, { _id: false });

const partialExitSchema = new mongoose.Schema({
  date: Date,
  price: Number,
  pctOfPosition: Number,
  reason: String,
}, { _id: false });

const orderSchema = new mongoose.Schema({
  orderId: { type: String, required: true, unique: true },

  // Agent
  agentId: { type: String, required: true, index: true },
  agentName: String,
  agentVersion: Number,

  // Symbol
  symbol: { type: String, required: true, index: true },
  exchange: { type: String, default: 'NSE' },
  companyName: String,
  stockType: String,

  // Setup
  setup: String,
  entryDate: { type: Date, required: true },
  entryPrice: Number,
  stopLoss: Number,
  target1: Number,
  target2: Number,
  riskReward: Number,
  fitScoreAtEntry: Number,
  fitFlags: [String],

  // Position sizing
  positionSizePct: Number,
  positionSizeShares: Number,
  capitalAtRisk: Number,

  // Slippage
  theoreticalEntryPrice: Number,
  effectiveEntryPrice: Number,
  slippageApplied: Number,

  // Entry reasoning
  entryReasoning: String,

  // Market context at entry
  marketAtEntry: {
    niftyPrice: Number,
    niftyBias: String,
    niftyVs20DMA: Number,
    niftyVs200DMA: Number,
    vix: Number,
    fiiActivity: String,
    diiActivity: String,
    sectorBias: String,
    isFnoExpiryWeek: Boolean,
    hasEarningsRisk: Boolean,
    earningsRiskDetail: String,
    newsHeadlines: [String],
    nseAnnouncements: [String],
  },

  // Live tracking
  status: {
    type: String,
    enum: ['OPEN', 'TARGET1_HIT', 'TARGET2_HIT', 'STOPPED_OUT', 'EXPIRED', 'MANUAL_EXIT'],
    default: 'OPEN',
    index: true,
  },
  patternValid: { type: Boolean, default: true },
  patternInvalidatedAt: Date,

  priceSnapshots: [priceSnapshotSchema],
  partialExits: [partialExitSchema],

  // Exit
  exitDate: Date,
  exitPrice: Number,
  exitReason: String,

  // Performance (computed on close)
  pnlPct: Number,
  pnlAbsolute: Number,
  holdingDays: Number,
  maxAdverseExcursion: Number,
  maxFavorableExcursion: Number,

  // Post-mortem
  postMortem: {
    verdict: String,
    reasons: [String],
    whatWentRight: String,
    whatWentWrong: String,
    whatWasLucky: String,
    strategyLearning: String,
    paramSuggestion: {
      param: String,
      currentValue: Number,
      suggestedValue: Number,
      reasoning: String,
    },
    fitScoreRelevance: String,
    generatedBy: String,
    generatedAt: Date,
    tokensUsed: Number,
  },

  // Synthesis metadata
  synthesisApproved: { type: Boolean, default: false },
  synthesisNotes: String,
  conflictingSignals: [String],

  // Flags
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

orderSchema.pre('save', function(next) {
  this.updatedAt = new Date();
  next();
});

module.exports = mongoose.model('Order', orderSchema);
```

---

### `src/models/Instrument.js`

```javascript
const mongoose = require('mongoose');

const instrumentSchema = new mongoose.Schema({
  symbol: { type: String, required: true, unique: true },
  companyName: String,
  isin: String,
  sector: String,
  industry: String,
  marketCap: { type: String, enum: ['LARGE', 'MID', 'SMALL'] },
  indexMembership: [String],

  personality: {
    trendStrength: Number,
    trendConsistency: Number,
    meanReversionScore: Number,
    avgATRPct: Number,
    volatilityRegime: String,
    gapFrequency: Number,
    avgDailyTurnoverCr: Number,
    volumeConsistency: Number,
    institutionalFootprint: Number,
    patternClarity: Number,
    supportResistanceReliability: Number,
    niftyCorrelation: Number,
    betaToNifty: Number,
    earningsVolatility: String,
    promoterPledgingPct: Number,
    stockType: String,
    lastComputedAt: Date,
  },

  universeFlags: {
    isNifty50Core: { type: Boolean, default: false },
    isNiftyMidcap150: { type: Boolean, default: false },
    isSectorLeader: { type: Boolean, default: false },
    isHighMomentum: { type: Boolean, default: false },
    isOversold: { type: Boolean, default: false },
  },

  updatedAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('Instrument', instrumentSchema);
```

---

### `src/models/CandleCache.js`

```javascript
const mongoose = require('mongoose');

const candleSchema = new mongoose.Schema({
  symbol: { type: String, required: true },
  timeframe: { type: String, enum: ['DAILY', 'WEEKLY'], default: 'DAILY' },
  date: { type: Date, required: true },
  open: Number, high: Number, low: Number, close: Number, volume: Number,
  fetchedAt: { type: Date, default: Date.now },
});

// TTL index — DAILY candles expire after 7 days, WEEKLY after 35 days
// Use a single TTL index at document level controlled by expireAfterSeconds
candleSchema.index({ fetchedAt: 1 }, { expireAfterSeconds: 604800 }); // 7 days
candleSchema.index({ symbol: 1, timeframe: 1, date: -1 });

module.exports = mongoose.model('CandleCache', candleSchema);
```

---

### `src/models/EarningsCalendar.js`

```javascript
const mongoose = require('mongoose');

const earningsSchema = new mongoose.Schema({
  symbol: { type: String, required: true, index: true },
  eventType: { type: String, enum: ['RESULTS', 'BOARD_MEETING', 'DIVIDEND', 'SPLIT', 'OTHER'] },
  eventDate: { type: Date, required: true, index: true },
  quarter: String,
  source: String,
  fetchedAt: { type: Date, default: Date.now },
});

earningsSchema.index({ symbol: 1, eventDate: 1 });

module.exports = mongoose.model('EarningsCalendar', earningsSchema);
```

---

## Step 1.5 — Index Setup

**File: `src/db/indexes.js`**

```javascript
const Agent = require('../models/Agent');
const Order = require('../models/Order');
const Instrument = require('../models/Instrument');

const ensureIndexes = async () => {
  try {
    await Agent.createIndexes();
    await Order.createIndexes();
    await Instrument.createIndexes();
    console.log('[DB] All indexes verified');
  } catch (err) {
    console.error('[DB] Index creation failed:', err.message);
  }
};

module.exports = { ensureIndexes };
```

---

## Step 1.6 — Slippage Utility

**File: `src/utils/slippage.js`**

```javascript
const SLIPPAGE = {
  LARGE: 0.002,   // 0.2% — Nifty 50
  MID:   0.005,   // 0.5%
  SMALL: 0.012,   // 1.2%
};

/**
 * Apply slippage to entry and stop prices.
 * Always call this before creating an Order document.
 */
function applySlippage(params) {
  const { entryPrice, stopLoss, marketCap } = params;
  const rate = SLIPPAGE[marketCap] || SLIPPAGE.MID;

  return {
    effectiveEntryPrice: entryPrice * (1 + rate),
    effectiveStopPrice: stopLoss * (1 - rate),
    slippageApplied: rate,
  };
}

/**
 * Compute P&L after slippage.
 */
function computePnl(effectiveEntry, exitPrice, marketCap) {
  const exitSlippage = SLIPPAGE[marketCap] || SLIPPAGE.MID;
  const effectiveExit = exitPrice * (1 - exitSlippage);
  const pnlPct = ((effectiveExit - effectiveEntry) / effectiveEntry) * 100;
  return { effectiveExit, pnlPct };
}

module.exports = { applySlippage, computePnl, SLIPPAGE };
```

---

## Step 1.7 — Order ID Generator

**File: `src/utils/orderId.js`**

```javascript
const dayjs = require('dayjs');

// Counter stored in memory per day — resets at midnight
const counters = {};

function generateOrderId(agentId) {
  const dateStr = dayjs().format('YYYYMMDD');
  const shortAgent = agentId.split('_').slice(0, 2).join('').toUpperCase().slice(0, 6);

  if (!counters[dateStr]) counters[dateStr] = 0;
  counters[dateStr]++;

  const seq = String(counters[dateStr]).padStart(4, '0');
  return `ORD-${dateStr}-${shortAgent}-${seq}`;
}

module.exports = { generateOrderId };
```

---

## Step 1.8 — API Routes

### `src/routes/agents.js`

```javascript
const express = require('express');
const router = express.Router();
const Agent = require('../models/Agent');

// GET all agents (with optional status filter)
router.get('/', async (req, res) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    const agents = await Agent.find(filter).select('-strategyHistory -strategy.learningNotes');
    res.json({ agents, count: agents.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET single agent with full detail
router.get('/:agentId', async (req, res) => {
  try {
    const agent = await Agent.findOne({ agentId: req.params.agentId });
    if (!agent) return res.status(404).json({ error: 'Agent not found' });
    res.json(agent);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH agent status (manual override)
router.patch('/:agentId/status', async (req, res) => {
  const { status, reason } = req.body;
  const allowed = ['ACTIVE', 'PROBATION', 'ELIMINATED', 'DORMANT'];
  if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid status' });

  try {
    const update = { status };
    if (status === 'PROBATION') { update.probationReason = reason; update.probationStarted = new Date(); }
    if (status === 'ELIMINATED') { update.eliminatedAt = new Date(); update.eliminationReason = reason; }

    const agent = await Agent.findOneAndUpdate(
      { agentId: req.params.agentId },
      update,
      { new: true }
    );
    res.json(agent);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET agent performance summary
router.get('/:agentId/performance', async (req, res) => {
  try {
    const Order = require('../models/Order');
    const agent = await Agent.findOne({ agentId: req.params.agentId });
    if (!agent) return res.status(404).json({ error: 'Agent not found' });

    const orders = await Order.find({
      agentId: req.params.agentId,
      isHistorical: false,
      status: { $ne: 'OPEN' },
    }).sort({ exitDate: -1 }).limit(50);

    res.json({
      agent: agent.performance,
      recentTrades: orders.map(o => ({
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
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
```

---

### `src/routes/orders.js`

```javascript
const express = require('express');
const router = express.Router();
const Order = require('../models/Order');
const { applySlippage, computePnl } = require('../utils/slippage');
const { generateOrderId } = require('../utils/orderId');

// GET orders with filters
router.get('/', async (req, res) => {
  try {
    const filter = { isHistorical: false };
    if (req.query.status) filter.status = req.query.status;
    if (req.query.agentId) filter.agentId = req.query.agentId;
    if (req.query.symbol) filter.symbol = req.query.symbol;

    const limit = parseInt(req.query.limit) || 50;
    const orders = await Order.find(filter)
      .sort({ createdAt: -1 })
      .limit(limit);

    res.json({ orders, count: orders.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET single order
router.get('/:orderId', async (req, res) => {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST create order manually (for testing Phase 1 before AI is added)
router.post('/', async (req, res) => {
  try {
    const { agentId, symbol, setup, entryPrice, stopLoss, target1, target2, marketCap } = req.body;

    const { effectiveEntryPrice, slippageApplied } = applySlippage({ entryPrice, stopLoss, marketCap });
    const portfolioSize = parseInt(process.env.PORTFOLIO_SIZE_INR) || 1000000;
    const maxPositionPct = parseFloat(process.env.MAX_POSITION_PCT) || 0.05;
    const capitalForTrade = portfolioSize * maxPositionPct;
    const positionSizeShares = Math.floor(capitalForTrade / effectiveEntryPrice);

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
      riskReward: target1 && stopLoss ? ((target1 - entryPrice) / (entryPrice - stopLoss)) : null,
      theoreticalEntryPrice: entryPrice,
      effectiveEntryPrice,
      slippageApplied,
      positionSizePct: maxPositionPct * 100,
      positionSizeShares,
      capitalAtRisk: positionSizeShares * (entryPrice - stopLoss),
    });

    await order.save();
    res.status(201).json(order);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Duplicate open order for this agent/symbol today' });
    }
    res.status(500).json({ error: err.message });
  }
});

// PATCH update order status (manual exit, etc.)
router.patch('/:orderId', async (req, res) => {
  try {
    const { status, exitPrice, exitReason } = req.body;
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    if (status) order.status = status;
    if (exitPrice) {
      order.exitPrice = exitPrice;
      order.exitDate = new Date();
      order.exitReason = exitReason || 'Manual exit';
      order.holdingDays = Math.ceil((order.exitDate - order.entryDate) / 86400000);

      const { pnlPct } = computePnl(order.effectiveEntryPrice, exitPrice, order.marketCap || 'LARGE');
      order.pnlPct = pnlPct;
      order.pnlAbsolute = (pnlPct / 100) * (order.positionSizeShares * order.effectiveEntryPrice);
    }

    await order.save();
    res.json(order);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET performance stats across all orders
router.get('/stats/summary', async (req, res) => {
  try {
    const filter = { isHistorical: false, status: { $ne: 'OPEN' } };
    if (req.query.agentId) filter.agentId = req.query.agentId;

    const [stats] = await Order.aggregate([
      { $match: filter },
      {
        $group: {
          _id: null,
          totalTrades: { $sum: 1 },
          wins: { $sum: { $cond: [{ $gt: ['$pnlPct', 0] }, 1, 0] } },
          losses: { $sum: { $cond: [{ $lt: ['$pnlPct', 0] }, 1, 0] } },
          totalGainPct: { $sum: { $cond: [{ $gt: ['$pnlPct', 0] }, '$pnlPct', 0] } },
          totalLossPct: { $sum: { $cond: [{ $lt: ['$pnlPct', 0] }, '$pnlPct', 0] } },
          avgPnlPct: { $avg: '$pnlPct' },
          avgHoldingDays: { $avg: '$holdingDays' },
        },
      },
    ]);

    if (!stats) return res.json({ totalTrades: 0 });

    stats.winRate = stats.totalTrades ? stats.wins / stats.totalTrades : 0;
    stats.profitFactor = stats.totalLossPct !== 0
      ? Math.abs(stats.totalGainPct / stats.totalLossPct)
      : stats.totalGainPct > 0 ? Infinity : 0;

    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
```

---

## Step 1.9 — Register Routes in app.js

```javascript
// In src/app.js
const agentRoutes = require('./routes/agents');
const orderRoutes = require('./routes/orders');

app.use('/api/agents', agentRoutes);
app.use('/api/orders', orderRoutes);
```

---

## Step 1.10 — Seed 5 Starter Agents

**File: `src/seeds/seedAgents.js`**

```javascript
const mongoose = require('mongoose');
const Agent = require('../models/Agent');
require('dotenv').config();

const starterAgents = [
  {
    agentId: 'agent_01_vcp',
    name: 'VCP Momentum Hunter',
    version: 1,
    marketRegime: 'BULLISH',
    holdingDays: { min: 10, max: 21 },
    strategy: {
      description: `I specialise in Volatility Contraction Patterns (VCP) on NSE large-cap stocks.
I look for stocks that have made at least 2–3 contracting price ranges, each with lower volume.
Entry is on a breakout above the pivot point with at least 1.5× average volume.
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
      activationConditions: 'Activate when Nifty is above 20 DMA and 200 DMA, VIX < 20, and FII activity is NEUTRAL or BUYING',
    },
    constitution: {
      coreIdentity: 'I am a VCP specialist. I only take clean, textbook VCP setups on liquid large-cap stocks. I never chase.',
      inviolableRules: [
        'Never enter without volume confirmation (min 1.5× average)',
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
      minPatternClarity: 0.60,
      maxGapFrequency: 0.10,
      maxPromoterPledging: 0.20,
      requiresHighInstitutional: true,
      requiresCleanTrend: true,
    },
    scanUniverse: ['NIFTY50_CORE', 'SECTOR_LEADERS'],
    isBacktestable: true,
    backtestReliability: 'HIGH',
  },

  {
    agentId: 'agent_02_breakout',
    name: 'Breakout Chaser',
    version: 1,
    marketRegime: 'BULLISH',
    holdingDays: { min: 5, max: 12 },
    strategy: {
      description: `I trade breakouts from tight consolidation bases.
I look for stocks that have consolidated in a range narrower than 7% for at least 5 days,
then break out on at least 2× average volume.
I enter as early in the move as possible — ideally within 1% of the breakout point.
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
      activationConditions: 'Activate in BULLISH regime. Can run in early VOLATILE regime if Nifty holds above 20 DMA.',
    },
    constitution: {
      coreIdentity: 'I am a breakout specialist. I enter early or not at all. I never chase extended breakouts.',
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

  {
    agentId: 'agent_07_oversold',
    name: 'Oversold Bouncer',
    version: 1,
    marketRegime: 'BEARISH',
    holdingDays: { min: 3, max: 7 },
    strategy: `I specialise in mean-reversion bounces from oversold conditions.
I look for stocks with RSI below 30, price at a major historical support level (within 1%), 
and a volume spike (2× average) suggesting capitulation. I trade quick bounces of 3–6%.
I exit at first sign of resistance or at 5 trading days — whichever comes first.
I am not a trend follower. I fade the panic.`,
    strategy: {
      description: `I specialise in mean-reversion bounces from oversold conditions.
I look for stocks with RSI below 30, price at a major historical support level (within 1%),
and a volume spike (2× average) suggesting capitulation. I trade quick bounces of 3–6%.
I exit at first sign of resistance or at 5 trading days — whichever comes first.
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
        'Sector in structural bear — oversold can go more oversold',
        'FII aggressively selling the sector',
      ],
      activationConditions: 'Activate in BEARISH or VOLATILE regime. Can also activate in BULLISH if individual stock oversold while market is fine.',
    },
    constitution: {
      coreIdentity: 'I trade quick mean-reversion bounces only. I never turn a bounce trade into a trend trade.',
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
      maxGapFrequency: 0.20,
      maxPromoterPledging: 0.30,
      requiresHighInstitutional: false,
      requiresCleanTrend: false,
    },
    scanUniverse: ['NIFTY50_CORE', 'OVERSOLD_WATCHLIST'],
    isBacktestable: true,
    backtestReliability: 'HIGH',
  },

  {
    agentId: 'agent_12_volbreakout',
    name: 'Volatility Breakout',
    version: 1,
    marketRegime: 'VOLATILE',
    holdingDays: { min: 3, max: 8 },
    strategy: {
      description: `I specialise in volatility expansion trades. I look for stocks where daily ATR 
has compressed to less than 50% of its 20-day average ATR (a "volatility squeeze").
When volatility expands — measured by ATR returning above 75% of its 20-day average — I enter 
in the direction of the expansion. These setups produce fast, large moves.
I use wider stops (1.5× ATR) because these stocks are volatile, but the moves justify it.`,
      params: {
        minRR: 2.2,
        atrCompressionRatio: 0.50,
        atrExpansionRatio: 0.75,
        lookbackDays: 20,
        minTurnoverCr: 20,
        maxHoldDays: 8,
        minFitScore: 60,
      },
      learningNotes: [],
      avoidConditions: [
        'ATR expansion direction conflicts with broader market trend',
        'Expansion triggered by a single news event (not organic)',
        'Stock has upcoming results — gap risk invalidates the setup',
      ],
      activationConditions: 'Primary agent for VOLATILE regime. Can run in any regime when individual stock shows a squeeze.',
    },
    constitution: {
      coreIdentity: 'I trade volatility expansion only. I never enter a stock that is already volatile — I wait for the compression first.',
      inviolableRules: [
        'Never enter without a confirmed ATR compression phase preceding the expansion',
        'Always use ATR-based stops, never fixed-percentage stops',
        'Exit the full position within 8 days regardless of outcome',
      ],
    },
    stockRequirements: {
      minLiquidityTurnoverCr: 20,
      preferredStockTypes: ['INSTITUTIONAL_TRENDING', 'SECTOR_BETA', 'RETAIL_VOLATILE'],
      avoidStockTypes: ['ILLIQUID'],
      volatilityRange: { minATRPct: 1.0, maxATRPct: 6.0 },
      minPatternClarity: 0.45,
      maxGapFrequency: 0.25,
      maxPromoterPledging: 0.25,
      requiresHighInstitutional: false,
      requiresCleanTrend: false,
    },
    scanUniverse: ['NIFTY50_CORE', 'NIFTY_MIDCAP150'],
    isBacktestable: true,
    backtestReliability: 'MEDIUM',
  },

  {
    agentId: 'agent_04_sector',
    name: 'Sector Leader',
    version: 1,
    marketRegime: 'BULLISH',
    holdingDays: { min: 7, max: 14 },
    strategy: {
      description: `I trade the strongest stock in the strongest sector.
Every week I identify which NSE sectoral index is outperforming Nifty 50 the most over 5 days.
Within that sector, I find the stock with the highest relative strength vs its sector index.
Entry is on a pullback to the 10-day EMA or on a minor consolidation breakout.
The sector tailwind is my edge — I ride the institutional rotation.`,
      params: {
        minRR: 1.8,
        sectorLookbackDays: 5,
        minSectorOutperformancePct: 1.0,
        pullbackToEMADays: 10,
        minRelativeStrength: 0.80,
        minTurnoverCr: 30,
        minFitScore: 65,
      },
      learningNotes: [],
      avoidConditions: [
        'Sector outperformance entirely due to a single news event (not broad)',
        'Stock has results within 7 days',
        'Nifty 50 itself is in a distribution phase',
      ],
      activationConditions: 'Activate in BULLISH regime. Identify the top sector weekly. Deactivate if no sector is clearly leading (all within 1% of each other).',
    },
    constitution: {
      coreIdentity: 'I only trade the best stock in the best sector. I never force a sector trade when rotation is unclear.',
      inviolableRules: [
        'Never take more than one sector trade at a time',
        'Always verify the sector is outperforming Nifty before entry',
        'Never pick second or third-ranked stock in a sector — top performer only',
      ],
    },
    stockRequirements: {
      minLiquidityTurnoverCr: 30,
      preferredStockTypes: ['SECTOR_BETA', 'INSTITUTIONAL_TRENDING'],
      avoidStockTypes: ['RETAIL_VOLATILE', 'NEWS_DRIVEN', 'ILLIQUID'],
      volatilityRange: { minATRPct: 0.8, maxATRPct: 3.5 },
      minPatternClarity: 0.55,
      maxGapFrequency: 0.12,
      maxPromoterPledging: 0.20,
      requiresHighInstitutional: true,
      requiresCleanTrend: true,
    },
    scanUniverse: ['SECTOR_LEADERS', 'NIFTY50_CORE'],
    isBacktestable: true,
    backtestReliability: 'MEDIUM',
  },
];

async function seedAgents() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('[Seed] Connected to MongoDB');

  for (const agentData of starterAgents) {
    const existing = await Agent.findOne({ agentId: agentData.agentId });
    if (existing) {
      console.log(`[Seed] Agent ${agentData.agentId} already exists — skipping`);
      continue;
    }
    await Agent.create(agentData);
    console.log(`[Seed] Created agent: ${agentData.name}`);
  }

  console.log('[Seed] Done');
  process.exit(0);
}

seedAgents().catch(err => {
  console.error('[Seed] Error:', err);
  process.exit(1);
});
```

**Run seed:**
```bash
node src/seeds/seedAgents.js
```

---

## Step 1.11 — Dashboard Skeleton (React)

**Add to React app routing:**

```jsx
// src/client/App.jsx — add these routes
<Route path="/agents" element={<AgentListPage />} />
<Route path="/agents/:agentId" element={<AgentDetailPage />} />
<Route path="/orders" element={<OrdersPage />} />
```

**`AgentListPage.jsx` — minimal version:**

```jsx
import { useState, useEffect } from 'react';

export default function AgentListPage() {
  const [agents, setAgents] = useState([]);

  useEffect(() => {
    fetch('/api/agents')
      .then(r => r.json())
      .then(data => setAgents(data.agents));
  }, []);

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-4">Agent Roster</h1>
      <div className="grid gap-4">
        {agents.map(agent => (
          <div key={agent.agentId} className="border rounded p-4">
            <div className="flex justify-between items-center">
              <h2 className="font-semibold">{agent.name}</h2>
              <span className={`px-2 py-1 rounded text-sm ${
                agent.status === 'ACTIVE' ? 'bg-green-100 text-green-800' :
                agent.status === 'PROBATION' ? 'bg-yellow-100 text-yellow-800' :
                'bg-red-100 text-red-800'
              }`}>{agent.status}</span>
            </div>
            <p className="text-sm text-gray-600 mt-1">
              Regime: {agent.marketRegime} | 
              Trades: {agent.performance?.totalTrades || 0} | 
              Win Rate: {((agent.performance?.winRate || 0) * 100).toFixed(1)}% |
              P.Factor: {(agent.performance?.profitFactor || 0).toFixed(2)}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
```

---

## Phase 1 Testing Checklist

```
□ MongoDB connects without crashing the app if DB is unavailable
□ All 5 agent documents seeded correctly
□ GET /api/agents returns all 5 agents
□ GET /api/agents/:agentId returns full agent with constitution
□ POST /api/orders creates an order with slippage applied
□ Duplicate open order for same agent+symbol returns 409
□ PATCH /api/orders/:orderId closes trade and computes P&L
□ GET /api/orders/stats/summary returns correct win rate
□ React dashboard shows agent list with status badges
□ No console errors when MongoDB is offline (graceful fallback)
```

---

## What Phase 1 Does NOT Include

- No AI calls (Phase 3)
- No cron jobs (Phase 2)
- No news fetching (Phase 2)
- No stock personality data (Phase 2)
- No fit score calculation (Phase 3)
- No post-mortems (Phase 4)
- No backtesting (Phase 6)

Phase 1 is purely the ledger and the roster. **Validate the data model completely before adding intelligence.**
