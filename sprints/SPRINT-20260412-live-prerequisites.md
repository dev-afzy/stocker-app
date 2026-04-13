---
SPRINT CONTRACT -- Live Trading Prerequisites -- 2026-04-12
Status: DRAFT

## What We Are Building

The 8 blocking items required to take the system live (Item 4 -- Groww subscription -- is already done). This includes: the dailyRunner agent dispatch loop that detects regime and generates signals from real candles, the EOD exit evaluator for live positions, a live candle fetch pipeline that populates BacktestCandle with today's data, a market holiday calendar, a pre-market gap cron registration, a fill-price tracker API, and a Telegram notification system for new signals.

## Build Order and Dependency Chain

Items are grouped into 4 waves. Each wave can start only after its predecessors are complete.

```
Wave 0 (no dependencies -- quick wins, parallelizable):
  Item 8: Market holiday calendar + isMarketHoliday()
  Item 5: MongoDB production mode verification
  Item 9: Fill price tracker API

Wave 1 (depends on Wave 0):
  Item 3: Live candle fetch pipeline (needs holiday calendar to skip holidays)
  Item 7: Pre-market gap cron registration (needs holiday calendar)

Wave 2 (depends on Wave 1):
  Item 1: dailyRunner agent dispatch loop (needs live candles + holiday calendar)
  Item 6: Telegram notification system (can start in parallel with Item 1)

Wave 3 (depends on Wave 2):
  Item 2: EOD checker enhancement (the existing eodPriceCheckJob.ts is functional
          but needs ATR trailing stop, time stop, and partial exit logic from
          runner.ts -- currently it only checks hard stop/target)
```

---

## Item 8: Market Holiday Calendar

**Complexity: S (Small)**

### What
Create a JSON file of NSE trading holidays for 2026 and a utility function `isMarketHoliday(date)` that dailyRunner, candle fetch, and pre-market gap all call before executing.

### Acceptance Criteria

1. File `/Users/afeesudheenp/Documents/STOCKER/stocker-app/data/nse-holidays-2026.json` exists and contains an array of date strings in `YYYY-MM-DD` format.
2. Minimum holidays included: 2026-01-26, 2026-02-19, 2026-03-14, 2026-04-14, 2026-04-18, 2026-05-01, 2026-08-15, 2026-08-27, 2026-10-02, 2026-10-24, 2026-11-05, 2026-11-14, 2026-12-25. (User must verify against latest NSE circular.)
3. `isMarketHoliday(date: Date): boolean` exported from `server/lib/marketHoliday.ts`.
4. Returns `true` for any date in the JSON file. Returns `true` for Saturday and Sunday (day-of-week guard).
5. The JSON file is loaded once at module import time (not re-read on every call).
6. If the JSON file is missing or malformed, `isMarketHoliday` logs a warning and returns `false` (fail-open -- do not block trading on a file read error).

### Technical Approach

- **Files to create:** `data/nse-holidays-2026.json`, `server/lib/marketHoliday.ts`
- **Files to modify:** None (consumers import it later in Items 1, 3, 7)
- **New dependencies:** None
- **MongoDB schema changes:** None

### QA Gate

```bash
# Verify file exists and is valid JSON
cat data/nse-holidays-2026.json | npx tsx -e "const h = JSON.parse(require('fs').readFileSync('/dev/stdin','utf8')); console.log(h.length, 'holidays'); console.log(h.includes('2026-01-26') ? 'PASS' : 'FAIL')"

# Verify utility function
npx tsx -e "
  import { isMarketHoliday } from './server/lib/marketHoliday.js';
  console.log('Republic Day:', isMarketHoliday(new Date('2026-01-26')) === true ? 'PASS' : 'FAIL');
  console.log('Saturday:', isMarketHoliday(new Date('2026-04-18')) === true ? 'PASS' : 'FAIL');
  console.log('Normal Monday:', isMarketHoliday(new Date('2026-04-13')) === false ? 'PASS' : 'FAIL');
"
```

---

## Item 5: MongoDB Production Mode

**Complexity: S (Small)**

### What
Add a startup check that logs the MongoDB connection target and warns if it appears to be a local dev instance.

### Acceptance Criteria

1. On server startup, after `connectDB()` resolves, log the MongoDB host (parsed from `MONGODB_URI`) at INFO level.
2. If the host is `localhost` or `127.0.0.1` and `NODE_ENV === 'production'`, log a `WARN` message: "MongoDB is pointing to localhost in production mode -- data may be lost on restart."
3. No code changes to the connection logic itself -- this is a diagnostic log only.

### Technical Approach

- **Files to modify:** `server/lib/db.ts` (add post-connect log)
- **New dependencies:** None

### QA Gate

```bash
# Start server, check logs for MongoDB host line
NODE_ENV=production MONGODB_URI=mongodb://localhost:27017/stocker npm run dev 2>&1 | head -20
# Should see the warning about localhost in production
```

---

## Item 9: Fill Price Tracker API

**Complexity: S (Small)**

### What
A POST endpoint that accepts the actual fill price after the trader manually executes an order, transitions the order from `PENDING` to `OPEN`, and records slippage vs the model price.

### Acceptance Criteria

1. New status `PENDING` added to the Order schema's status enum. New orders created by dailyRunner will use `PENDING` as the initial status (not `OPEN`).
2. New fields on Order schema: `actualEntryPrice` (Number, optional), `actualQuantity` (Number, optional), `slippageBps` (Number, optional), `fillNotes` (String, optional).
3. Route `POST /api/orders/:orderId/fill` exists.
4. Request body: `{ actualEntryPrice: number, actualQuantity?: number, notes?: string }`.
5. Validation: `actualEntryPrice` must be a positive number. Order must exist. Order must have `status: 'PENDING'`. If status is not `PENDING`, return 400 with message `"Order status is {status}, expected PENDING"`.
6. On success: sets `actualEntryPrice`, `actualQuantity` (if provided), `fillNotes` (if provided), transitions `status` from `PENDING` to `OPEN`, computes `slippageBps = Math.abs((actualEntryPrice - effectiveEntryPrice) / effectiveEntryPrice * 10000)` and stores it.
7. Returns the updated order document with 200 status.
8. If the order has no `effectiveEntryPrice`, return 400 with `"Order is missing effectiveEntryPrice -- cannot compute slippage"`.

### Technical Approach

- **Files to modify:**
  - `server/models/Order.ts` -- add `PENDING` to status enum, add `actualEntryPrice`, `actualQuantity`, `slippageBps`, `fillNotes` fields
  - `server/routes/orders.ts` -- add `POST /:orderId/fill` route
- **New dependencies:** None
- **MongoDB schema changes:** 4 new optional fields on `orders` collection, 1 new enum value

### CRITICAL: Order Schema Status Change

Adding `PENDING` to the status enum affects the compound unique index `unique_open_order_per_agent_symbol_day` which has `partialFilterExpression: { status: 'OPEN' }`. Since `PENDING` orders are not `OPEN`, the unique index will NOT prevent duplicate `PENDING` orders for the same agent/symbol/day. This is acceptable -- the dailyRunner's deduplication logic will check for existing PENDING or OPEN orders before creating new ones.

### QA Gate

```bash
# Create a test PENDING order first (manually via POST /api/orders with status PENDING)
# Then fill it:
curl -X POST http://localhost:3001/api/orders/ORD-20260412-AGENT01-0001/fill \
  -H "Content-Type: application/json" \
  -d '{"actualEntryPrice": 1525.50, "actualQuantity": 33, "notes": "Filled at 10:02 AM"}'

# Verify response has status: OPEN, slippageBps computed, actualEntryPrice set

# Error case: try to fill an already-OPEN order
curl -X POST http://localhost:3001/api/orders/ORD-20260412-AGENT01-0001/fill \
  -H "Content-Type: application/json" \
  -d '{"actualEntryPrice": 1525.50}'
# Should return 400 with "Order status is OPEN, expected PENDING"
```

---

## Item 3: Live Candle Fetch Pipeline

**Complexity: M (Medium)**

### What
A cron job that fetches today's daily OHLCV candle for all symbols in the NIFTY100 + MIDCAP150 universe from Groww and upserts them into the `backtest_candles` collection. This makes real candles available to the signal detectors without any code changes to the detectors.

### Acceptance Criteria

1. New file `server/cron/liveCandleFetchJob.ts` exports `registerLiveCandleFetchJob(): void`.
2. Cron runs at `30 9 * * 1-5` IST (09:30, same time as dailyRunner -- but fetches must complete before signal detection).
3. **Alternative design decision (recommended):** Instead of a separate cron, the dailyRunner itself calls `fetchLiveCandles()` as its first step before signal detection. This avoids race conditions between two crons at 09:30. The fetch function is exported from `server/cron/liveCandleFetchJob.ts` for reuse.
4. Calls `isMarketHoliday(new Date())` before proceeding. If holiday, logs and returns.
5. Fetches daily candle data from Groww historical API for each symbol in `NIFTY100_SYMBOLS` and `NIFTY_MIDCAP_150_SYMBOLS` (combined ~250 symbols).
6. Rate limiting: max 8 concurrent requests, 100ms delay between batches. Uses `growwBreaker.check()` before each call.
7. Retry: each symbol gets up to 3 attempts with 2-second backoff between retries.
8. Upserts each candle into `BacktestCandle` with: `symbol`, `exchange: 'NSE'`, `interval: 'DAILY'`, `date: new Date(todayDateString + 'T00:00:00Z')` (midnight UTC normalization per LEARNINGS.md), `open`, `high`, `low`, `close`, `volume`, `fetchedAt: new Date()`.
9. The upsert uses the compound unique index `{ symbol, exchange, interval, date }` -- running twice on the same day updates in place (idempotent).
10. Returns a summary: `{ total: number, fetched: number, failed: number, skipped: number }`.
11. If total failures exceed 50% of universe, the function returns `{ aborted: true }` and the dailyRunner must skip signal generation for the day. Write `dataQuality: 'DEGRADED'` to DailyRunState.
12. Logs each failure at WARN level with the symbol name and error message.

### Groww API Call Pattern

The Groww historical candle API endpoint is: `GET /v1/historical/candle/range`
Parameters: `trading_symbol`, `exchange`, `interval` (1d), `start_date`, `end_date`.
The function `growwFetch` in `server/groww.ts` handles auth headers.

For live candle fetch, request today's candle:
```
growwFetch('/v1/historical/candle/range', {
  trading_symbol: symbol,
  exchange: 'NSE',
  interval: '1d',
  start_date: todayDateString,  // YYYY-MM-DD
  end_date: todayDateString,
})
```

### DailyRunState Updates

Add new fields to DailyRunState schema:
- `liveCandleFetchDone: boolean` (default false)
- `liveCandleFetchSummary: { total: number, fetched: number, failed: number }`
- `dataQuality: 'OK' | 'DEGRADED'` (default 'OK')

### Technical Approach

- **Files to create:** `server/cron/liveCandleFetchJob.ts`
- **Files to modify:**
  - `server/models/DailyRunState.ts` -- add `liveCandleFetchDone`, `liveCandleFetchSummary`, `dataQuality` fields
  - `server/index.ts` -- register the new cron job (only if it runs as a standalone cron, not if called from dailyRunner)
- **New dependencies:** None
- **MongoDB schema changes:** 3 new fields on `daily_run_state`

### QA Gate

```bash
# Run the fetch function manually for a small subset
npx tsx -e "
  import { connectDB } from './server/lib/db.js';
  import { fetchLiveCandles } from './server/cron/liveCandleFetchJob.js';
  await connectDB();
  const result = await fetchLiveCandles(['RELIANCE', 'TCS', 'INFY']);
  console.log(result);
"

# Verify candles are in BacktestCandle
npx tsx -e "
  import { connectDB } from './server/lib/db.js';
  import { BacktestCandle } from './server/models/BacktestCandle.js';
  await connectDB();
  const today = new Date().toISOString().slice(0,10);
  const candles = await BacktestCandle.find({
    date: new Date(today + 'T00:00:00Z'),
    symbol: { \$in: ['RELIANCE', 'TCS', 'INFY'] }
  });
  console.log('Found:', candles.length, 'candles');
  candles.forEach(c => console.log(c.symbol, c.open, c.high, c.low, c.close, c.volume));
"
```

---

## Item 7: Pre-Market Gap Cron Registration

**Complexity: S (Small)**

### What
Wire `checkPreMarketGap.ts` (already a working standalone script) into the node-cron schedule at 09:10 IST weekdays.

### Acceptance Criteria

1. New file `server/cron/preMarketGapJob.ts` exports `registerPreMarketGapJob(): void`.
2. Cron schedule: `10 9 * * 1-5` with `{ timezone: 'Asia/Kolkata' }`.
3. Job must use `withLock('preMarketCheck', ...)`.
4. Job must write state to DailyRunState -- no global variables.
5. Calls `isMarketHoliday(new Date())` before proceeding. If holiday, logs and returns.
6. The core logic is extracted from `server/scripts/checkPreMarketGap.ts` into a reusable `async function runPreMarketGapCheck(): Promise<void>` that both the cron job and the standalone script can call.
7. The standalone script (`server/scripts/checkPreMarketGap.ts`) is refactored to import and call `runPreMarketGapCheck()` instead of duplicating the logic.
8. Registered in `server/index.ts` alongside the other cron jobs.

### Technical Approach

- **Files to create:** `server/cron/preMarketGapJob.ts`
- **Files to modify:**
  - `server/scripts/checkPreMarketGap.ts` -- refactor to call shared function
  - `server/index.ts` -- add `registerPreMarketGapJob()` call
- **New dependencies:** None

### QA Gate

```bash
# Verify cron is registered by checking server startup logs
npm run dev 2>&1 | grep "preMarketGapJob"
# Should see: [preMarketGapJob] Registered -- 09:10 IST weekdays

# Run standalone script still works
npx tsx server/scripts/checkPreMarketGap.ts
```

---

## Item 1: dailyRunner Agent Dispatch Loop

**Complexity: L (Large) -- most complex item in this sprint**

### What
Complete the `dailyRunner.ts` stub. After the circuit breaker check, it must: check holiday calendar, fetch live candles, detect today's regime, iterate over active agents, run their signal detectors against real candles, apply position sizing and risk checks, and create Order documents with `status: PENDING`.

### Acceptance Criteria

1. `dailyRunner.ts` calls `isMarketHoliday(new Date())`. If true, logs `"[dailyRunner] Market holiday -- skipping"` and returns.
2. dailyRunner calls `fetchLiveCandles(universeSymbols)` (from Item 3) before signal detection. If the fetch returns `{ aborted: true }`, logs a warning and writes `dataQuality: 'DEGRADED'` to DailyRunState, then returns without generating signals.
3. Regime detection: queries the last 200+ daily candles for NIFTYBEES from BacktestCandle, calls `detectRegime(niftyCandles, today)` from `server/backtest/regimeFilter.ts`. Stores result in `DailyRunState.regimeDetected`.
4. Agent activation: for each agent in the `agents` collection with `status: 'ACTIVE'`, calls `isAgentActiveUnderRegime(agent.agentId, regime)`. Stores activated agent IDs in `DailyRunState.activeAgents`.
5. Signal detection loop: for each active agent, for each symbol in that agent's `scanUniverse` (or the default universe if `scanUniverse` is empty):
   a. Loads the last N candles from BacktestCandle (where N is sufficient for the signal detector -- 200 candles covers all indicator warmup needs).
   b. Calls the signal detector: `signalRegistry[agent.agentId](candles, paramsObj, symbolTier)`.
   c. If signal returned (not null): proceeds to position sizing.
6. Position sizing: applies the same logic as runner.ts:
   a. `positionSizeMultiplier` from regime.
   b. If BEAR or HIGH_VOL (multiplier = 0): skip signal.
   c. Risk per trade: max 1% of CAPITAL_BASE.
   d. Position size: `riskAmount / (entryPrice - stopLoss)`, floored at Rs 50,000, capped at Rs 200,000.
   e. Sector position limit: max 2 concurrent positions in same sector (query existing PENDING + OPEN orders).
   f. Portfolio heat: max 6% total capital at risk (query existing PENDING + OPEN orders).
   g. Max concurrent positions: 5 (query existing PENDING + OPEN orders).
   h. Gap-risk sector haircut: 0.5x for PVTBANK, PSUBANK, NBFC, REALTY, PHARMA.
   i. Symbol blacklist check (same SYMBOL_BLACKLIST from runner.ts -- extract into shared module).
7. Slippage: calls `applySlippage(entryPrice, 'BUY')` (no tier arg for live -- uses default 5 bps).
8. Order creation: creates Order document with:
   - `orderId`: from `generateOrderId(agentId)` (DB-backed per LEARNINGS.md)
   - `status: 'PENDING'` (not OPEN -- trader must confirm fill via Item 9)
   - `isHistorical: false`
   - `dataSource: 'LIVE'`
   - `entryDate: new Date()`
   - All signal fields: `entryPrice`, `stopLoss`, `target1`, `target2`, `setup`
   - `effectiveEntryPrice`, `slippageApplied` from applySlippage
   - `positionSizePct`, `positionSizeShares`, `capitalAtRisk`
   - `marketAtEntry` populated with regime, nifty level if available
   - `agentVersion` from agent document
9. Deduplication: before creating an Order, check for existing PENDING or OPEN order for the same `agentId + symbol + todayKey`. If found, skip (log at DEBUG level).
10. Updates DailyRunState: `signalsCollected` (count of signals detected), `ordersCreated` (count of orders written), `regimeDetected`, `activeAgents`.
11. The signal detectors are NOT modified. They receive `IBacktestCandle[]` arrays with real candle data.
12. Live and backtest records must never be mixed in any aggregation -- all queries use `isHistorical: false`.
13. Total runtime budget: the dailyRunner should complete within 5 minutes (250 symbols x ~200ms per Groww call = ~50s for candle fetch, plus signal computation).

### CRITICAL: Shared Code Extraction

The following must be extracted from `server/backtest/runner.ts` into shared modules so both backtest and live runner can use them:

| Item | Current location | New shared location |
|------|-----------------|---------------------|
| SYMBOL_BLACKLIST | runner.ts (const) | `server/lib/symbolBlacklist.ts` |
| SECTOR_MAP | runner.ts (const) | `server/lib/sectorMap.ts` |
| HIGH_GAP_RISK_SECTORS | runner.ts (const) | `server/lib/sectorMap.ts` |
| MAX_SECTOR_POSITIONS | runner.ts (const) | `server/lib/sectorMap.ts` |
| getSymbolTier() | runner.ts (function) | `server/lib/symbolTier.ts` |
| CAPITAL_BASE | runner.ts (const) | `server/lib/constants.ts` |
| MAX_PORTFOLIO_HEAT, MAX_RISK_PER_TRADE | runner.ts (const) | `server/lib/constants.ts` |

After extraction, `runner.ts` must import from the shared modules. This is a refactor -- the backtest runner must continue to work identically.

### Technical Approach

- **Files to create:**
  - `server/lib/symbolBlacklist.ts`
  - `server/lib/sectorMap.ts`
  - `server/lib/symbolTier.ts`
  - `server/lib/constants.ts`
- **Files to modify:**
  - `src/cron/dailyRunner.ts` -- replace stub with full implementation
  - `server/backtest/runner.ts` -- replace inline constants with imports from shared modules
  - `server/models/DailyRunState.ts` -- add `liveCandleFetchDone`, `liveCandleFetchSummary`, `dataQuality` (if not already added by Item 3)
- **New dependencies:** None
- **New cron jobs:** None (dailyRunner already exists as a stub, just needs implementation)
- **MongoDB schema changes:** None beyond what Item 3 and Item 9 add

### QA Gate

```bash
# Run dailyRunner on a market day
npx tsx -e "
  import { connectDB } from './server/lib/db.js';
  import { runDailyRunner } from './src/cron/dailyRunner.js';
  await connectDB();
  await runDailyRunner();
"

# Check DailyRunState
npx tsx -e "
  import { connectDB } from './server/lib/db.js';
  import { DailyRunState } from './server/models/DailyRunState.js';
  import dayjs from 'dayjs';
  await connectDB();
  const state = await DailyRunState.findOne({ todayKey: dayjs().format('YYYY-MM-DD') });
  console.log(JSON.stringify(state, null, 2));
  // Verify: regimeDetected is set, activeAgents is non-empty, signalsCollected > 0
"

# Check that PENDING orders were created
npx tsx -e "
  import { connectDB } from './server/lib/db.js';
  import { Order } from './server/models/Order.js';
  import dayjs from 'dayjs';
  await connectDB();
  const orders = await Order.find({
    isHistorical: false,
    todayKey: dayjs().format('YYYY-MM-DD'),
    status: 'PENDING'
  });
  console.log('PENDING orders:', orders.length);
  orders.forEach(o => console.log(o.orderId, o.symbol, o.entryPrice, o.stopLoss, o.target1));
"

# Verify backtest runner still works after shared code extraction
npx tsx -e "
  import { connectDB } from './server/lib/db.js';
  import { runBacktest } from './server/backtest/runner.js';
  await connectDB();
  // Run a short backtest to verify no regressions
  const result = await runBacktest('agent_01_vcp', {
    start: new Date('2025-01-01'),
    end: new Date('2025-01-31')
  });
  console.log('Backtest completed:', result.status);
"
```

---

## Item 6: Telegram Notification System

**Complexity: M (Medium)**

### What
When the dailyRunner creates a new PENDING order, send a Telegram message to the trader with the signal details.

### Acceptance Criteria

1. New file `server/lib/telegram.ts` exports `sendTelegramAlert(message: string): Promise<boolean>`.
2. Uses Telegram Bot API: `POST https://api.telegram.org/bot{token}/sendMessage` with `chat_id` and `text` (parse_mode: 'Markdown').
3. Environment variables: `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. If either is missing, `sendTelegramAlert` logs a warning and returns `false` (does not throw -- notifications are non-critical).
4. Message format for a new signal:
   ```
   NEW SIGNAL -- {agentName}

   Symbol: {symbol}
   Entry: Rs {effectiveEntryPrice}
   Stop Loss: Rs {stopLoss}
   Target 1: Rs {target1}
   Target 2: Rs {target2}
   Risk/Reward: {rr}
   Position Size: {positionSizeShares} shares (Rs {capitalAllocated})
   Setup: {setup}
   Regime: {regime}

   Order ID: {orderId}
   Fill via: POST /api/orders/{orderId}/fill
   ```
5. dailyRunner calls `sendTelegramAlert()` after each successful Order creation.
6. If Telegram send fails, log at WARN level and continue (do not block order creation or crash the runner).
7. Rate limit: max 1 message per second (Telegram's limit is 30/sec, but be conservative).

### External Setup Required (User Action)

The user must manually:
1. Create a Telegram bot via @BotFather (`/newbot`).
2. Get the bot token.
3. Start a chat with the bot and get the chat ID (via `https://api.telegram.org/bot{token}/getUpdates`).
4. Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in `.env`.

Engineering can write all the code, but cannot create the bot or get the chat ID.

### Technical Approach

- **Files to create:** `server/lib/telegram.ts`
- **Files to modify:** `src/cron/dailyRunner.ts` -- import and call `sendTelegramAlert` after order creation
- **New dependencies:** None (uses Node.js built-in `https`)
- **New env vars:** `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`

### QA Gate

```bash
# Test with env vars set
TELEGRAM_BOT_TOKEN=xxx TELEGRAM_CHAT_ID=yyy npx tsx -e "
  import { sendTelegramAlert } from './server/lib/telegram.js';
  const ok = await sendTelegramAlert('Test signal from Stocker system');
  console.log('Sent:', ok);
"

# Test without env vars (should warn, not crash)
npx tsx -e "
  import { sendTelegramAlert } from './server/lib/telegram.js';
  const ok = await sendTelegramAlert('This should fail gracefully');
  console.log('Sent:', ok);  // Should be false
"
```

---

## Item 2: EOD Checker Enhancement

**Complexity: M (Medium)**

### What
The existing `eodPriceCheckJob.ts` handles basic stop/target evaluation but is missing the ATR trailing stop, time stop, partial exit at 1R, winner protection (Rule C), regime deterioration exit (Rule D), and gap-down stop logic from the backtest runner. These exit rules must be ported to the live EOD checker.

### Acceptance Criteria

1. EOD checker fetches today's OHLCV candle (not just live quote) from BacktestCandle for each open position. Falls back to Groww live quote if the candle is not yet in BacktestCandle.
2. Gap-down stop: if today's open <= stopLoss, exit at open price with reason `GAP_DOWN_STOP`.
3. Intraday stop: if today's low <= stopLoss, exit at stopLoss with reason `STOPPED_OUT`.
4. ATR trailing stop: loads last 15+ candles for the symbol from BacktestCandle, computes ATR(14), computes trail level = `highestHighSinceEntry - atrTrailMultiplier * ATR`. If today's close < trail level, marks for exit with reason `ATR_TRAILING_STOP`. Only applies if agent has `atrTrailMultiplier` param set and partial exit has not fired.
5. Breakeven stop at +1.5R: if current R-multiple >= 1.5 and stop is still below entry, move stop to entry price.
6. 1R partial exit: if price reaches 1R profit and `usePartialExit !== false`, record a partial exit (50% of position) and move stop to breakeven. Fires only once per order.
7. Target1 partial: if high >= target1 and status is OPEN and no prior partial, record partial exit and move to TARGET1_HIT.
8. Time stop: after `timeStopDays` (agent-specific: VCP/TrendRider=Infinity, others=8), if progress < 0.5R, exit with reason `TIME_STOP`.
9. Winner protection (Rule C): if maxRMultiple ever reached >= 2.0 and current R < 0.5, exit with `WINNER_PROTECT`. Not applied to VCP.
10. Regime deterioration: if today's regime is BEAR or HIGH_VOL and position is profitable, exit with `REGIME_EXIT`.
11. Updates Order document: `priceSnapshots`, `maxAdverseExcursion`, `maxFavorableExcursion`, `exitDate`, `exitPrice`, `exitReason`, `pnlPct`, `pnlAbsolute`, `holdingDays`, `partialExits`.
12. New field on Order schema: `highestHighSinceEntry` (Number, optional) -- persisted so the ATR trail has state across days.
13. New field on Order schema: `maxRMultiple` (Number, optional, default 0) -- persisted for Rule C.
14. New field on Order schema: `partialExitDone` (Boolean, optional, default false) -- persisted to prevent double partial.
15. Live and backtest records must never be mixed in any aggregation -- eodChecker queries only `isHistorical: false`.
16. Sends Telegram notification for each exit: `"EXIT -- {symbol} -- {reason} at Rs {exitPrice} ({pnlPct}%)"`.

### Technical Approach

- **Files to modify:**
  - `server/cron/eodPriceCheckJob.ts` -- major rewrite of the evaluation loop
  - `server/models/Order.ts` -- add `highestHighSinceEntry`, `maxRMultiple`, `partialExitDone` fields
- **Files to read (reference):** `server/backtest/runner.ts` lines 698-900 (exit evaluation logic)
- **New dependencies:** None

### Design Decision: Candle vs Quote

The backtest exit logic uses full OHLCV candles (open/high/low/close). The current eodPriceCheckJob uses live quotes (last_price only). For correct gap-down detection and high/low evaluation, the EOD checker must use today's full candle from BacktestCandle (populated by Item 3's EOD refresh or a second fetch at 15:30).

**Add a second candle fetch at 15:45 IST** (after market close at 15:30) to populate final EOD candles. This can be a call to `fetchLiveCandles()` from Item 3 -- the upsert logic makes it idempotent. Register this as part of the EOD checker's cron or as a separate micro-cron at 15:45.

### QA Gate

```bash
# Create a test order with known stop/target levels
# Wait for EOD checker to run (or trigger manually)
# Verify exit logic by checking order status changes

# Gap-down test: create order with stopLoss=100, today's candle open=98
# Expected: status=STOPPED_OUT, exitReason=GAP_DOWN_STOP, exitPrice=98*0.999

# Target1 test: create order with target1=110, today's high=112
# Expected: status=TARGET1_HIT, partialExits has one entry

# Time stop test: create order 10 days ago for agent_02_breakout, progress < 0.5R
# Expected: status=EXPIRED or appropriate exit, exitReason=TIME_STOP
```

---

## Approval Criteria for QA Gate

- **Minimum:** All numbered acceptance criteria across all 8 items pass.
- **Integration test:** Run the full daily cycle on a market day:
  1. Pre-market gap check runs at 09:10 (or manually triggered)
  2. dailyRunner runs at 09:30 -- regime detected, candles fetched, signals generated, PENDING orders created
  3. Telegram notifications received for each new signal
  4. Fill one order via POST /api/orders/:orderId/fill
  5. EOD checker runs at 16:15 -- evaluates all open positions
  6. DailyRunState shows all stages completed
- **Regression:** Backtest runner produces identical results before and after shared code extraction (run agent_01_vcp backtest, compare trade count and PF).

---

## Known Risks From LEARNINGS.md

1. **[2026-04-04] Compound unique index with Date field does not enforce calendar-day uniqueness.**
   Applies to: Item 3 (live candle upsert). Must normalize dates to midnight UTC: `new Date(dateString + 'T00:00:00Z')`. BacktestCandle schema comment already documents this. Engineering must verify every `new Date()` call in the candle fetch pipeline uses the midnight UTC pattern.

2. **[2026-04-04] In-memory sequential counters reset on server restart.**
   Applies to: Item 1 (order ID generation). The current `generateOrderId()` in `server/lib/orderId.ts` uses an in-memory counter. LEARNINGS.md says to use DB-backed counter. However, the current implementation resets per-day and the compound unique index on Order catches collisions. For this sprint, the existing pattern is acceptable because: (a) server restarts mid-day are unlikely in production, (b) the unique index on orderId catches any collision with a clear 11000 error. Flag for future hardening but do not block this sprint.

3. **[2026-04-05] NSE website API requires session cookie and returns HTML when missing.**
   Applies to: Item 1 (regime detection uses Nifty data). The dailyRunner must NOT call NSE directly. All Nifty data comes from BacktestCandle (populated by Item 3 via Groww API) or from NIFTYBEES proxy candles already in the collection.

4. **[2026-04-04] Mongoose 8 pre-save hook -- next() is not callable.**
   Applies to: Items 9 and 2 (modifying Order schema). Any new pre-save hooks must not declare `next` parameter.

5. **[2026-04-04] server/tsconfig.json glob picks up React frontend files.**
   Applies to: Item 1 (new shared modules in `server/lib/`). New files must be in `server/lib/`, not `src/lib/`. If tsconfig uses explicit includes, new files must be added.

---

## Out of Scope

1. **Post-mortem generation on live trades** (Item 10 in the prerequisites doc) -- deferred to next sprint.
2. **Weekly review cron** (Item 11) -- deferred.
3. **Dashboard accessibility from phone** (Item 12) -- deferred.
4. **Excel trade report for live trades** (Item 13) -- deferred.
5. **P0 dashboard components** (Live Signal Alert Panel, Execution Tracker, Portfolio Heat Gauge) -- separate sprint.
6. **Claude API calls for synthesis agent** -- the dailyRunner in this sprint uses the pure-function signal detectors only. No Claude API calls. The Opus synthesis layer (regime detection via Claude, signal approval/rejection) is a Phase 2 intelligence feature that layers on top of this mechanical foundation.
7. **EOD candle re-fetch at 15:45** -- if the 09:30 candle fetch provides intraday data that updates through the day, a second fetch may not be needed. If Groww only returns completed daily candles after market close, Engineering must add a second fetch. This is an implementation detail to resolve during engineering.
8. **Earnings exit logic in live EOD checker** -- the earnings calendar data pipeline already exists. Wiring earnings exit into the live EOD checker is deferred unless trivially implemented alongside Item 2.

---

## Open Questions

1. **Groww historical candle API -- does it return intraday partial candles before market close?**
   If yes, the 09:30 fetch will have partial data (only 15 minutes of the day). Signal detectors that check today's candle for breakouts need today's OHLCV. Two options:
   - (a) Fetch candles for yesterday and prior (not today), and use today's live quote only for gap checks.
   - (b) Fetch today's partial candle at 09:30, knowing it will be incomplete.
   **Recommendation:** Option (a) is safer. The signal detectors look at yesterday's close and prior history to detect patterns. They do not need today's intraday data. The "entry price" from the signal is typically yesterday's breakout level. Today's data is only needed at EOD for exit evaluation.
   **Engineering must verify** the Groww API behavior and decide.

2. **Should dailyRunner run as a standalone script (like checkPreMarketGap) or as a registered cron job?**
   Current stub is in `src/cron/dailyRunner.ts` and uses `withLock`. It is NOT registered as a cron in server/index.ts. Two options:
   - (a) Register it as a cron in server/index.ts: `cron.schedule('30 9 * * 1-5', runDailyRunner, { timezone: 'Asia/Kolkata' })`
   - (b) Keep it as a standalone script run via external cron (pm2/systemd).
   **Recommendation:** Option (a) -- register in server/index.ts like the other cron jobs. Keeps everything in one process with shared DB connection.

3. **orderId collision risk on server restart.**
   The in-memory counter in `generateOrderId` resets on restart. For live trading, even a single collision would cause a 409 error and a missed signal. Should we upgrade to DB-backed counter in this sprint?
   **Recommendation:** Yes -- upgrade `generateOrderId` to seed from `Order.findOne().sort({ createdAt: -1 })` count for today on first call. This is a 10-line change. Add it as AC for Item 1.

---
