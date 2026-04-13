# Phase 6 — Hardening
## Backtesting Runner, Scale to 20 Agents, WebSocket, Telegram Alerts, A/B Variants

> **Prerequisite:** Phase 5 complete. System running live for at least 1 month. At least 50 closed trades.  
> **Estimated time:** 3–4 weeks  
> **Goal:** Make the system production-grade, battle-tested, and scalable to the full 20-agent roster

---

## Phase 6 Order of Work

```
Week 1:  Backtesting runner + survivorship bias documentation
Week 2:  Scale to 20 agents + convergence testing
Week 3:  WebSocket real-time updates + Telegram alerts
Week 4:  A/B agent variants + circuit breaker hardening
```

---

## Part A — Backtesting Runner

### The Most Important Warning in This Document

**Never mix backtest data with live data. Never use backtest performance to make elimination decisions. Never present backtest P&L without attaching the survivorship bias caveat.**

Backtesting in this system serves one purpose: **cold-start calibration**. It gets agents past their early data desert (the first 25 trades) with reasonable starting parameters — not to prove a strategy is profitable.

---

### Backtest Data Architecture

```javascript
// CRITICAL SEPARATION:
// All backtest orders have isHistorical: true
// All live orders have isHistorical: false
// NEVER run aggregations across both

// Safe query — live only:
Order.find({ isHistorical: false, ... })

// Safe query — backtest only:
Order.find({ isHistorical: true, dataSource: 'BACKTEST', ... })

// NEVER do this:
Order.find({ ... }) // Missing isHistorical filter — mixes both
```

---

### File Structure

```
stocker-app/
├── src/
│   ├── backtest/
│   │   ├── backtestRunner.js        ← Main runner
│   │   ├── pointInTime.js           ← Strict data isolation
│   │   ├── historicalRegimes.js     ← Pre-computed regime labels
│   │   ├── survivorshipNote.js      ← Generates mandatory caveat
│   │   └── backtestReport.js        ← Output formatter
```

---

### Step 6.A.1 — Historical Regimes Collection

Pre-compute regime labels for all past dates. This prevents look-ahead bias in regime-conditional strategies.

**File: `src/backtest/historicalRegimes.js`**

```javascript
const mongoose = require('mongoose');

// Pre-computed once from historical Nifty data
// Structure: { date: Date, regime: String, niftyPrice: Number, vix: Number }
const historicalRegimeSchema = new mongoose.Schema({
  date: { type: Date, unique: true },
  regime: String,         // BULLISH | BEARISH | VOLATILE
  niftyPrice: Number,
  niftyVs20DMA: Number,
  niftyVs200DMA: Number,
  vix: Number,
  computedAt: { type: Date, default: Date.now },
});

const HistoricalRegime = mongoose.model('HistoricalRegime', historicalRegimeSchema);

/**
 * Get regime for a specific past date.
 * POINT-IN-TIME ONLY: Uses only data available up to that date.
 */
async function getRegimeForDate(date) {
  const regime = await HistoricalRegime.findOne({
    date: { $lte: date }
  }).sort({ date: -1 });
  return regime?.regime || 'UNKNOWN';
}

/**
 * Build historical regime labels from Nifty candle data.
 * Run this once before any backtesting.
 */
async function buildHistoricalRegimes(niftyCandles) {
  // niftyCandles: array of { date, open, high, low, close }
  // sorted ascending by date

  const ema20 = computeEMA(niftyCandles.map(c => c.close), 20);
  const ema200 = computeEMA(niftyCandles.map(c => c.close), 200);

  const regimes = [];
  for (let i = 200; i < niftyCandles.length; i++) {
    const close = niftyCandles[i].close;
    const e20 = ema20[i];
    const e200 = ema200[i];

    let regime;
    if (close > e20 && close > e200) {
      regime = 'BULLISH';
    } else if (close < e200) {
      regime = 'BEARISH';
    } else {
      regime = 'VOLATILE';
    }

    regimes.push({
      date: niftyCandles[i].date,
      regime,
      niftyPrice: close,
      niftyVs20DMA: ((close - e20) / e20) * 100,
      niftyVs200DMA: ((close - e200) / e200) * 100,
    });
  }

  // Bulk insert
  await HistoricalRegime.insertMany(regimes, { ordered: false }).catch(() => {});
  console.log(`[Regimes] Built ${regimes.length} historical regime labels`);
}

function computeEMA(values, period) {
  const k = 2 / (period + 1);
  const ema = [values[0]];
  for (let i = 1; i < values.length; i++) {
    ema.push(values[i] * k + ema[i-1] * (1 - k));
  }
  return ema;
}

module.exports = { getRegimeForDate, buildHistoricalRegimes, HistoricalRegime };
```

---

### Step 6.A.2 — Point-In-Time Data Isolation

**File: `src/backtest/pointInTime.js`**

```javascript
const CandleCache = require('../models/CandleCache');
const EarningsCalendar = require('../models/EarningsCalendar');

/**
 * Get candles available on a specific past date — STRICT POINT-IN-TIME.
 * Only returns candles with date <= scanDate.
 * This prevents look-ahead bias.
 */
async function getCandlesAsOf(symbol, scanDate, lookbackDays = 60) {
  return CandleCache.find({
    symbol,
    timeframe: 'DAILY',
    date: { $lte: scanDate },  // CRITICAL: <= not <
  }).sort({ date: -1 }).limit(lookbackDays).then(c => c.reverse());
}

/**
 * Get earnings events as they would have been known on scanDate.
 * Only returns events that were announced before scanDate.
 */
async function getEarningsAsOf(symbol, scanDate) {
  return EarningsCalendar.find({
    symbol,
    fetchedAt: { $lte: scanDate },  // Only events known before scan date
  });
}

/**
 * Simulate entry at the next candle's open (realistic execution).
 */
function getSimulatedEntryPrice(candles, signalDate, slippagePct) {
  const signalCandle = candles.find(c =>
    c.date.toISOString().split('T')[0] === signalDate.toISOString().split('T')[0]
  );
  if (!signalCandle) return null;

  // Find next trading day's open
  const nextIdx = candles.indexOf(signalCandle) + 1;
  if (nextIdx >= candles.length) return null;

  const nextOpen = candles[nextIdx].open;
  return nextOpen * (1 + slippagePct);
}

module.exports = { getCandlesAsOf, getEarningsAsOf, getSimulatedEntryPrice };
```

---

### Step 6.A.3 — Survivorship Bias Note Generator

**File: `src/backtest/survivorshipNote.js`**

```javascript
/**
 * Generate the mandatory survivorship bias caveat for any backtest report.
 * NEVER omit this from any backtest output.
 */
function generateSurvivorshipNote(symbolsUsed, backtestPeriod) {
  return `
## ⚠️ SURVIVORSHIP BIAS CAVEAT — READ BEFORE INTERPRETING RESULTS

This backtest was conducted on: ${symbolsUsed.join(', ')}

These are the symbols as they exist TODAY in the Nifty 50 / Midcap 150 index.
Stocks that were removed from these indices during the backtest period (${backtestPeriod})
because they underperformed are NOT included in this analysis.

This INFLATES backtest win rates by an estimated 8–15%.
This INFLATES backtest profit factors by an estimated 10–20%.

To account for this, we apply a mandatory 40% haircut to all backtest metrics
when using them for decision-making:

  Backtest win rate: 65%  →  Decision-adjusted: ~39%
  Backtest profit factor: 1.8  →  Decision-adjusted: ~1.08

A strategy needs a backtest profit factor of at least 2.0 to be considered viable
(~1.2 after haircut). Do not deploy any strategy with a raw backtest PF below 2.0.

Additional limitations:
- News context is not available for historical dates (affects news-driven agents)
- Exact entry/exit prices may differ from simulated prices
- Market microstructure (circuit breakers, trading halts) not modelled
- This system uses your current Nifty constituents, not historical constituents

Backtest results are for cold-start calibration only.
Live performance is the only reliable measure of a strategy's edge.
`;
}

module.exports = { generateSurvivorshipNote };
```

---

### Step 6.A.4 — Backtest Runner

**File: `src/backtest/backtestRunner.js`**

```javascript
const Agent = require('../models/Agent');
const Order = require('../models/Order');
const Instrument = require('../models/Instrument');
const { getCandlesAsOf, getSimulatedEntryPrice } = require('./pointInTime');
const { getRegimeForDate } = require('./historicalRegimes');
const { computeFitScore } = require('../agents/fitScore');
const { applySlippage, computePnl } = require('../utils/slippage');
const { generateSurvivorshipNote } = require('./survivorshipNote');
const { generateOrderId } = require('../utils/orderId');

/**
 * Run a full historical backtest for a single agent.
 *
 * IMPORTANT:
 * - All results saved with isHistorical: true
 * - Never mix with live orders in analytics queries
 * - Apply 40% haircut to all results before decision-making
 */
async function runBacktest(agentId, options = {}) {
  const {
    startDate = new Date('2023-01-01'),
    endDate = new Date('2024-12-31'),
    symbols = null,  // null = agent's full scanUniverse
  } = options;

  const agent = await Agent.findOne({ agentId });
  if (!agent) throw new Error(`Agent ${agentId} not found`);

  if (agent.backtestReliability === 'LOW') {
    console.warn(`[Backtest] ${agent.name}: reliability is LOW — backtest results will be misleading`);
    console.warn(`[Backtest] Agents that trade on news cannot be reliably backtested. Use live data only.`);
  }

  console.log(`[Backtest] Starting for ${agent.name} from ${startDate.toDateString()} to ${endDate.toDateString()}`);

  const instruments = symbols
    ? await Instrument.find({ symbol: { $in: symbols } })
    : await Instrument.find({});

  const backtestOrders = [];
  let scanDate = new Date(startDate);

  // Walk forward day by day (skip weekends)
  while (scanDate <= endDate) {
    const dayOfWeek = scanDate.getDay();
    if (dayOfWeek === 0 || dayOfWeek === 6) {
      scanDate = new Date(scanDate.getTime() + 86400000);
      continue;
    }

    const regime = await getRegimeForDate(scanDate);

    // Skip if agent is not designed for this regime
    if (agent.marketRegime !== 'ALL' && agent.marketRegime !== regime) {
      scanDate = new Date(scanDate.getTime() + 86400000);
      continue;
    }

    // Scan each instrument
    for (const inst of instruments) {
      // Skip if already have open backtest position in this symbol
      const alreadyOpen = backtestOrders.find(
        o => o.symbol === inst.symbol && o.status === 'OPEN' && o.entryDate <= scanDate
      );
      if (alreadyOpen) continue;

      const candles = await getCandlesAsOf(inst.symbol, scanDate, 60);
      if (candles.length < 30) continue;

      const fitResult = computeFitScore(agent, inst);
      if (fitResult.disqualified || fitResult.score < (agent.strategy.params?.get?.('minFitScore') || 60)) continue;

      // Run simplified technical setup check
      const signal = checkSetupAtDate(agent, candles, scanDate);
      if (!signal) continue;

      // Simulate entry at next day's open
      const marketCap = inst.marketCap || 'LARGE';
      const { effectiveEntryPrice } = applySlippage({
        entryPrice: signal.entryPrice,
        stopLoss: signal.stopLoss,
        marketCap,
      });

      const order = {
        orderId: `BT-${generateOrderId(agentId)}`,
        agentId,
        symbol: inst.symbol,
        setup: signal.setup,
        entryDate: scanDate,
        entryPrice: signal.entryPrice,
        effectiveEntryPrice,
        stopLoss: signal.stopLoss,
        target1: signal.target1,
        target2: signal.target2,
        riskReward: signal.riskReward,
        fitScoreAtEntry: fitResult.score,
        status: 'OPEN',
        isHistorical: true,
        dataSource: 'BACKTEST',
        marketAtEntry: { niftyBias: regime },
        priceSnapshots: [],
      };

      backtestOrders.push(order);
    }

    // Check all open backtest orders for this date
    for (const order of backtestOrders.filter(o => o.status === 'OPEN')) {
      const orderCandles = await getCandlesAsOf(order.symbol, scanDate, 1);
      if (orderCandles.length === 0) continue;

      const todayClose = orderCandles[orderCandles.length - 1].close;

      // Stop loss hit
      if (todayClose <= order.stopLoss) {
        const { pnlPct } = computePnl(order.effectiveEntryPrice, todayClose, 'LARGE');
        order.status = 'STOPPED_OUT';
        order.exitDate = scanDate;
        order.exitPrice = todayClose;
        order.pnlPct = pnlPct;
        order.holdingDays = Math.ceil((scanDate - order.entryDate) / 86400000);
        continue;
      }

      // Target 2 hit
      if (todayClose >= order.target2) {
        const { pnlPct } = computePnl(order.effectiveEntryPrice, todayClose, 'LARGE');
        order.status = 'TARGET2_HIT';
        order.exitDate = scanDate;
        order.exitPrice = todayClose;
        order.pnlPct = pnlPct;
        order.holdingDays = Math.ceil((scanDate - order.entryDate) / 86400000);
        continue;
      }

      // Max holding period exceeded
      const daysSinceEntry = Math.ceil((scanDate - order.entryDate) / 86400000);
      if (daysSinceEntry > agent.holdingDays.max) {
        const { pnlPct } = computePnl(order.effectiveEntryPrice, todayClose, 'LARGE');
        order.status = 'EXPIRED';
        order.exitDate = scanDate;
        order.exitPrice = todayClose;
        order.pnlPct = pnlPct;
        order.holdingDays = daysSinceEntry;
      }
    }

    scanDate = new Date(scanDate.getTime() + 86400000);
  }

  // Save all completed orders to MongoDB
  const closedOrders = backtestOrders.filter(o => o.status !== 'OPEN');
  await Order.insertMany(closedOrders, { ordered: false });

  // Compute summary stats
  const wins = closedOrders.filter(o => o.pnlPct > 0);
  const losses = closedOrders.filter(o => o.pnlPct < 0);
  const grossGain = wins.reduce((s, o) => s + o.pnlPct, 0);
  const grossLoss = Math.abs(losses.reduce((s, o) => s + o.pnlPct, 0));

  const report = {
    agentId,
    agentName: agent.name,
    period: { start: startDate, end: endDate },
    totalTrades: closedOrders.length,
    wins: wins.length,
    losses: losses.length,
    winRate: closedOrders.length ? wins.length / closedOrders.length : 0,
    profitFactor: grossLoss > 0 ? grossGain / grossLoss : grossGain > 0 ? 999 : 0,
    avgWinPct: wins.length ? grossGain / wins.length : 0,
    avgLossPct: losses.length ? grossLoss / losses.length : 0,

    // Apply 40% haircut for decision-making
    adjustedWinRate: closedOrders.length ? (wins.length / closedOrders.length) * 0.6 : 0,
    adjustedProfitFactor: grossLoss > 0 ? (grossGain / grossLoss) * 0.6 : 0,

    survivorshipNote: generateSurvivorshipNote(
      instruments.map(i => i.symbol),
      `${startDate.toDateString()} – ${endDate.toDateString()}`
    ),

    backtestReliability: agent.backtestReliability,
    isReliable: agent.backtestReliability === 'HIGH',
  };

  console.log(`[Backtest] ${agent.name}: ${report.totalTrades} trades, WR ${(report.winRate*100).toFixed(1)}%, PF ${report.profitFactor.toFixed(2)} (adj: ${report.adjustedProfitFactor.toFixed(2)})`);

  return report;
}

/**
 * Simplified setup checker — returns signal or null.
 * This is a placeholder: replace with the actual technical logic per agent.
 * Each agent type needs its own check function here.
 */
function checkSetupAtDate(agent, candles, date) {
  // TODO: Implement per-agent technical checks
  // VCP: check for contracting ranges + volume dry-up
  // Breakout: check for tight consolidation + breakout bar
  // Oversold: check RSI < 30 + support level
  // etc.
  return null; // placeholder
}

module.exports = { runBacktest };
```

---

## Part B — Scale to 20 Agents

### Step 6.B.1 — Seed All 20 Agents

Create `src/seeds/seedAllAgents.js` with the full 20-agent roster from `MASTER.md`. The structure mirrors the 5-agent seed in Phase 1 — apply the same seed pattern for all remaining 15 agents.

Key agents to add:
- `agent_03_trend` — Trend Rider (Bullish)
- `agent_05_earnings` — Post-Earnings Momentum (Bullish)
- `agent_06_cash` — Cash Sentinel (special — always DORMANT unless market crashes)
- `agent_08_fortress` — Quality Fortress (Bearish/Defensive)
- `agent_09_bearflag` — Bear Flag Fader (Bearish)
- `agent_10_rotator` — Sector Rotator (Bearish/Volatile)
- `agent_11_range` — Range Trader (Volatile)
- `agent_13_news` — News Catalyst (Volatile, LOW backtest reliability)
- `agent_14_volume` — Volume Spike Hunter (Volatile)
- `agent_15_orb` — ORB Player (Volatile, LOW backtest reliability)
- `agent_16_smallcap` — Small Cap Rocket (All-weather)
- `agent_17_expiry` — FnO Expiry Trader (All-weather)
- `agent_18_global` — Global Sync (All-weather)
- `agent_19_multitf` — Multi-TF Confluence (All-weather)
- `agent_20_contrarian` — Contrarian Fader (All-weather)

### Cash Sentinel Setup Notes

```javascript
// Agent 6 — Cash Sentinel is special
// It NEVER generates signals
// It exists as a benchmark: any agent with profitFactor < 1.2 is performing worse than doing nothing
{
  agentId: 'agent_06_cash',
  name: 'Cash Sentinel',
  marketRegime: 'ALL',
  status: 'DORMANT',  // Only activated during extreme market stress
  strategy: {
    description: `I am the benchmark agent. I hold cash and generate zero signals.
My profitFactor is always exactly 1.0 by definition.
Any agent underperforming me after 50 trades should be on probation.`,
    params: {},
    learningNotes: [],
    activationConditions: 'Activate only when Nifty drops >15% in 30 days and VIX > 28',
  },
  constitution: {
    coreIdentity: 'I hold cash. I never trade. I am the bar everyone else must beat.',
    inviolableRules: ['Never generate a signal', 'Never be eliminated'],
  },
  isBacktestable: false,
  backtestReliability: 'LOW',
}
```

### Parallel Execution with Concurrency Control

```javascript
// src/agents/parallelRunner.js
// When running 20 agents, control concurrency to avoid API rate limits

const pLimit = require('p-limit');

async function runAgentsWithConcurrencyLimit(agents, marketContext, concurrency = 5) {
  const limit = pLimit(concurrency);

  const results = await Promise.all(
    agents.map(agent => limit(() => runSubAgent(agent, marketContext)))
  );

  return results.filter(Boolean);
}
```

```bash
npm install p-limit
```

---

## Part C — WebSocket Real-Time Updates

### Step 6.C.1 — WebSocket Setup

```bash
npm install ws
```

**File: `src/realtime/wsServer.js`**

```javascript
const WebSocket = require('ws');

let wss;
const clients = new Set();

function initWebSocket(server) {
  wss = new WebSocket.Server({ server });

  wss.on('connection', (ws) => {
    clients.add(ws);
    console.log('[WS] Client connected');

    ws.on('close', () => {
      clients.delete(ws);
      console.log('[WS] Client disconnected');
    });
  });

  console.log('[WS] WebSocket server initialised');
}

/**
 * Broadcast an event to all connected clients.
 * Called from cron jobs when something happens.
 */
function broadcast(eventType, data) {
  const message = JSON.stringify({ type: eventType, data, timestamp: new Date() });
  clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  });
}

// Event types used in the system:
// 'REGIME_UPDATED'       — synthesis morning run complete
// 'SIGNAL_GENERATED'     — sub-agent produced a signal
// 'ORDER_CREATED'        — synthesis approved a trade
// 'ORDER_CLOSED'         — EOD cron closed a trade
// 'POST_MORTEM_READY'    — post-mortem generated
// 'AGENT_STATUS_CHANGED' — probation/elimination
// 'CONVERGENCE_ALERT'    — agents becoming too similar

module.exports = { initWebSocket, broadcast };
```

**In `src/app.js`:**

```javascript
const { initWebSocket } = require('./realtime/wsServer');
const server = app.listen(PORT, () => {
  initWebSocket(server);
  console.log(`Server running on port ${PORT}`);
});
```

**Add broadcasts in key places:**

```javascript
// In synthesisAgent.js, after regime detection:
const { broadcast } = require('../realtime/wsServer');
broadcast('REGIME_UPDATED', { regime: decision.regime, confidence: decision.regimeConfidence });

// In eodPriceCheck.js, after closing an order:
broadcast('ORDER_CLOSED', { orderId: order.orderId, symbol: order.symbol, pnlPct: order.pnlPct });

// In postMortem.js, after generating:
broadcast('POST_MORTEM_READY', { orderId: order.orderId, agentId: order.agentId });
```

---

## Part D — Telegram Alerts

### Step 6.D.1 — Telegram Bot Setup

```bash
npm install node-telegram-bot-api
```

1. Create a bot via @BotFather on Telegram → get `BOT_TOKEN`
2. Get your personal `CHAT_ID` (message @userinfobot)
3. Add to `.env`:

```
TELEGRAM_BOT_TOKEN=1234567890:ABCDEF...
TELEGRAM_CHAT_ID=987654321
```

**File: `src/realtime/telegram.js`**

```javascript
const TelegramBot = require('node-telegram-bot-api');

const bot = process.env.TELEGRAM_BOT_TOKEN
  ? new TelegramBot(process.env.TELEGRAM_BOT_TOKEN, { polling: false })
  : null;

async function sendAlert(message) {
  if (!bot || !process.env.TELEGRAM_CHAT_ID) {
    console.log('[Telegram] Alert (not sent — no token):', message);
    return;
  }

  try {
    await bot.sendMessage(process.env.TELEGRAM_CHAT_ID, message, { parse_mode: 'Markdown' });
  } catch (err) {
    console.error('[Telegram] Send failed:', err.message);
  }
}

// Pre-built alert templates
const alerts = {
  regimeChanged: (regime, confidence) =>
    `📊 *Market Regime: ${regime}*\nConfidence: ${(confidence * 100).toFixed(0)}%`,

  orderCreated: (order) =>
    `📈 *New Trade: ${order.symbol}*\nAgent: ${order.agentName}\nSetup: ${order.setup}\nEntry: ₹${order.effectiveEntryPrice.toFixed(2)}\nR:R: ${order.riskReward?.toFixed(1)}`,

  orderClosed: (order) =>
    `${order.pnlPct > 0 ? '✅' : '❌'} *${order.symbol} Closed*\nP&L: ${order.pnlPct > 0 ? '+' : ''}${order.pnlPct?.toFixed(2)}%\nStatus: ${order.status}\nAgent: ${order.agentId}`,

  agentProbation: (agent) =>
    `⚠️ *Agent on Probation*\n${agent.name}\nReason: ${agent.probationReason}\nTrades: ${agent.performance.totalTrades} | PF: ${agent.performance.profitFactor?.toFixed(2)}`,

  agentEliminated: (agent) =>
    `🚫 *Agent Eliminated*\n${agent.name}\nReason: ${agent.eliminationReason}`,

  convergenceAlert: (agentNames, similarity) =>
    `⚡ *Convergence Alert*\n${agentNames.join(' + ')}\nSimilarity: ${(similarity * 100).toFixed(0)}%\nStrategy divergence required`,

  circuitBreakerOpen: (name) =>
    `🔴 *Circuit Breaker OPEN: ${name}*\nAll ${name} API calls blocked for 1 hour`,

  weeklyDigest: (stats) =>
    `📆 *Weekly Digest*\nTrades: ${stats.totalTrades}\nWin Rate: ${(stats.winRate * 100).toFixed(1)}%\nBest: ${stats.bestAgent}\nWorst: ${stats.worstAgent}`,
};

module.exports = { sendAlert, alerts };
```

---

## Part E — A/B Agent Variants

### When to Create an A/B Variant

Create a variant when:
- An agent has been on probation for 2+ weeks
- You have a hypothesis about what would fix it (e.g., tighter VIX filter)
- You want to test the hypothesis without abandoning the current strategy

### How Variants Work

```javascript
// A/B variant naming convention:
// agent_01_vcp_v2_tighterVix   ← Explicit variant label
// agent_01_vcp_v2_lowerRR      ← Different hypothesis

// In MongoDB, variants are full Agent documents with:
//   isVariant: true
//   parentAgentId: 'agent_01_vcp'
//   variantHypothesis: 'Does tighter VIX filter (17 vs 20) improve performance?'
//   variantStartDate: Date

// After 30 trades each:
//   Compare parent vs variant on same metrics
//   If variant clearly wins (PF > parent + 20%), promote variant
//   If parent wins, discard variant, note learnings
```

**Add to Agent schema:**

```javascript
// In Agent.js schema, add:
isVariant: { type: Boolean, default: false },
parentAgentId: String,
variantHypothesis: String,
variantStartDate: Date,
```

**Synthesis agent handles variants correctly** — activate both parent and variant during testing window, but approve maximum one trade per day across the pair (to avoid skewing portfolio toward one hypothesis).

---

## Part F — Circuit Breaker Hardening

### Enhanced Circuit Breaker with Auto-Reset

```javascript
// Update src/utils/circuitBreaker.js

class EnhancedCircuitBreaker {
  constructor(name, { maxCalls = 500, windowMs = 3600000, autoResetMs = 3600000 } = {}) {
    this.name = name;
    this.maxCalls = maxCalls;
    this.windowMs = windowMs;
    this.autoResetMs = autoResetMs;
    this.callTimestamps = [];
    this.isOpen = false;
    this.openedAt = null;
  }

  check() {
    // Auto-reset after window
    if (this.isOpen && (Date.now() - this.openedAt) > this.autoResetMs) {
      this.reset();
    }

    const now = Date.now();
    this.callTimestamps = this.callTimestamps.filter(t => now - t < this.windowMs);

    if (this.callTimestamps.length >= this.maxCalls) {
      if (!this.isOpen) {
        this.isOpen = true;
        this.openedAt = now;
        const { sendAlert, alerts } = require('../realtime/telegram');
        sendAlert(alerts.circuitBreakerOpen(this.name));
      }
      return false;
    }

    this.callTimestamps.push(now);
    return true;
  }

  reset() {
    this.isOpen = false;
    this.openedAt = null;
    this.callTimestamps = [];
    console.log(`[CircuitBreaker] ${this.name} auto-reset`);
  }

  getStatus() {
    return {
      name: this.name,
      isOpen: this.isOpen,
      callsInWindow: this.callTimestamps.filter(t => Date.now() - t < this.windowMs).length,
      maxCalls: this.maxCalls,
    };
  }
}
```

---

## Phase 6 Testing Checklist

```
BACKTESTING:
□ Historical regimes pre-computed for full backtest period
□ getCandlesAsOf strictly returns data only up to the scan date
□ getEarningsAsOf strictly returns only known events at scan date
□ Backtest orders saved with isHistorical: true
□ No live analytics query runs without isHistorical: false filter
□ Survivorship bias note is attached to every backtest report
□ 40% haircut is applied to all reported backtest metrics
□ Agent backtestReliability = LOW never generates elimination decisions
□ Backtest win rate for 2 known good agents looks plausible (40–60% range)
□ Backtest profit factor WITHOUT haircut is above 2.0 for viable strategies

SCALE TO 20 AGENTS:
□ All 20 agent documents seeded correctly
□ Cash Sentinel never generates signals
□ Concurrency limiter prevents >5 simultaneous Claude API calls
□ Daily cost stays below $2 with 20 agents (batch API enabled)
□ Synthesis correctly dormants regime-incompatible agents
□ Convergence detection runs across all 20 agents

WEBSOCKET:
□ Browser receives REGIME_UPDATED event at 09:30
□ Browser receives ORDER_CREATED event in real-time
□ Browser receives ORDER_CLOSED event from EOD cron
□ Dashboard auto-refreshes on WebSocket event
□ WebSocket reconnects after connection drop

TELEGRAM:
□ Test alert sends correctly to your chat
□ New order notification arrives within 30 seconds of synthesis
□ Order closed notification arrives correctly
□ Circuit breaker alert fires correctly
□ Weekly digest arrives Friday evening

A/B VARIANTS:
□ Variant agent is created with correct parentAgentId
□ Synthesis activates both parent and variant during test window
□ Only one trade per day approved across parent + variant pair
□ Variant comparison report generated after 30 trades each

CIRCUIT BREAKER:
□ Auto-reset fires after 1 hour
□ Telegram alert fires when circuit opens
□ Status endpoint shows current call counts
```

---

## Final Architecture Reminder

After Phase 6, the complete system runs automatically every market day:

```
06:00  Data pipeline (NSE + News + Earnings) — no LLM
09:30  Synthesis Opus: regime + agent activation
09:45  5–20 Sub-agents Sonnet: parallel signal generation
10:15  Synthesis Opus: signal review + order creation
16:15  EOD cron: stop/target evaluation — no LLM
17:00  Synthesis Opus: post-mortems for closed trades
17:30  Synthesis Opus: weekly review (Fridays only)
1st Sun Monthly stock personality reclassification — no LLM
```

Total human intervention needed per day: **read the morning Telegram digest and review the post-mortem feed.** Everything else is autonomous.

The system is complete when agents are generating signals, learning from trades, and you can make a data-driven decision about which strategies have a genuine edge on Indian equities — backed by months of evidence, not backtest fantasy.
