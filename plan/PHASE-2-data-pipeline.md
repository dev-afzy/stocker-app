# Phase 2 — Data Pipeline
## NSE Data Sources, News, Earnings Guard, Stock Personality, EOD Cron

> **Prerequisite:** Phase 1 complete and all models tested  
> **Estimated time:** 1–2 weeks  
> **Goal:** Reliable data infrastructure before any AI is added. Verify data quality manually for 1 week before Phase 3.

---

## Critical Rule for This Phase

**Build the data pipeline first. Verify it manually for one full week. Then — and only then — add the AI layer in Phase 3.**

Post-mortems are only as good as the data fed to Opus. If news context is missing, wrong attribution happens. If earnings data is stale, agents take gap-risk trades. Bad data → confident wrong learning → agents get worse over time.

---

## File Structure

```
stocker-app/
├── src/
│   ├── cron/
│   │   ├── dailyRunner.js          ← Master cron scheduler
│   │   ├── marketContext.js        ← 06:00 IST job
│   │   ├── earningsGuard.js        ← 06:30 IST job
│   │   └── eodPriceCheck.js        ← 16:15 IST job
│   ├── services/
│   │   ├── nse/
│   │   │   ├── nseClient.js        ← NSE API session handler
│   │   │   ├── announcements.js    ← Corporate announcements
│   │   │   ├── fiiDii.js           ← FII/DII flow
│   │   │   ├── eventCalendar.js    ← Earnings calendar
│   │   │   └── sectorIndices.js    ← Sector performance
│   │   ├── news/
│   │   │   └── googleNews.js       ← Google News RSS
│   │   ├── fundamentals/
│   │   │   └── screener.js         ← Screener.in scraper
│   │   └── personality/
│   │       └── stockPersonality.js ← Monthly personality classifier
│   └── utils/
│       ├── circuitBreaker.js       ← API call protection
│       └── earningsGuardUtil.js    ← hasEarningsRisk()
```

---

## Step 2.1 — NSE Client (Session Handling)

The NSE API requires a valid session cookie — the same challenge already solved for the Groww crumb in stocker-app. Apply the same pattern here.

**File: `src/services/nse/nseClient.js`**

```javascript
const axios = require('axios');

const NSE_BASE = 'https://www.nseindia.com';
let nseSession = null;
let sessionFetchedAt = null;
const SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes

async function getNSESession() {
  const now = Date.now();
  if (nseSession && sessionFetchedAt && (now - sessionFetchedAt) < SESSION_TTL_MS) {
    return nseSession;
  }

  // Fetch homepage to get session cookies
  const resp = await axios.get(NSE_BASE, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
      'Accept': 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-IN,en;q=0.9',
    },
    timeout: 10000,
  });

  const cookies = resp.headers['set-cookie'];
  nseSession = cookies ? cookies.map(c => c.split(';')[0]).join('; ') : '';
  sessionFetchedAt = now;

  console.log('[NSE] Session refreshed');
  return nseSession;
}

async function nseGet(path, params = {}) {
  const session = await getNSESession();
  const url = `${NSE_BASE}${path}`;

  const resp = await axios.get(url, {
    params,
    headers: {
      'Cookie': session,
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      'Accept': 'application/json',
      'Referer': NSE_BASE,
      'X-Requested-With': 'XMLHttpRequest',
    },
    timeout: 15000,
  });

  return resp.data;
}

module.exports = { nseGet };
```

---

## Step 2.2 — Circuit Breaker

**File: `src/utils/circuitBreaker.js`**

```javascript
/**
 * Prevents runaway API call loops.
 * If calls exceed threshold within window, blocks all calls and alerts.
 */
class CircuitBreaker {
  constructor(name, { maxCalls = 500, windowMs = 3600000 } = {}) {
    this.name = name;
    this.maxCalls = maxCalls;
    this.windowMs = windowMs;
    this.callTimestamps = [];
    this.isOpen = false;
  }

  check() {
    const now = Date.now();
    // Remove timestamps outside window
    this.callTimestamps = this.callTimestamps.filter(t => now - t < this.windowMs);

    if (this.callTimestamps.length >= this.maxCalls) {
      if (!this.isOpen) {
        this.isOpen = true;
        console.error(`[CircuitBreaker] ${this.name} OPEN — ${this.maxCalls} calls exceeded in 1 hour. All calls blocked.`);
        // TODO Phase 5: Telegram alert here
      }
      return false; // block
    }

    this.callTimestamps.push(now);
    return true; // allow
  }

  reset() {
    this.isOpen = false;
    this.callTimestamps = [];
    console.log(`[CircuitBreaker] ${this.name} RESET`);
  }
}

const growwBreaker = new CircuitBreaker('Groww', { maxCalls: 500, windowMs: 3600000 });
const nseBreaker   = new CircuitBreaker('NSE',   { maxCalls: 300, windowMs: 3600000 });

module.exports = { growwBreaker, nseBreaker };
```

---

## Step 2.3 — NSE Announcements

**File: `src/services/nse/announcements.js`**

```javascript
const { nseGet } = require('./nseClient');
const { nseBreaker } = require('../../utils/circuitBreaker');

/**
 * Fetch corporate announcements for a symbol.
 * Returns board meetings, results dates, insider trading, pledging.
 */
async function fetchAnnouncements(symbol) {
  if (!nseBreaker.check()) return [];

  try {
    const data = await nseGet('/api/corporate-announcements', {
      index: 'equities',
      symbol: symbol.toUpperCase(),
    });

    return (data || []).map(ann => ({
      symbol,
      headline: ann.headline || ann.desc,
      category: ann.category,
      date: new Date(ann.date || ann.an_dt),
      attachmentUrl: ann.attchmntFile,
    }));
  } catch (err) {
    console.error(`[NSE Announcements] ${symbol}: ${err.message}`);
    return [];
  }
}

module.exports = { fetchAnnouncements };
```

---

## Step 2.4 — NSE FII/DII Flow

**File: `src/services/nse/fiiDii.js`**

```javascript
const { nseGet } = require('./nseClient');
const MarketContextHistory = require('../../models/MarketContextHistory');

async function fetchFiiDiiFlow() {
  try {
    const data = await nseGet('/api/fiidiiTradeReact');
    if (!data) return null;

    // NSE returns array — first row is usually today's data
    const today = data[0];
    return {
      date: new Date(),
      fiiNetCr: today?.fii_netDiiNet || 0,
      fiiActivity: classifyActivity(today?.fii_netDiiNet),
      diiNetCr: today?.dii_netDiiNet || 0,
      diiActivity: classifyActivity(today?.dii_netDiiNet),
    };
  } catch (err) {
    console.error('[FII/DII]', err.message);
    return null;
  }
}

function classifyActivity(netCr) {
  if (!netCr) return 'NEUTRAL';
  const val = parseFloat(netCr);
  if (val > 500) return 'BUYING';
  if (val < -500) return 'SELLING';
  return 'NEUTRAL';
}

module.exports = { fetchFiiDiiFlow };
```

---

## Step 2.5 — NSE Event Calendar (Earnings Guard)

**File: `src/services/nse/eventCalendar.js`**

```javascript
const { nseGet } = require('./nseClient');
const EarningsCalendar = require('../../models/EarningsCalendar');
const dayjs = require('dayjs');

async function refreshEarningsCalendar() {
  try {
    const data = await nseGet('/api/event-calendar');
    if (!data || !Array.isArray(data)) return;

    let upserted = 0;
    for (const event of data) {
      const symbol = event.symbol;
      const eventDate = new Date(event.date || event.exDate);
      const eventType = mapEventType(event.purpose || event.subject);

      await EarningsCalendar.updateOne(
        { symbol, eventDate, eventType },
        { $set: { symbol, eventDate, eventType, quarter: event.series, source: 'NSE_API', fetchedAt: new Date() } },
        { upsert: true }
      );
      upserted++;
    }

    console.log(`[Earnings Calendar] Refreshed ${upserted} events`);
  } catch (err) {
    console.error('[Earnings Calendar]', err.message);
  }
}

function mapEventType(purpose) {
  if (!purpose) return 'OTHER';
  const p = purpose.toLowerCase();
  if (p.includes('results') || p.includes('financials')) return 'RESULTS';
  if (p.includes('board meeting') || p.includes('board of directors')) return 'BOARD_MEETING';
  if (p.includes('dividend')) return 'DIVIDEND';
  if (p.includes('split') || p.includes('bonus')) return 'SPLIT';
  return 'OTHER';
}

module.exports = { refreshEarningsCalendar };
```

---

## Step 2.6 — Earnings Guard Utility

**File: `src/utils/earningsGuardUtil.js`**

```javascript
const EarningsCalendar = require('../models/EarningsCalendar');
const dayjs = require('dayjs');

const DANGER_WINDOW_BEFORE = 2;   // days before event
const DANGER_WINDOW_AFTER  = 10;  // days after event

/**
 * Check if a symbol has any earnings/board meeting risk near the entry date.
 * Always call this before approving an order signal.
 */
async function hasEarningsRisk(symbol, entryDate = new Date()) {
  const start = dayjs(entryDate).subtract(DANGER_WINDOW_BEFORE, 'day').toDate();
  const end   = dayjs(entryDate).add(DANGER_WINDOW_AFTER, 'day').toDate();

  const events = await EarningsCalendar.find({
    symbol: symbol.toUpperCase(),
    eventDate: { $gte: start, $lte: end },
    eventType: { $in: ['RESULTS', 'BOARD_MEETING'] },
  });

  if (events.length === 0) return { hasRisk: false };

  return {
    hasRisk: true,
    detail: events.map(e =>
      `${e.eventType} on ${dayjs(e.eventDate).format('DD-MMM-YYYY')}`
    ).join(', '),
    events,
  };
}

module.exports = { hasEarningsRisk };
```

---

## Step 2.7 — NSE Sector Indices

**File: `src/services/nse/sectorIndices.js`**

```javascript
const { nseGet } = require('./nseClient');

const SECTOR_INDICES = [
  'NIFTY IT', 'NIFTY BANK', 'NIFTY AUTO', 'NIFTY PHARMA',
  'NIFTY FMCG', 'NIFTY METAL', 'NIFTY REALTY', 'NIFTY ENERGY',
  'NIFTY INFRA', 'NIFTY MEDIA', 'NIFTY PSU BANK',
];

async function fetchSectorPerformance(niftyBasePrice) {
  try {
    const data = await nseGet('/api/allIndices');
    const indices = data?.data || [];

    const sectors = indices
      .filter(i => SECTOR_INDICES.includes(i.indexSymbol))
      .map(i => ({
        name: i.indexSymbol,
        price: i.last,
        change1D: i.percentChange,
        yearHigh: i.yearHigh,
        yearLow: i.yearLow,
      }));

    // Sort by 1-day performance to find leading sector
    sectors.sort((a, b) => b.change1D - a.change1D);

    return {
      leading: sectors[0] || null,
      lagging: sectors[sectors.length - 1] || null,
      all: sectors,
    };
  } catch (err) {
    console.error('[Sector Indices]', err.message);
    return { leading: null, lagging: null, all: [] };
  }
}

module.exports = { fetchSectorPerformance };
```

---

## Step 2.8 — Google News RSS

**File: `src/services/news/googleNews.js`**

```javascript
const axios = require('axios');
const xml2js = require('xml2js');
const dayjs = require('dayjs');

/**
 * Fetch last 5 news articles for a symbol from Google News RSS.
 * No API key required. Good coverage for Indian markets.
 *
 * IMPORTANT: Store headlines at scan time.
 * Post-mortems need news from the trade date, not today's news.
 */
async function fetchNewsForSymbol(symbol, companyName = '') {
  const query = encodeURIComponent(`${symbol} NSE India`);
  const url = `https://news.google.com/rss/search?q=${query}&hl=en-IN&gl=IN&ceid=IN:en`;

  try {
    const resp = await axios.get(url, { timeout: 8000 });
    const parsed = await xml2js.parseStringPromise(resp.data);
    const items = parsed?.rss?.channel?.[0]?.item || [];

    return items.slice(0, 5).map(item => ({
      title: item.title?.[0] || '',
      source: item.source?.[0]?._ || '',
      publishedAt: item.pubDate?.[0] ? new Date(item.pubDate[0]) : null,
      link: item.link?.[0] || '',
    }));
  } catch (err) {
    console.error(`[Google News] ${symbol}: ${err.message}`);
    return [];
  }
}

/**
 * Fetch news for multiple symbols with 200ms delay between calls.
 */
async function fetchNewsForSymbols(symbols) {
  const results = {};
  for (const symbol of symbols) {
    results[symbol] = await fetchNewsForSymbol(symbol);
    await new Promise(r => setTimeout(r, 200)); // rate limit
  }
  return results;
}

module.exports = { fetchNewsForSymbol, fetchNewsForSymbols };
```

---

## Step 2.9 — Market Context Builder

**File: `src/cron/marketContext.js`**

```javascript
const { nseGet } = require('../services/nse/nseClient');
const { fetchFiiDiiFlow } = require('../services/nse/fiiDii');
const { fetchSectorPerformance } = require('../services/nse/sectorIndices');
const { fetchNewsForSymbols } = require('../services/news/googleNews');
const MarketContextHistory = require('../models/MarketContextHistory');
const Instrument = require('../models/Instrument');

async function buildMarketContext() {
  console.log('[MarketContext] Starting 06:00 IST job');

  try {
    // 1. Fetch Nifty 50 data
    const niftyData = await nseGet('/api/allIndices');
    const nifty50 = niftyData?.data?.find(i => i.indexSymbol === 'NIFTY 50');

    // 2. Fetch VIX
    const indiaVix = niftyData?.data?.find(i => i.indexSymbol === 'INDIA VIX');

    // 3. FII/DII
    const fiiDii = await fetchFiiDiiFlow();

    // 4. Sector performance
    const sectors = await fetchSectorPerformance(nifty50?.last);

    // 5. All active watchlist symbols
    const instruments = await Instrument.find({ 'universeFlags.isNifty50Core': true });
    const symbols = instruments.map(i => i.symbol);

    // 6. News for watchlist
    const news = await fetchNewsForSymbols(symbols);

    const context = {
      date: new Date(),
      niftyPrice: nifty50?.last,
      niftyChange1D: nifty50?.percentChange,
      niftyYearHigh: nifty50?.yearHigh,
      niftyYearLow: nifty50?.yearLow,
      vix: indiaVix?.last,
      fiiActivity: fiiDii?.fiiActivity || 'NEUTRAL',
      fiiNetCr: fiiDii?.fiiNetCr || 0,
      diiActivity: fiiDii?.diiActivity || 'NEUTRAL',
      diiNetCr: fiiDii?.diiNetCr || 0,
      leadingSector: sectors.leading?.name,
      laggingSector: sectors.lagging?.name,
      sectorData: sectors.all,
      newsSnapshot: news,
      rawData: { nifty50, indiaVix, fiiDii, sectors },
    };

    // Store in MongoDB
    await MarketContextHistory.create(context);
    console.log(`[MarketContext] Saved — Nifty: ${context.niftyPrice}, VIX: ${context.vix}`);

    return context;
  } catch (err) {
    console.error('[MarketContext] Failed:', err.message);
    return null;
  }
}

module.exports = { buildMarketContext };
```

---

## Step 2.10 — EOD Price Check Cron

**File: `src/cron/eodPriceCheck.js`**

```javascript
const Order = require('../models/Order');
const Instrument = require('../models/Instrument');
const { computePnl } = require('../utils/slippage');
const { growwBreaker } = require('../utils/circuitBreaker');
// Import your existing Groww price fetcher from stocker-app
const { getQuote } = require('../services/groww/quotes');

async function runEODPriceCheck() {
  console.log('[EOD] Starting 16:15 IST price check');

  // Get all OPEN orders
  const openOrders = await Order.find({ status: 'OPEN', isHistorical: false });
  if (openOrders.length === 0) {
    console.log('[EOD] No open orders');
    return;
  }

  console.log(`[EOD] Checking ${openOrders.length} open orders`);

  for (const order of openOrders) {
    if (!growwBreaker.check()) {
      console.error('[EOD] Circuit breaker open — stopping EOD check');
      break;
    }

    try {
      const quote = await getQuote(order.symbol);
      if (!quote || !quote.lastPrice) continue;

      const currentPrice = quote.lastPrice;

      // Add price snapshot
      order.priceSnapshots.push({
        date: new Date(),
        price: currentPrice,
        dayChange: quote.pChange,
      });

      // Check stop loss
      if (currentPrice <= order.effectiveEntryPrice * (1 + order.stopLoss / order.entryPrice - 1)) {
        // More precisely:
        if (currentPrice <= order.stopLoss) {
          await closeOrder(order, currentPrice, 'STOPPED_OUT', 'Stop loss triggered');
          continue;
        }
      }

      // Check Target 1
      if (currentPrice >= order.target1 && order.status === 'OPEN') {
        order.status = 'TARGET1_HIT';
        console.log(`[EOD] Target 1 hit: ${order.symbol} at ₹${currentPrice}`);
      }

      // Check Target 2
      if (currentPrice >= order.target2 && order.status === 'TARGET1_HIT') {
        await closeOrder(order, currentPrice, 'TARGET2_HIT', 'Target 2 reached');
        continue;
      }

      // Re-validate pattern (check if setup is still valid)
      const patternStillValid = await validatePattern(order);
      if (!patternStillValid && order.status === 'OPEN') {
        order.patternValid = false;
        order.patternInvalidatedAt = new Date();
        await closeOrder(order, currentPrice, 'EXPIRED', 'Pattern invalidated — setup broke down');
        continue;
      }

      await order.save();

      // 100ms delay between API calls
      await new Promise(r => setTimeout(r, 100));

    } catch (err) {
      console.error(`[EOD] Error checking ${order.symbol}:`, err.message);
    }
  }

  console.log('[EOD] Price check complete');
}

async function closeOrder(order, exitPrice, status, exitReason) {
  const instrument = await Instrument.findOne({ symbol: order.symbol });
  const marketCap = instrument?.marketCap || 'LARGE';

  const { pnlPct } = computePnl(order.effectiveEntryPrice, exitPrice, marketCap);

  order.status = status;
  order.exitDate = new Date();
  order.exitPrice = exitPrice;
  order.exitReason = exitReason;
  order.holdingDays = Math.ceil((order.exitDate - order.entryDate) / 86400000);
  order.pnlPct = pnlPct;
  order.pnlAbsolute = (pnlPct / 100) * (order.positionSizeShares * order.effectiveEntryPrice);

  // Compute MAE and MFE from price snapshots
  if (order.priceSnapshots.length > 0) {
    const prices = order.priceSnapshots.map(s => s.price);
    const entryP = order.effectiveEntryPrice;
    order.maxAdverseExcursion = Math.min(...prices.map(p => (p - entryP) / entryP * 100));
    order.maxFavorableExcursion = Math.max(...prices.map(p => (p - entryP) / entryP * 100));
  }

  await order.save();
  console.log(`[EOD] Closed: ${order.symbol} ${status} P&L: ${pnlPct.toFixed(2)}%`);

  // Update agent performance stats
  await updateAgentPerformance(order);
}

async function updateAgentPerformance(order) {
  const Agent = require('../models/Agent');
  const agent = await Agent.findOne({ agentId: order.agentId });
  if (!agent) return;

  const isWin = order.pnlPct > 0;
  const isLoss = order.pnlPct < 0;

  agent.performance.totalTrades += 1;
  if (isWin) {
    agent.performance.wins += 1;
    agent.performance.avgWinPct = (
      (agent.performance.avgWinPct * (agent.performance.wins - 1) + order.pnlPct) /
      agent.performance.wins
    );
  }
  if (isLoss) {
    agent.performance.losses += 1;
    agent.performance.avgLossPct = (
      (agent.performance.avgLossPct * (agent.performance.losses - 1) + order.pnlPct) /
      agent.performance.losses
    );
  }

  agent.performance.winRate = agent.performance.wins / agent.performance.totalTrades;

  // Profit factor = gross gains / |gross losses|
  const allClosed = await Order.find({
    agentId: order.agentId,
    status: { $ne: 'OPEN' },
    isHistorical: false,
    pnlPct: { $ne: null },
  });

  const grossGain = allClosed.filter(o => o.pnlPct > 0).reduce((s, o) => s + o.pnlPct, 0);
  const grossLoss = Math.abs(allClosed.filter(o => o.pnlPct < 0).reduce((s, o) => s + o.pnlPct, 0));
  agent.performance.profitFactor = grossLoss > 0 ? grossGain / grossLoss : grossGain > 0 ? 999 : 0;

  agent.lastActiveAt = new Date();
  await agent.save();
}

async function validatePattern(order) {
  // Placeholder — full re-validation implemented in Phase 3
  // For now, basic check: has price dropped more than 5% below entry?
  const quote = await getQuote(order.symbol);
  if (!quote) return true; // assume valid if can't fetch

  const dropPct = (quote.lastPrice - order.entryPrice) / order.entryPrice;
  if (dropPct < -0.10) return false; // >10% drop invalidates most setups

  return true;
}

module.exports = { runEODPriceCheck };
```

---

## Step 2.11 — Master Cron Scheduler

**File: `src/cron/dailyRunner.js`**

```javascript
const cron = require('node-cron');
const { buildMarketContext } = require('./marketContext');
const { refreshEarningsCalendar } = require('../services/nse/eventCalendar');
const { runEODPriceCheck } = require('./eodPriceCheck');

let isRunning = {};

function withLock(name, fn) {
  return async () => {
    if (isRunning[name]) {
      console.warn(`[Cron] ${name} already running — skipping`);
      return;
    }
    isRunning[name] = true;
    try {
      await fn();
    } catch (err) {
      console.error(`[Cron] ${name} error:`, err.message);
    } finally {
      isRunning[name] = false;
    }
  };
}

function startCrons() {
  console.log('[Cron] Starting daily runner');

  // 06:00 IST (00:30 UTC) — Market context + news
  cron.schedule('30 0 * * 1-5', withLock('marketContext', buildMarketContext), {
    timezone: 'Asia/Kolkata',
  });

  // 06:30 IST (01:00 UTC) — Earnings guard refresh
  cron.schedule('0 1 * * 1-5', withLock('earningsGuard', refreshEarningsCalendar), {
    timezone: 'Asia/Kolkata',
  });

  // 16:15 IST (10:45 UTC) — EOD price check
  cron.schedule('45 10 * * 1-5', withLock('eodPriceCheck', runEODPriceCheck), {
    timezone: 'Asia/Kolkata',
  });

  // Note: Phase 3 adds 09:30 synthesis + 09:45 sub-agents + 17:00 post-mortems
  // Note: Phase 4 adds 17:30 Friday weekly review

  console.log('[Cron] All Phase 2 crons registered');
}

module.exports = { startCrons };
```

**In `src/app.js`:**

```javascript
const { startCrons } = require('./cron/dailyRunner');
const { connectDB } = require('./db/connection');

connectDB().then(() => {
  startCrons();
});
```

---

## Step 2.12 — Stock Personality Classifier

Runs once per month (1st Sunday). Computes personality metrics for every stock using 6 months of historical candle data.

**File: `src/services/personality/stockPersonality.js`**

```javascript
const Instrument = require('../../models/Instrument');
const CandleCache = require('../../models/CandleCache');

/**
 * Classify the personality of a stock from its candle history.
 * Requires at least 60 days of daily candles.
 */
function computePersonality(candles) {
  if (!candles || candles.length < 60) return null;

  const closes = candles.map(c => c.close);
  const highs  = candles.map(c => c.high);
  const lows   = candles.map(c => c.low);
  const vols   = candles.map(c => c.volume);

  // ATR (14-day)
  const atrs = [];
  for (let i = 1; i < candles.length; i++) {
    const trueRange = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i-1]),
      Math.abs(lows[i] - closes[i-1]),
    );
    atrs.push(trueRange);
  }
  const avgATR = atrs.slice(-14).reduce((s, v) => s + v, 0) / 14;
  const avgATRPct = (avgATR / closes[closes.length - 1]) * 100;

  // Gap frequency (opens that gap >1.5% from previous close)
  let gapCount = 0;
  for (let i = 1; i < candles.length; i++) {
    const gapPct = Math.abs(candles[i].open - closes[i-1]) / closes[i-1];
    if (gapPct > 0.015) gapCount++;
  }
  const gapFrequency = gapCount / (candles.length - 1);

  // EMA-20 consistency (% of days price is within 2% of EMA)
  const ema20 = computeEMA(closes, 20);
  let emaConsistencyCount = 0;
  for (let i = 20; i < closes.length; i++) {
    if (Math.abs(closes[i] - ema20[i]) / ema20[i] < 0.02) emaConsistencyCount++;
  }
  const trendConsistency = emaConsistencyCount / (closes.length - 20);

  // Volume consistency (std dev of volume as % of mean — lower = more consistent)
  const avgVol = vols.reduce((s, v) => s + v, 0) / vols.length;
  const volStd = Math.sqrt(vols.reduce((s, v) => s + Math.pow(v - avgVol, 2), 0) / vols.length);
  const volumeConsistency = 1 - Math.min(volStd / avgVol, 1);

  // Avg daily turnover (requires price × volume data — approximate)
  // Actual implementation depends on your Groww API response format

  // Trend strength (simplified ADX proxy — directional consistency)
  let upDays = 0;
  for (let i = 1; i < closes.length; i++) {
    if (closes[i] > closes[i-1]) upDays++;
  }
  const trendStrength = Math.abs(upDays / closes.length - 0.5) * 2; // 0 = random, 1 = perfectly trending

  // Mean reversion score (inverse of trend strength, adjusted)
  const meanReversionScore = 1 - trendStrength;

  // Determine stock type
  const stockType = classifyStockType({
    trendStrength,
    gapFrequency,
    meanReversionScore,
    avgATRPct,
    volumeConsistency,
  });

  return {
    trendStrength: round(trendStrength),
    trendConsistency: round(trendConsistency),
    meanReversionScore: round(meanReversionScore),
    avgATRPct: round(avgATRPct),
    volatilityRegime: avgATRPct < 1.0 ? 'LOW' : avgATRPct < 2.0 ? 'MEDIUM' : avgATRPct < 4.0 ? 'HIGH' : 'ERRATIC',
    gapFrequency: round(gapFrequency),
    volumeConsistency: round(volumeConsistency),
    stockType,
    lastComputedAt: new Date(),
  };
}

function classifyStockType({ trendStrength, gapFrequency, meanReversionScore, avgATRPct, volumeConsistency }) {
  if (avgATRPct > 5.0 || volumeConsistency < 0.3) return 'ILLIQUID';
  if (gapFrequency > 0.20) return 'NEWS_DRIVEN';
  if (trendStrength > 0.6 && volumeConsistency > 0.6) return 'INSTITUTIONAL_TRENDING';
  if (meanReversionScore > 0.6 && avgATRPct < 2.5) return 'RANGE_BOUND';
  if (avgATRPct > 3.0 && volumeConsistency < 0.5) return 'RETAIL_VOLATILE';
  return 'SECTOR_BETA';
}

function computeEMA(values, period) {
  const k = 2 / (period + 1);
  const ema = [values[0]];
  for (let i = 1; i < values.length; i++) {
    ema.push(values[i] * k + ema[i-1] * (1 - k));
  }
  return ema;
}

function round(val) { return Math.round(val * 1000) / 1000; }

async function reclassifyAllStocks() {
  console.log('[Personality] Starting monthly reclassification');
  const instruments = await Instrument.find({});
  let updated = 0;

  for (const inst of instruments) {
    const candles = await CandleCache.find({ symbol: inst.symbol, timeframe: 'DAILY' })
      .sort({ date: -1 }).limit(126); // ~6 months

    if (candles.length < 60) continue;

    const personality = computePersonality(candles.reverse());
    if (!personality) continue;

    await Instrument.updateOne(
      { symbol: inst.symbol },
      { $set: { personality, updatedAt: new Date() } }
    );
    updated++;
  }

  console.log(`[Personality] Reclassified ${updated} stocks`);
}

module.exports = { reclassifyAllStocks, computePersonality };
```

---

## Step 2.13 — MarketContextHistory Model

**File: `src/models/MarketContextHistory.js`**

```javascript
const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  date: { type: Date, default: Date.now, index: true },
  niftyPrice: Number,
  niftyChange1D: Number,
  niftyYearHigh: Number,
  niftyYearLow: Number,
  vix: Number,
  fiiActivity: String,
  fiiNetCr: Number,
  diiActivity: String,
  diiNetCr: Number,
  leadingSector: String,
  laggingSector: String,
  sectorData: mongoose.Schema.Types.Mixed,
  newsSnapshot: mongoose.Schema.Types.Mixed,
  regime: String,                    // filled in by synthesis agent (Phase 3)
  regimeConfidence: Number,
});

module.exports = mongoose.model('MarketContextHistory', schema);
```

---

## Phase 2 Testing Checklist

```
□ NSE session cookie refreshes automatically every 30 minutes
□ NSE announcements fetch returns data for RELIANCE, TCS, HDFC
□ FII/DII flow returns a classified activity (BUYING/SELLING/NEUTRAL)
□ Earnings calendar has > 50 upcoming events after first run
□ hasEarningsRisk('INFY') returns true if results are within 10 days
□ Google News RSS returns 5 headlines for RELIANCE without API key
□ News headlines are stored with publishedAt timestamp (not current time)
□ EOD cron at 16:15 checks all open orders
□ Stop loss trigger closes order and computes slippage-adjusted P&L
□ Target 1 hit updates status to TARGET1_HIT (does not close)
□ Target 2 hit closes order and updates agent performance stats
□ Circuit breaker blocks calls after 500 in 1 hour
□ Cron jobs do not overlap (withLock prevents double-run)
□ All NSE API calls fail gracefully without crashing the app
□ MarketContextHistory document saved daily at 06:00 IST
□ Stock personality classifier runs and produces non-null stockType values

MANUAL VERIFICATION (1 full week):
□ Check NSE announcements daily for 3 major stocks
□ Verify earnings calendar catches upcoming results
□ Confirm news headlines are from the correct date
□ Spot-check FII/DII numbers against NSE website
□ Verify EOD price check catches a stop loss or target correctly
```

---

## What Phase 2 Does NOT Include

- No Claude API calls (Phase 3)
- No signal generation (Phase 3)
- No synthesis agent (Phase 3)
- No post-mortems (Phase 4)
- No fit score computation (Phase 3, uses data built here)
- No backtesting (Phase 6)

**After Phase 2, you have a reliable data infrastructure. Every piece of context Opus needs to write meaningful post-mortems exists in MongoDB or is fetched on demand. Do not skip the manual verification week.**
