---
SPRINT CONTRACT — Phase 2 Data Pipeline (NSE Client, Market Context, Earnings Guard, EOD Cron) — 2026-04-05
Status: DRAFT

## What We Are Building

A pre-market data pipeline that fetches Nifty/VIX/FII-DII/sector data from NSE (with Groww fallbacks), persists daily market context to MongoDB, refreshes an earnings calendar for earnings-guard checks, fetches news headlines for watchlist stocks, and runs an EOD cron job that evaluates stop/target levels on all open orders. Three new cron jobs (06:00, 06:30, 16:15 IST), two new Mongoose models, and supporting utilities.

## Acceptance Criteria

1. `src/data/nse/nseClient.ts` exports an `nseGet(path)` function that fetches JSON from `www.nseindia.com` with a session cookie. The session cookie has a 30-minute TTL and is refreshed automatically. If NSE returns HTML (bot detection), the function throws an error with message containing "HTML".
2. `src/lib/circuitBreaker.ts` exports a `CircuitBreaker` class. Calling `breaker.check()` returns `true` when under the call limit and `false` when the breaker is open. When the breaker transitions to OPEN, it persists `{ key: breakerName, isOpen: true }` to a `system_state` MongoDB collection. On server restart, the constructor reads persisted state so a tripped breaker stays tripped.
3. `src/data/nse/fiiDii.ts` exports `fetchFiiDiiFlow()` that returns `{ fiiNetCr, fiiActivity, diiNetCr, diiActivity, source }`. If NSE fails, all fields return `0` / `'NEUTRAL'` with `source: 'UNAVAILABLE'`. It never throws.
4. `src/data/nse/sectorIndices.ts` exports `fetchSectorPerformance()` that returns `{ leading, lagging, all }`. Primary source: NSE `/api/allIndices`. Fallback: Groww sector ETF quotes (uses existing `SECTOR_ETFS` list from `server/groww.ts` -- the function must import and call the Groww quote fetcher directly, not via HTTP). If both fail, returns `{ leading: null, lagging: null, all: [], source: 'UNAVAILABLE' }`. It never throws.
5. `src/data/nse/eventCalendar.ts` exports `refreshEarningsCalendar()` that fetches NSE `/api/event-calendar`, upserts events into `EarningsCalendar` model, and returns the count of upserted events. Upsert key is `{ symbol, todayKey, eventType }` -- NOT `{ symbol, eventDate, eventType }`.
6. `src/data/news/newsService.ts` exports `fetchAndPersistNews(symbols: string[])`. It calls the existing `fetchRssItems()` from `server/finnhub.ts`, filters by the provided symbols list (same matching logic as `handleFinnhubNews`), and returns a `Record<string, RssItem[]>` keyed by symbol. No Google News RSS. The result is stored in `MarketContextHistory.newsSnapshot`.
7. `src/lib/earningsGuard.ts` exports `hasEarningsRisk(symbol, entryDate?)`. It queries `EarningsCalendar` for RESULTS or BOARD_MEETING events within -2 to +10 calendar days of `entryDate`. Returns `{ hasRisk: boolean, detail?: string }`. It never throws -- returns `{ hasRisk: false }` on DB errors.
8. `src/lib/withLock.ts` exports `withLock(name, fn)`. It uses an in-memory `Map<string, boolean>`. If the lock is held, it logs a warning and returns without running `fn`. It always releases the lock in a `finally` block. It does NOT persist to MongoDB.
9. `src/models/MarketContextHistory.ts` creates a Mongoose model with: `todayKey` (String, required, unique), `niftyPrice`, `niftyChange1D`, `niftyYearHigh`, `niftyYearLow`, `vix`, `fiiNetCr`, `fiiActivity`, `diiNetCr`, `diiActivity`, `leadingSector`, `laggingSector`, `sectorData` (Mixed array), `newsSnapshot` (Mixed), `sources` (object with per-field source tracking), `createdAt`. Each top-level data field has a corresponding entry in `sources` with value `'NSE' | 'GROWW' | 'UNAVAILABLE'`.
10. `src/models/EarningsCalendar.ts` creates a Mongoose model with: `symbol`, `todayKey` (YYYY-MM-DD string derived from `eventDate` in pre-save hook), `eventDate` (Date), `eventType` (RESULTS | BOARD_MEETING | DIVIDEND | SPLIT | OTHER), `quarter`, `source`, `fetchedAt`. Compound unique index on `{ symbol: 1, todayKey: 1, eventType: 1 }`.
11. `src/models/DailyRunState.ts` gains four new optional fields: `marketContextDone: boolean`, `marketContextId: mongoose.Types.ObjectId`, `earningsGuardDone: boolean`, `earningsRefreshedCount: number`. Existing fields are unchanged.
12. `src/cron/marketContextJob.ts` runs at `0 6 * * 1-5` IST (06:00 IST, weekdays only). It uses `withLock('marketContextJob', ...)`. It fetches Nifty price+change from NSE `/api/allIndices`, falls back to Groww NIFTYBEES quote if NSE fails. It fetches India VIX from the same NSE endpoint, marks `source: 'UNAVAILABLE'` if NSE fails (no VIX fallback). It calls `fetchFiiDiiFlow()`, `fetchSectorPerformance()`, and `fetchAndPersistNews(symbols)`. It saves the result to `MarketContextHistory` and updates `DailyRunState` with `{ marketContextDone: true, marketContextId }`.
13. `src/cron/earningsGuardJob.ts` runs at `30 6 * * 1-5` IST (06:30 IST, weekdays only). It uses `withLock('earningsGuardJob', ...)`. It calls `refreshEarningsCalendar()` and updates `DailyRunState` with `{ earningsGuardDone: true, earningsRefreshedCount }`.
14. `src/cron/eodPriceCheckJob.ts` runs at `15 16 * * 1-5` IST (16:15 IST, weekdays only). It uses `withLock('eodPriceCheckJob', ...)`. It fetches all orders with `{ status: { $in: ['OPEN', 'TARGET1_HIT'] }, isHistorical: false }`. For each order, it calls the existing Groww quote endpoint to get the current price. It evaluates stop loss (currentPrice <= order.stopLoss) and targets (currentPrice >= order.target1, currentPrice >= order.target2). It uses `computePnl()` from `src/lib/slippage.ts` for exit slippage on closes. It adds a price snapshot to the order. It updates `DailyRunState.eodCheckDone = true` when finished. If the circuit breaker trips mid-run, it stops processing and logs which orders were skipped.
15. `src/routes/marketContext.ts` exposes two endpoints: `GET /api/market-context/today` returns the `MarketContextHistory` document for today's `todayKey`, or 404 if not yet fetched. `GET /api/market-context/history?days=7` returns the last N days of market context documents sorted by `todayKey` descending. Default `days` is 7, max is 30.
16. All cron jobs use `node-cron` with `{ timezone: 'Asia/Kolkata' }` option. They are registered in `server/index.ts` on startup.
17. All cron jobs are idempotent: if `DailyRunState` already shows the job as done for today's `todayKey`, the job logs "already done" and exits without re-fetching.
18. Every NSE sub-fetch (Nifty, VIX, FII/DII, sectors) is wrapped in its own try/catch. One sub-fetch failing does NOT abort the entire market context job. The `sources` object in the saved document reflects which sub-fetches succeeded vs. fell back vs. failed.
19. All new files are TypeScript with `.js` extensions on relative imports (ESM-compatible for NodeNext resolution).
20. `server/tsconfig.json` `include` array is updated with explicit file paths for every new backend file -- no globs on `src/lib/` (per LEARNINGS.md).
21. No new npm dependencies. Use Node.js built-in `https` for NSE calls (same pattern as existing `server/groww.ts` and `server/finnhub.ts`). Use `dayjs` (already installed) for date manipulation.

## Technical Approach

### Files to Create

All paths relative to `stocker-app/`:

```
src/lib/withLock.ts
src/lib/circuitBreaker.ts
src/lib/marketContext.ts
src/lib/earningsGuard.ts
src/data/nse/nseClient.ts
src/data/nse/fiiDii.ts
src/data/nse/sectorIndices.ts
src/data/nse/eventCalendar.ts
src/data/news/newsService.ts
src/models/MarketContextHistory.ts
src/models/EarningsCalendar.ts
src/cron/marketContextJob.ts
src/cron/earningsGuardJob.ts
src/cron/eodPriceCheckJob.ts
src/routes/marketContext.ts
```

### Files to Modify

```
src/models/DailyRunState.ts    — add 4 optional fields to interface + schema
server/index.ts                — import and register 3 cron jobs + market-context route
server/tsconfig.json           — add explicit paths for all new backend files
```

### New Dependencies

```
npm install node-cron
npm install -D @types/node-cron
```

`node-cron` is NOT currently in `package.json`. Must be added. `dayjs` is already installed. All HTTP fetching uses Node.js built-in `https` (no axios).

### MongoDB Schema Changes

**New collection: `market_context_histories`**
```typescript
interface IMarketContextHistory extends Document {
  todayKey: string;           // YYYY-MM-DD, unique index
  niftyPrice: number | null;
  niftyChange1D: number | null;
  niftyYearHigh: number | null;
  niftyYearLow: number | null;
  vix: number | null;
  fiiNetCr: number;
  fiiActivity: 'BUYING' | 'SELLING' | 'NEUTRAL';
  diiNetCr: number;
  diiActivity: 'BUYING' | 'SELLING' | 'NEUTRAL';
  leadingSector: string | null;
  laggingSector: string | null;
  sectorData: Array<{
    name: string;
    price: number;
    change1D: number;
    source: 'NSE' | 'GROWW' | 'UNAVAILABLE';
  }>;
  newsSnapshot: Record<string, Array<{
    title: string;
    source: string;
    link: string;
    pubDate: string;
  }>>;
  sources: {
    nifty: 'NSE' | 'GROWW' | 'UNAVAILABLE';
    vix: 'NSE' | 'UNAVAILABLE';
    fiiDii: 'NSE' | 'UNAVAILABLE';
    sectors: 'NSE' | 'GROWW' | 'UNAVAILABLE';
    news: 'RSS' | 'UNAVAILABLE';
  };
  createdAt: Date;
}
// Index: { todayKey: 1 } unique
```

**New collection: `earnings_calendars`**
```typescript
interface IEarningsCalendar extends Document {
  symbol: string;
  todayKey: string;          // YYYY-MM-DD derived from eventDate in pre-save hook
  eventDate: Date;
  eventType: 'RESULTS' | 'BOARD_MEETING' | 'DIVIDEND' | 'SPLIT' | 'OTHER';
  quarter: string | null;
  source: 'NSE' | 'MANUAL';
  fetchedAt: Date;
}
// Compound unique index: { symbol: 1, todayKey: 1, eventType: 1 }
```

**New collection: `system_states`** (circuit breaker persistence)
```typescript
// Simple key-value store. No Mongoose model needed — use raw collection access.
// Document shape: { key: string, isOpen: boolean, openedAt: Date | null }
// Or a lightweight Mongoose model if preferred — Engineering's choice.
```

**Modified: `daily_run_states`** — add optional fields:
```typescript
// Add to IDailyRunState interface:
marketContextDone?: boolean;
marketContextId?: mongoose.Types.ObjectId;
earningsGuardDone?: boolean;
earningsRefreshedCount?: number;

// Add to schema definition:
marketContextDone: { type: Boolean },
marketContextId: { type: Schema.Types.ObjectId },
earningsGuardDone: { type: Boolean },
earningsRefreshedCount: { type: Number },
```

### New Cron Jobs

| Time (IST) | Cron Expression | Job File | Lock Name |
|---|---|---|---|
| 06:00 weekdays | `0 6 * * 1-5` | `src/cron/marketContextJob.ts` | `marketContextJob` |
| 06:30 weekdays | `30 6 * * 1-5` | `src/cron/earningsGuardJob.ts` | `earningsGuardJob` |
| 16:15 weekdays | `15 16 * * 1-5` | `src/cron/eodPriceCheckJob.ts` | `eodPriceCheckJob` |

All three must use `{ timezone: 'Asia/Kolkata' }` in the `node-cron` schedule call.

### New API Routes

| Method | Path | Response |
|---|---|---|
| GET | `/api/market-context/today` | Today's `MarketContextHistory` document or `404 { error: "No market context for today" }` |
| GET | `/api/market-context/history?days=7` | Array of last N `MarketContextHistory` documents, sorted by `todayKey` desc |

### Detailed File Specifications

---

#### `src/lib/withLock.ts`

In-memory cron lock. Prevents overlapping runs of the same job.

```
Exports: withLock(lockName: string, fn: () => Promise<void>): Promise<void>

Behavior:
- Maintains a module-level Map<string, boolean>
- If lock is already held: log '[withLock] {name} already running — skipping' and return
- Otherwise: set lock, await fn(), release lock in finally block
- If fn throws: log the error, release lock, re-throw
```

---

#### `src/lib/circuitBreaker.ts`

Circuit breaker to prevent runaway API calls.

```
Exports: class CircuitBreaker

Constructor(name: string, opts?: { maxCalls?: number, windowMs?: number })
  - name: identifier (e.g. 'Groww', 'NSE')
  - maxCalls: default 500
  - windowMs: default 3600000 (1 hour)
  - On construction: read persisted state from system_states collection
    (use mongoose.connection.db.collection('system_states').findOne({ key: name }))
    Set this.isOpen from persisted value if found.

Method: check(): boolean
  - If isOpen: return false
  - Filter callTimestamps to only those within windowMs
  - If length >= maxCalls: set isOpen = true, persist to DB, log error, return false
  - Otherwise: push Date.now() to callTimestamps, return true

Method: reset(): void
  - Set isOpen = false, clear callTimestamps
  - Persist isOpen = false to DB

DB persistence:
  - Use mongoose.connection.db.collection('system_states') for raw access
  - Document: { key: string, isOpen: boolean, openedAt: Date | null }
  - Use updateOne with upsert

Export pre-built instances:
  export const growwBreaker = new CircuitBreaker('Groww', { maxCalls: 500, windowMs: 3600000 })
  export const nseBreaker = new CircuitBreaker('NSE', { maxCalls: 300, windowMs: 3600000 })
```

---

#### `src/data/nse/nseClient.ts`

NSE session cookie client.

```
Exports: nseGet(path: string): Promise<Record<string, unknown>>

Internal state:
  - sessionCookie: string | null
  - sessionFetchedAt: number
  - SESSION_TTL = 30 * 60 * 1000

Session refresh (internal function):
  - GET https://www.nseindia.com/ with browser-like headers
  - Extract set-cookie headers, join cookie values
  - Store sessionCookie + sessionFetchedAt

nseGet(path):
  - Refresh session if expired or null
  - GET https://www.nseindia.com{path} with Cookie header + JSON Accept + Referer
  - If response body starts with '<': throw Error('NSE returned HTML — bot detection or rate limit')
  - Parse JSON and return
  - Timeout: 15 seconds
  - Use Node.js https module (NOT axios — no new deps)

Headers for all requests:
  User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36
  Accept: application/json
  Accept-Language: en-IN,en;q=0.9
  Referer: https://www.nseindia.com
  X-Requested-With: XMLHttpRequest
```

---

#### `src/data/nse/fiiDii.ts`

FII/DII flow fetcher with UNAVAILABLE fallback.

```
Exports: fetchFiiDiiFlow(): Promise<FiiDiiResult>

Interface FiiDiiResult {
  fiiNetCr: number;
  fiiActivity: 'BUYING' | 'SELLING' | 'NEUTRAL';
  diiNetCr: number;
  diiActivity: 'BUYING' | 'SELLING' | 'NEUTRAL';
  source: 'NSE' | 'UNAVAILABLE';
}

Behavior:
  - Import and use nseBreaker.check() before calling NSE
  - Call nseGet('/api/fiidiiTradeReact')
  - Parse response: first element of array contains FII/DII net values
  - Classify: > 500 Cr = BUYING, < -500 Cr = SELLING, else NEUTRAL
  - On any error: return all-neutral with source 'UNAVAILABLE'
  - NEVER throws
```

---

#### `src/data/nse/sectorIndices.ts`

Sector indices fetcher with Groww ETF fallback.

```
Exports: fetchSectorPerformance(): Promise<SectorResult>

Interface SectorEntry {
  name: string;
  price: number;
  change1D: number;
  yearHigh?: number;
  yearLow?: number;
  source: 'NSE' | 'GROWW' | 'UNAVAILABLE';
}

Interface SectorResult {
  leading: SectorEntry | null;
  lagging: SectorEntry | null;
  all: SectorEntry[];
  source: 'NSE' | 'GROWW' | 'UNAVAILABLE';
}

NSE sector indices to track:
  NIFTY IT, NIFTY BANK, NIFTY AUTO, NIFTY PHARMA,
  NIFTY FMCG, NIFTY METAL, NIFTY REALTY, NIFTY ENERGY,
  NIFTY INFRA, NIFTY MEDIA, NIFTY PSU BANK

Behavior:
  1. Try: nseGet('/api/allIndices'), filter for SECTOR_INDICES, map to SectorEntry with source 'NSE'
  2. If NSE fails: use Groww fallback
     - Import growwFetch from server/groww.ts (the raw function, not the HTTP handler)
     - For each SECTOR_ETF in the existing SECTOR_ETFS list: call growwFetch quote
     - Map ETF results to SectorEntry with source 'GROWW'
  3. If both fail: return { leading: null, lagging: null, all: [], source: 'UNAVAILABLE' }
  4. Sort all entries by change1D descending. leading = first, lagging = last.
  - NEVER throws

IMPORTANT: To use growwFetch from server/groww.ts, Engineering must first export it.
Add `export { growwFetch }` to server/groww.ts (or refactor into a shared function).
This is the ONLY modification to groww.ts needed in this sprint.
```

---

#### `src/data/nse/eventCalendar.ts`

Earnings calendar refresher.

```
Exports: refreshEarningsCalendar(): Promise<number>

Behavior:
  - Call nseGet('/api/event-calendar')
  - If response is not an array or is empty: return 0
  - For each event:
    - Extract symbol, eventDate, eventType (mapped via mapEventType)
    - Derive todayKey from eventDate: dayjs(eventDate).format('YYYY-MM-DD')
    - Upsert into EarningsCalendar with filter { symbol, todayKey, eventType }
    - Set: { symbol, todayKey, eventDate, eventType, quarter, source: 'NSE', fetchedAt: new Date() }
  - Return count of events processed
  - On error: log and return 0

mapEventType(purpose: string): EventType
  - Contains 'results' or 'financials' -> RESULTS
  - Contains 'board meeting' or 'board of directors' -> BOARD_MEETING
  - Contains 'dividend' -> DIVIDEND
  - Contains 'split' or 'bonus' -> SPLIT
  - Otherwise -> OTHER
```

---

#### `src/data/news/newsService.ts`

News headline fetcher using existing RSS infrastructure.

```
Exports: fetchAndPersistNews(symbols: string[]): Promise<Record<string, RssItem[]>>

Behavior:
  - Import fetchRssItems from server/finnhub.ts
    (Engineering must add `export { fetchRssItems, RssItem }` to finnhub.ts)
  - Call fetchRssItems() once
  - For each symbol in the input array:
    - Build search terms: lowercase symbol + known abbreviations
      (reuse the ABBREV_MAP from server/finnhub.ts -- export it)
    - Filter RSS items where title+description contains any search term
    - Store up to 5 matching items per symbol
  - Return the result map
  - On error: log and return empty object
  - NEVER throws

IMPORTANT: Engineering must export fetchRssItems, RssItem, and ABBREV_MAP
from server/finnhub.ts. These are the ONLY modifications to finnhub.ts.
```

---

#### `src/lib/earningsGuard.ts`

Earnings risk check utility.

```
Exports: hasEarningsRisk(symbol: string, entryDate?: Date): Promise<EarningsRiskResult>

Interface EarningsRiskResult {
  hasRisk: boolean;
  detail?: string;
}

Constants:
  DANGER_WINDOW_BEFORE = 2  (calendar days before event)
  DANGER_WINDOW_AFTER = 10  (calendar days after event)

Behavior:
  - Default entryDate to new Date()
  - Query EarningsCalendar for:
    symbol (uppercased),
    eventDate between (entryDate - 2 days) and (entryDate + 10 days),
    eventType in ['RESULTS', 'BOARD_MEETING']
  - If events found: return { hasRisk: true, detail: "RESULTS on 15-Apr-2026, BOARD_MEETING on 20-Apr-2026" }
  - If no events: return { hasRisk: false }
  - On DB error: log warning, return { hasRisk: false }
  - NEVER throws
```

---

#### `src/lib/marketContext.ts`

Builds and persists the daily market context document.

```
Exports: buildAndSaveMarketContext(): Promise<IMarketContextHistory | null>

This is the orchestrator function called by the cron job. It:

1. Compute todayKey = dayjs().format('YYYY-MM-DD')
2. Check if MarketContextHistory already exists for todayKey -- if so, return it (idempotent)
3. Initialize sources object: all fields start as 'UNAVAILABLE'

4. Try: Fetch Nifty + VIX from nseGet('/api/allIndices')
   - Find NIFTY 50 entry -> extract last, percentChange, yearHigh, yearLow
   - Set sources.nifty = 'NSE'
   - Find INDIA VIX entry -> extract last
   - Set sources.vix = 'NSE'
   Catch: (Nifty fallback)
   - Call growwFetch for NIFTYBEES quote
   - Use last_price as niftyPrice proxy (approximate)
   - Set sources.nifty = 'GROWW'
   - VIX stays UNAVAILABLE (no fallback)

5. Try: fetchFiiDiiFlow() -- already never throws, returns source field

6. Try: fetchSectorPerformance() -- already never throws, returns source field

7. Fetch news: fetchAndPersistNews(watchlistSymbols)
   - watchlistSymbols: hardcode the NIFTY50_SYMBOLS array from server/groww.ts
     (import it -- Engineering must export it)
   - Set sources.news = 'RSS' on success, 'UNAVAILABLE' on failure

8. Create MarketContextHistory document with all collected data

9. Upsert DailyRunState for todayKey: { marketContextDone: true, marketContextId: doc._id }

10. Return the saved document

On fatal error: log, return null
```

---

#### `src/cron/marketContextJob.ts`

```
Imports: cron from 'node-cron', withLock, buildAndSaveMarketContext

Exports: function registerMarketContextJob(): void

Behavior:
  cron.schedule('0 6 * * 1-5', async () => {
    await withLock('marketContextJob', async () => {
      console.log('[marketContextJob] Starting 06:00 IST run')
      const result = await buildAndSaveMarketContext()
      if (result) {
        console.log(`[marketContextJob] Done — Nifty: ${result.niftyPrice}, VIX: ${result.vix}`)
      } else {
        console.error('[marketContextJob] Failed — buildAndSaveMarketContext returned null')
      }
    })
  }, { timezone: 'Asia/Kolkata' })
```

---

#### `src/cron/earningsGuardJob.ts`

```
Imports: cron from 'node-cron', withLock, refreshEarningsCalendar, DailyRunState
Import dayjs for todayKey

Exports: function registerEarningsGuardJob(): void

Behavior:
  cron.schedule('30 6 * * 1-5', async () => {
    await withLock('earningsGuardJob', async () => {
      const todayKey = dayjs().format('YYYY-MM-DD')
      // Idempotency check
      const existing = await DailyRunState.findOne({ todayKey })
      if (existing?.earningsGuardDone) {
        console.log('[earningsGuardJob] Already done for today — skipping')
        return
      }
      console.log('[earningsGuardJob] Starting 06:30 IST run')
      const count = await refreshEarningsCalendar()
      await DailyRunState.updateOne(
        { todayKey },
        { $set: { earningsGuardDone: true, earningsRefreshedCount: count } },
        { upsert: true }
      )
      console.log(`[earningsGuardJob] Done — ${count} events refreshed`)
    })
  }, { timezone: 'Asia/Kolkata' })
```

---

#### `src/cron/eodPriceCheckJob.ts`

```
Imports: cron from 'node-cron', withLock, Order, DailyRunState,
  computePnl from slippage, growwBreaker from circuitBreaker,
  growwFetch (or a wrapper) for live quotes, dayjs

Exports: function registerEodPriceCheckJob(): void

Behavior:
  cron.schedule('15 16 * * 1-5', async () => {
    await withLock('eodPriceCheckJob', async () => {
      const todayKey = dayjs().format('YYYY-MM-DD')
      const existing = await DailyRunState.findOne({ todayKey })
      if (existing?.eodCheckDone) {
        console.log('[eodPriceCheck] Already done for today — skipping')
        return
      }

      const openOrders = await Order.find({
        status: { $in: ['OPEN', 'TARGET1_HIT'] },
        isHistorical: false
      })

      if (openOrders.length === 0) {
        console.log('[eodPriceCheck] No open orders')
        await DailyRunState.updateOne(
          { todayKey },
          { $set: { eodCheckDone: true } },
          { upsert: true }
        )
        return
      }

      console.log(`[eodPriceCheck] Checking ${openOrders.length} open orders`)
      let processed = 0
      let skipped = 0

      for (const order of openOrders) {
        if (!growwBreaker.check()) {
          console.error('[eodPriceCheck] Circuit breaker OPEN — stopping')
          skipped = openOrders.length - processed
          break
        }

        try {
          // Fetch current price via Groww quote
          const quoteData = await growwFetch('/v1/live-data/quote', {
            trading_symbol: order.symbol.replace(/\.(NS|BO)$/, ''),
            exchange: order.exchange || 'NSE',
            segment: 'CASH'
          })
          const currentPrice = (quoteData.last_price as number) ?? 0
          if (!currentPrice) { processed++; continue }

          const dayChange = (quoteData.day_change_perc as number) ?? 0

          // Add price snapshot
          order.priceSnapshots = order.priceSnapshots || []
          order.priceSnapshots.push({
            date: new Date(),
            price: currentPrice,
            dayChange,
            niftyChange: 0  // filled by market context if available
          })

          // Update MAE / MFE
          const entryP = order.effectiveEntryPrice || order.entryPrice || 0
          if (entryP > 0 && order.priceSnapshots.length > 0) {
            const excursions = order.priceSnapshots.map(
              s => ((s.price - entryP) / entryP) * 100
            )
            order.maxAdverseExcursion = Math.min(...excursions)
            order.maxFavorableExcursion = Math.max(...excursions)
          }

          // Evaluate stop loss
          if (order.stopLoss && currentPrice <= order.stopLoss) {
            const { effectiveExit, pnlPct } = computePnl(entryP, currentPrice)
            order.status = 'STOPPED_OUT'
            order.exitDate = new Date()
            order.exitPrice = currentPrice
            order.exitReason = 'Stop loss triggered'
            order.pnlPct = pnlPct
            order.holdingDays = Math.ceil(
              (Date.now() - new Date(order.entryDate).getTime()) / 86400000
            )
            if (order.positionSizeShares && entryP) {
              order.pnlAbsolute = (pnlPct / 100) * order.positionSizeShares * entryP
            }
            await order.save()
            console.log(`[eodPriceCheck] STOPPED_OUT: ${order.symbol} at ${currentPrice} (${pnlPct.toFixed(2)}%)`)
            processed++
            continue
          }

          // Evaluate Target 1
          if (order.target1 && currentPrice >= order.target1 && order.status === 'OPEN') {
            order.status = 'TARGET1_HIT'
            console.log(`[eodPriceCheck] TARGET1_HIT: ${order.symbol} at ${currentPrice}`)
          }

          // Evaluate Target 2
          if (order.target2 && currentPrice >= order.target2 && order.status === 'TARGET1_HIT') {
            const { effectiveExit, pnlPct } = computePnl(entryP, currentPrice)
            order.status = 'TARGET2_HIT'
            order.exitDate = new Date()
            order.exitPrice = currentPrice
            order.exitReason = 'Target 2 reached'
            order.pnlPct = pnlPct
            order.holdingDays = Math.ceil(
              (Date.now() - new Date(order.entryDate).getTime()) / 86400000
            )
            if (order.positionSizeShares && entryP) {
              order.pnlAbsolute = (pnlPct / 100) * order.positionSizeShares * entryP
            }
            await order.save()
            console.log(`[eodPriceCheck] TARGET2_HIT: ${order.symbol} at ${currentPrice} (${pnlPct.toFixed(2)}%)`)
            processed++
            continue
          }

          await order.save()
          processed++

          // Rate limit: 100ms between Groww calls
          await new Promise(r => setTimeout(r, 100))

        } catch (err) {
          console.error(`[eodPriceCheck] Error on ${order.symbol}: ${(err as Error).message}`)
          processed++
        }
      }

      if (skipped > 0) {
        console.warn(`[eodPriceCheck] Skipped ${skipped} orders due to circuit breaker`)
      }

      await DailyRunState.updateOne(
        { todayKey },
        { $set: { eodCheckDone: true } },
        { upsert: true }
      )
      console.log(`[eodPriceCheck] Done — processed ${processed}, skipped ${skipped}`)
    })
  }, { timezone: 'Asia/Kolkata' })
```

---

#### `src/routes/marketContext.ts`

```
Express router with two GET endpoints.

GET /api/market-context/today
  - Compute todayKey = dayjs().format('YYYY-MM-DD')
  - Find MarketContextHistory by todayKey
  - If found: return 200 with document
  - If not: return 404 { error: 'No market context for today' }

GET /api/market-context/history
  - Query param: days (default 7, max 30, min 1)
  - Find MarketContextHistory sorted by todayKey desc, limit to days
  - Return 200 with array
```

---

### Modifications to Existing Files

#### `src/models/DailyRunState.ts`

Add to `IDailyRunState` interface:
```typescript
marketContextDone?: boolean;
marketContextId?: mongoose.Types.ObjectId;
earningsGuardDone?: boolean;
earningsRefreshedCount?: number;
```

Add to schema definition (after `approvalCriteria`):
```typescript
marketContextDone: { type: Boolean },
marketContextId: { type: Schema.Types.ObjectId },
earningsGuardDone: { type: Boolean },
earningsRefreshedCount: { type: Number },
```

#### `server/index.ts`

Add imports:
```typescript
import { registerMarketContextJob } from '../src/cron/marketContextJob.js'
import { registerEarningsGuardJob } from '../src/cron/earningsGuardJob.js'
import { registerEodPriceCheckJob } from '../src/cron/eodPriceCheckJob.js'
import marketContextRoutes from '../src/routes/marketContext.js'
```

After `connectDB()`, add:
```typescript
// Register cron jobs
registerMarketContextJob()
registerEarningsGuardJob()
registerEodPriceCheckJob()
```

After the existing `app.use('/api/orders', orderRoutes)` line, add:
```typescript
app.use('/api/market-context', marketContextRoutes)
```

#### `server/tsconfig.json`

Add to the `include` array (explicit paths, no globs):
```json
"../src/lib/withLock.ts",
"../src/lib/circuitBreaker.ts",
"../src/lib/marketContext.ts",
"../src/lib/earningsGuard.ts",
"../src/data/nse/nseClient.ts",
"../src/data/nse/fiiDii.ts",
"../src/data/nse/sectorIndices.ts",
"../src/data/nse/eventCalendar.ts",
"../src/data/news/newsService.ts",
"../src/models/MarketContextHistory.ts",
"../src/models/EarningsCalendar.ts",
"../src/cron/marketContextJob.ts",
"../src/cron/earningsGuardJob.ts",
"../src/cron/eodPriceCheckJob.ts",
"../src/routes/marketContext.ts"
```

#### `server/groww.ts`

Export the following (add `export` keyword or add to an export block):
- `growwFetch` function (already exists, just needs to be exported)
- `NIFTY50_SYMBOLS` array (already exists, just needs to be exported)
- `SECTOR_ETFS` array (already exists, just needs to be exported)

#### `server/finnhub.ts`

Export the following:
- `fetchRssItems` function
- `RssItem` interface
- `ABBREV_MAP` constant

---

## Approval Criteria for QA Gate

### Minimum

All 21 acceptance criteria pass.

### Test Scenarios QA Must Run

**1. NSE Client session handling:**
```bash
# Import nseGet in a test script, call it twice within 30 min — second call should reuse session
npx tsx -e "import { nseGet } from './src/data/nse/nseClient.js'; const r = await nseGet('/api/allIndices'); console.log(typeof r, Object.keys(r).length)"
```

**2. Circuit breaker persistence:**
```bash
# Trip the breaker by setting maxCalls to 1, verify isOpen is persisted
# Restart the server, verify the breaker is still open
# Check system_states collection in MongoDB
mongosh --eval "db.system_states.find()"
```

**3. Market context job (manual trigger):**
```bash
curl http://localhost:3001/api/market-context/today
# Should return 404 before the job runs

# Trigger manually (Engineering should expose a manual trigger or test script)
npx tsx -e "import { buildAndSaveMarketContext } from './src/lib/marketContext.js'; const r = await buildAndSaveMarketContext(); console.log(JSON.stringify(r, null, 2))"

curl http://localhost:3001/api/market-context/today
# Should return the context document with sources object showing which fetches succeeded
```

**4. Market context fallback (simulate NSE failure):**
```bash
# Verify that when NSE is down:
# - niftyPrice comes from NIFTYBEES (source: 'GROWW')
# - vix is null (source: 'UNAVAILABLE')
# - fiiDii shows source: 'UNAVAILABLE'
# - sectorData shows source: 'GROWW' per entry
# Check the sources object in the response
```

**5. Earnings calendar refresh:**
```bash
npx tsx -e "import { refreshEarningsCalendar } from './src/data/nse/eventCalendar.js'; const n = await refreshEarningsCalendar(); console.log('Events:', n)"
mongosh --eval "db.earnings_calendars.countDocuments()"
```

**6. Earnings guard utility:**
```bash
npx tsx -e "import { hasEarningsRisk } from './src/lib/earningsGuard.js'; const r = await hasEarningsRisk('RELIANCE'); console.log(r)"
```

**7. EOD price check (requires at least one OPEN order):**
```bash
# Create a test OPEN order via API first, then:
# Manually invoke the eod job or wait for 16:15
# Verify: price snapshot added, MAE/MFE updated, stop/target evaluated
curl http://localhost:3001/api/orders?status=OPEN
```

**8. Idempotency check:**
```bash
# Run buildAndSaveMarketContext() twice in succession
# Verify only one MarketContextHistory document exists for today
mongosh --eval "db.market_context_histories.find({ todayKey: '2026-04-05' }).count()"
# Should return 1
```

**9. withLock concurrency:**
```bash
# Trigger the same cron job twice simultaneously (e.g., two concurrent curl requests to a test endpoint)
# Second invocation should log "already running — skipping"
```

**10. History endpoint:**
```bash
curl "http://localhost:3001/api/market-context/history?days=3"
# Should return array sorted by todayKey desc
curl "http://localhost:3001/api/market-context/history?days=100"
# Should clamp to 30 and return at most 30 entries
```

**11. TypeScript compilation:**
```bash
cd stocker-app && npx tsc -p server/tsconfig.json --noEmit
# Must complete with zero errors
```

**12. EarningsCalendar unique index:**
```bash
# Insert two events with same symbol + todayKey + eventType — second should be upserted, not duplicated
mongosh --eval "db.earnings_calendars.getIndexes()"
# Verify compound unique index exists on { symbol: 1, todayKey: 1, eventType: 1 }
```

### Known Edge Cases

- NSE returns HTML on bot detection. nseClient must detect this (check if body starts with `<`) and throw, not try to parse as JSON.
- Groww session token expires at 06:00 IST daily. The 06:00 market context job may hit this exact window. The existing retry-on-UNAUTHORIZED logic in `growwFetch` handles this, but QA should verify the 06:00 job succeeds.
- NSE `/api/event-calendar` may return events with missing `symbol` field. Engineering must skip events where `symbol` is falsy.
- EarningsCalendar pre-save hook must derive `todayKey` from `eventDate`, not from `new Date()`. This is the date of the event, not the date of fetch.

---

## Known Risks From LEARNINGS.md

1. **[SCHEMA] Compound unique index with Date field does not enforce calendar-day uniqueness** — Directly applies to `EarningsCalendar`. The sprint spec already mandates keying on `todayKey` (YYYY-MM-DD string derived from `eventDate`), not on the raw `eventDate` timestamp. Engineering must use a pre-save hook identical in pattern to the one in `Order.ts`.

2. **[SCHEMA] Mongoose 8 pre-save hook -- next() is not callable** — Both new models (`MarketContextHistory`, `EarningsCalendar`) add pre-save hooks. They must NOT declare `next` as a parameter. Use `function() { ... }` with no args, return void.

3. **[PATTERN] server/tsconfig.json glob picks up React frontend files** — The sprint spec lists explicit file paths in `tsconfig.json` include, not globs. Engineering must NOT add `../src/data/**/*.ts` or `../src/lib/**/*.ts` as globs.

4. **[PATTERN] In-memory sequential counters reset on server restart** — The `withLock` utility uses in-memory state which resets on restart. This is acceptable for a lock (a lock that clears on restart is safe -- the job just runs again). The circuit breaker `isOpen` flag IS persisted to MongoDB per spec, so a tripped breaker survives restarts. But the circuit breaker's `callTimestamps` array is in-memory and resets on restart -- this is intentional (the window count resets, which is safe since we only need to prevent runaway loops within a single process lifetime).

---

## Out of Scope

- **Instrument model** — deferred to Sprint 2.5
- **Stock personality classifier** — deferred to Sprint 2.5
- **Screener.in scraper** — deferred to Sprint 2.5
- **Google News RSS** — explicitly excluded. News comes from existing finnhub.ts RSS feeds only.
- **NSE Announcements fetcher** (corporate announcements) — deferred to Sprint 2.5
- **Agent performance update on order close** (updateAgentPerformance) — deferred. EOD job closes orders and computes P&L but does NOT update Agent.performance stats. That logic belongs to the post-mortem/synthesis layer in Phase 3.
- **Pattern re-validation** (validatePattern) — deferred. EOD job does NOT invalidate patterns. It only checks stop/target.
- **React/frontend changes** — no dashboard updates in this sprint.
- **Telegram or email alerts** — deferred to Phase 5.
- **Backtest mode** — all new code operates on live data only (`isHistorical: false`).

## Open Questions

1. **growwFetch export**: `growwFetch` in `server/groww.ts` is currently a module-level function (not exported). Engineering needs to add `export` to it. Confirm this does not break the existing `handleGrowwQuote` etc. handlers (it should not -- adding `export` to an existing function is backward-compatible).

2. **NIFTY50_SYMBOLS as watchlist**: The market context job uses the hardcoded `NIFTY50_SYMBOLS` array as the default watchlist for news fetching. In Sprint 2.5, when the Instrument model exists, this should switch to querying active instruments. For now, importing the constant from `server/groww.ts` is sufficient.

3. **node-cron installation**: `node-cron` is NOT in `package.json`. Engineering must run `npm install node-cron` and `npm install -D @types/node-cron` before starting.

---
