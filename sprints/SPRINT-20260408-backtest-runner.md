---
SPRINT CONTRACT -- Backtest Runner + Signal Logic -- 2026-04-08
Status: READY

## What We Are Building

A day-by-day backtest replay engine that fetches historical OHLCV candles from the Groww API, stores them in `BacktestCandle`, runs each of the 5 seeded agents' signal detection algorithms against that candle history, generates `Order` documents (isHistorical: true, dataSource: BACKTEST), computes portfolio metrics (equity curve, Sharpe, drawdown, profit factor), and writes a completed `BacktestRun` document. No Claude LLM calls are made during backtesting -- all signal logic is deterministic code derived from each agent's strategy params.

---

## Canonical Backtest Configuration

```yaml
execution:
  entry_price:     next_day_open
  slippage_large:  0.03%   # Nifty 50 stocks
  slippage_mid:    0.075%  # Nifty 51–100 stocks
  brokerage:       ₹20 per leg (entry + exit = ₹40 round-trip)

capital:
  base_per_agent:  ₹10,00,000 (fixed, not depleted)
  max_position:    20% (₹2,00,000)
  min_position:    5%  (₹50,000)
  max_concurrent:  5 open positions per agent

position_sizing:
  method:          agent.positionSizePct × volatilityScalar
  volatility_norm: ATR(14)/price, target 0.5% daily exposure
  scalar_cap:      1.5× (never inflate beyond 1.5× base size)
  pyramid:         60% at signal candle breakout, 40% on day+1 pullback confirmation

stops:
  gap_down:        exit at open if open < stopLoss (gap-down scenario)
  intraday:        exit at stopLoss if low < stopLoss (normal hit)
  trailing:        exit at next open if close < EMA(20)

universe:
  index:           NIFTY 100
  liquidity_filter: 20d avg turnover > ₹100Cr AND 20d avg delivery% > 35%

indicators:
  rsi:             Wilder's SMMA (period=14)
  rsi_warmup:      28 candles minimum before first signal
  rsi_thresholds:
    nifty50_stocks:  oversold=30, overbought=70
    nifty100_stocks: oversold=25, overbought=75

regime_filter:
  runs:            sequential, before all agent signal detection
  source:          NIFTY index candles (symbol: "NIFTY" or closest proxy)
  HIGH_VOLATILITY: vix > 22 → only agent_07_oversold active
  BEAR_MARKET:     close < sma(200) → agent_01_vcp and agent_02_breakout disabled
  WEAK_BREADTH:    advance/decline < 0.4 → all agents at 50% position size
  BULL_MARKET:     default → all agents active, full size

agents:
  execution:       concurrent (Promise.all)
  api_semaphore:   max 10 concurrent Groww candle requests

metrics:
  primary:         fixed-capital P&L (strategy quality)
  secondary:       compounded equity curve (real-world projection)
  haircut:         40% applied to winRate and profitFactor (existing AC)
```

---

## Acceptance Criteria

### Part A -- Candle Fetcher

1. A CLI script exists at `server/scripts/fetchCandles.ts` that can be run standalone via `npx tsx server/scripts/fetchCandles.ts`. It connects to MongoDB, fetches daily candles for all NIFTY 100 symbols from the Groww API, and stores them in the `backtest_candles` collection.

2. The script uses the `NIFTY100_SYMBOLS` array exported from `server/groww.ts` (100 symbols). No separate hardcoded list.

3. The script fetches up to 1080 days of daily candles per symbol (the Groww API maximum). The date range is `today - 1080 days` to `today`.

4. The script respects Groww rate limits: maximum 10 requests per second, 300 requests per minute. It implements a simple delay-based throttle (minimum 120ms between requests, plus a 1-second pause after every 10 requests).

5. All candle dates are normalised to midnight UTC before insert: `new Date(dateString + 'T00:00:00Z')`. This is enforced in the candle-transform step, not left to the caller.

6. Candles are upserted using `bulkWrite` with `updateOne` + `upsert: true` operations, keyed on the compound unique index fields `{ symbol, exchange, interval, date }`. No duplicate-key errors on re-runs.

7. The script logs progress: `[fetchCandles] RELIANCE: fetched 720 candles, upserted 720 (3/100)`. On completion: `[fetchCandles] Done. 100 symbols, 72000 candles total, 12 failures.` Failed symbols are listed with error messages.

8. The script accepts optional CLI arguments: `--symbols RELIANCE,TCS` (override symbol list), `--days 365` (override lookback). Defaults: all NIFTY 100, 1080 days.

9. If a symbol fetch fails (network error, Groww rate limit 429, etc.), the script logs the error and continues to the next symbol. It does not abort the entire run.

10. The script applies the liquidity filter before storing candles: symbols with 20-day average daily turnover below ₹100Cr or 20-day average delivery percentage below 35% are skipped with a logged warning. This filter is applied post-fetch based on the fetched candle data itself.

### Part B -- Backtest Runner

11. A function `runBacktest(agentId: string, dateRange: { start: Date, end: Date }, options?: BacktestOptions)` exists in `server/backtest/runner.ts`. It returns a Promise that resolves with the completed `BacktestRun` document.

12. The runner loads candles from `BacktestCandle` (not from the Groww API) for all NIFTY 100 symbols within the specified date range. If candle data is missing or insufficient, the runner sets the BacktestRun status to FAILED with a descriptive error message.

13. The runner iterates day-by-day in chronological order. Before processing any agent signals, it runs the regime filter sequentially against NIFTY index candles. The regime filter result determines which agents are active and at what position size for that day.

14. The regime filter applies the following rules based on that day's NIFTY index candles:
    - `vix > 22` → regime `HIGH_VOLATILITY`: only `agent_07_oversold` is active, all other agents skip signal detection.
    - `close < sma(200)` → regime `BEAR_MARKET`: `agent_01_vcp` and `agent_02_breakout` are disabled for the day.
    - `advanceDeclineRatio < 0.4` → regime `WEAK_BREADTH`: all agents remain active but position size is reduced by 50%.
    - All other days → regime `BULL_MARKET`: all agents active at full size.

15. After the regime filter runs sequentially, all active agents run concurrently via `Promise.all()` for signal detection. The Groww API semaphore caps simultaneous candle-fetch requests at 10 during the initial candle load phase.

16. For each trading day and each symbol, the runner calls the agent's signal detector with the available candle history up to (and including) that day. The signal detector never sees future candles.

17. When a signal detector returns a signal, the runner creates an `Order` document with: `isHistorical: true`, `dataSource: 'BACKTEST'`, `backtestRunId` set to the run's `runId`, `agentId`, `agentVersion`, `symbol`, `exchange: 'NSE'`, `entryDate` set to the signal day, `entryPrice` set to the next day's open (simulating next-day-open execution), `effectiveEntryPrice` computed via `applySlippage(entryPrice, 'BUY')` using the tier-appropriate slippage rate (0.03% for Nifty 50 stocks, 0.075% for Nifty 51-100 stocks), `stopLoss`, `target1`, `target2` as returned by the signal detector. Brokerage of ₹20 is recorded at entry and ₹20 at exit (₹40 round-trip total) and deducted from P&L.

18. Open positions are tracked and evaluated each subsequent day. Exit conditions are checked in the following priority order:
    - (a) Gap-down stop: `open <= stopLoss` → exit at `open * 0.999` (gap-down: exit at open with 0.1% additional slippage).
    - (b) Intraday stop: `low <= stopLoss` (and open > stopLoss) → exit at `stopLoss * 0.999`.
    - (c) Trailing stop: `close < EMA(20)` → exit at next day's open.
    - (d) Target1 hit: `high >= target1` → book 50% at target1, trail stop to entry.
    - (e) Target2 hit: `high >= target2` → exit remaining at target2.
    - (f) Max holding period expired → exit at that day's close.
    Exit prices have slippage applied via `applySlippage(exitPrice, 'SELL')`.

19. The runner enforces a maximum of 5 concurrent open positions per agent at any time. If 5 positions are already open and a new signal fires, the signal is skipped (logged but not acted on).

20. Position sizing uses the volatility scalar formula: `atrPct = ATR(14) / currentPrice`, `volatilityScalar = 0.5% / atrPct`, `finalPositionPct = agent.positionSizePct × min(volatilityScalar, 1.5)`. The resulting allocation is capped at 20% of capital (₹2,00,000) and floored at 5% of capital (₹50,000). Capital base is fixed at ₹10,00,000 per agent and is never depleted between trades. `positionSizeShares` = floor(allocationAmount / effectiveEntryPrice). Entry is split 60% at the signal candle breakout and 40% on first pullback confirmation (optional pyramid leg).

21. A CLI script `server/scripts/runBacktest.ts` exists for manual invocation: `npx tsx server/scripts/runBacktest.ts --agent agent_01_vcp --start 2024-01-01 --end 2025-12-31`. It creates a BacktestRun document, runs the backtest, and prints a summary.

22. An API endpoint `POST /api/backtest-runs/:runId/start` exists that triggers the runner for an existing BacktestRun document in RUNNING status. The endpoint returns immediately with `{ status: 'started', runId }` and runs the backtest asynchronously. On completion, it updates the BacktestRun document with metrics. On failure, it sets status to FAILED with an error message.

23. Live and backtest records are never mixed in any aggregation. All Order queries in the runner hardcode `isHistorical: true, dataSource: 'BACKTEST'`.

### Part C -- Signal Logic

24. Each signal detector is a pure function in `server/backtest/signals/{agentId}.ts` with the signature: `detectSignal(candles: IBacktestCandle[], params: Record<string, unknown>): Signal | null`. The `candles` array is sorted oldest-first, with the last element being "today". The function is stateless -- all state is derived from the candle window.

25. The `Signal` interface is defined in `server/backtest/signals/types.ts`: `{ symbol, entryPrice, stopLoss, target1, target2, setup (string description), confidence (0-1) }`.

26. Agent `agent_06_cash` (Cash Sentinel) has a signal detector that always returns `null`. The runner creates zero orders for this agent and produces an equity curve that is flat at 0% for every trading day.

27. Agent `agent_01_vcp` signal detector implements the exact VCP algorithm specified in the Technical Approach (see below). It requires a minimum 60-candle lookback window. If fewer than 28 candles are available after the warm-up period, the function returns null and marks the day as `insufficient_data`.

28. Agent `agent_02_breakout` signal detector implements the exact breakout algorithm specified in the Technical Approach. It requires a minimum 30-candle lookback window. RSI warm-up of 28 candles is enforced before any signal is generated.

29. Agent `agent_07_oversold` signal detector implements the exact oversold bounce algorithm specified in the Technical Approach. It requires a minimum 30-candle lookback window. For Nifty 100 stocks outside the Nifty 50, the oversold threshold is 25 (not 30) and the overbought threshold is 75 (not 70). RSI warm-up of 28 candles is enforced.

30. Agent `agent_11_range` signal detector implements the exact range-trading algorithm specified in the Technical Approach. It requires a minimum 60-candle lookback window.

31. Each signal detector uses the agent's strategy params (from the BacktestRun's `agentParamsSnapshot`) for all thresholds. No hardcoded magic numbers -- every threshold comes from params.

32. The RSI implementation uses Wilder's SMMA (not simple EMA). The formula is: `smoothed_avg = (prev_avg × (period - 1) + current_value) / period`. The first `period` values are initialised with a simple mean. A minimum of 28 candles (2 × RSI period) must be available before the function emits any signal; candles inside the warm-up window are marked `insufficient_data` and produce no trades.

### Part D -- Metric Computation

33. After all simulated orders are generated and closed, the runner computes raw metrics: `totalTrades`, `wins` (pnlPct > 0), `losses` (pnlPct <= 0), `winRate` (wins/totalTrades * 100), `profitFactor` (sum of winning pnlPct / abs(sum of losing pnlPct)), `maxDrawdown`, `sharpeRatio`, `avgHoldDays`, `avgRR` (average actualRR = pnlPct / risk where risk = (entry - stop) / entry * 100), `avgWinPct`, `avgLossPct`, `maxConsecutiveLosses`.

34. `maxDrawdown` is computed as the maximum peak-to-trough decline on the cumulative PnL equity curve, expressed as a percentage.

35. `sharpeRatio` is annualised: `(mean(dailyReturns) - riskFreeDaily) / stddev(dailyReturns) * sqrt(252)`, where `riskFreeDaily = 0.065 / 252` (6.5% annualised risk-free rate for India).

36. `equityCurve` is an array of `{ date, cumulativePnlPct }` with one entry per trading day in the date range. On days with no trade activity, the curve carries forward the previous value. The first entry starts at 0. This is the fixed-capital equity curve (primary metric). A second array `compoundedEquityCurve` of `{ date, portfolioValue }` is also computed and stored, starting at ₹10,00,000 and reinvesting all P&L -- this is the real-world projection (secondary metric).

37. After raw metrics are computed, the runner calls the existing `computeAdjustedMetrics()` function from `server/routes/backtestRuns.ts` (which must be extracted to a shared utility) to apply the 40% haircut. Both raw and adjusted metrics are stored on the BacktestRun document.

38. The completed BacktestRun document includes `survivorshipNote` (auto-generated via `generateSurvivorshipNote()`), `backtestReliability` (copied from the Agent document), `totalOrdersCreated`, `equityCurve`, `compoundedEquityCurve`, `completedAt`, `durationMs`, and the agent's `latestBacktestRunId` is updated.

39. Gap-down stop simulation: when a candle's open is at or below the stop-loss price, the exit price is recorded as `open × 0.999` (not the stop-loss price). This is distinct from an intraday stop and is logged separately with exit reason `GAP_DOWN_STOP`.

40. Regime filter correctly disables agents: in `HIGH_VOLATILITY` regime, orders are created only for `agent_07_oversold`; any other agent that would have generated a signal on the same day produces no order and logs `[regime] agent skipped: HIGH_VOLATILITY`. In `BEAR_MARKET` regime, `agent_01_vcp` and `agent_02_breakout` produce no orders and log `[regime] agent skipped: BEAR_MARKET`.

41. Brokerage deduction: every round-trip trade deducts ₹40 (₹20 entry + ₹20 exit) from P&L before computing `pnlAbs`, `pnlPct`, and all downstream metrics. The deduction is stored as `brokeragePaid: 40` on the Order document.

42. Both fixed-capital and compounded equity curves are stored on the BacktestRun document (`equityCurve` and `compoundedEquityCurve`). Agent selection and learning threshold decisions use the fixed-capital metric (primary). The compounded curve is available for UI display in a future sprint.

---

## Technical Approach

### Files to create:
- `server/backtest/runner.ts` -- main backtest engine
- `server/backtest/regimeFilter.ts` -- sequential regime detection (VIX, SMA200, advance/decline)
- `server/backtest/signals/types.ts` -- Signal interface, shared types
- `server/backtest/signals/agent_01_vcp.ts` -- VCP signal detector
- `server/backtest/signals/agent_02_breakout.ts` -- breakout signal detector
- `server/backtest/signals/agent_06_cash.ts` -- cash sentinel (always null)
- `server/backtest/signals/agent_07_oversold.ts` -- oversold bounce signal detector
- `server/backtest/signals/agent_11_range.ts` -- range trader signal detector
- `server/backtest/signals/index.ts` -- registry mapping agentId to detector function
- `server/backtest/metrics.ts` -- metric computation (raw + adjusted + equity curve + compounded curve)
- `server/scripts/fetchCandles.ts` -- CLI candle fetcher
- `server/scripts/runBacktest.ts` -- CLI backtest runner
- `server/lib/survivorshipNote.ts` -- extracted from backtestRuns.ts route

### Files to modify:
- `server/routes/backtestRuns.ts` -- add POST /:runId/start endpoint; extract `generateSurvivorshipNote()` and `computeAdjustedMetrics()` to shared lib
- `server/lib/slippage.ts` -- add tier-aware slippage: accept a `tier: 'NIFTY50' | 'NIFTY100'` param; Nifty 50 = 0.03%, Nifty 51-100 = 0.075%
- `server/groww.ts` -- extend `NIFTY50_SYMBOLS` to `NIFTY100_SYMBOLS` (100 symbols)

### New dependencies:
- None. All functionality uses existing packages (mongoose, dayjs, dotenv).

### MongoDB schema changes:
- None. All schemas were created in the previous sprint (SPRINT-20260408-backtest-storage).
- Note: `brokeragePaid` field added to Order documents (not a schema change -- stored in existing flexible fields).

### New cron jobs:
- None. Backtest is triggered manually via CLI or API.

### New API routes:
- `POST /api/backtest-runs/:runId/start` -- trigger backtest runner for an existing RUNNING BacktestRun

---

### Signal Detector Algorithms (Pseudocode)

#### RSI Calculation (shared utility in `server/backtest/signals/types.ts`)

Wilder's SMMA implementation (canonical -- not simple EMA):

```
function computeRSI(closes: number[], period: number = 14): number | null
  // Enforce warm-up: need at least 2 × period candles
  if closes.length < period * 2: return null  // caller treats null as insufficient_data

  gains = [], losses = []
  for i = 1 to closes.length:
    diff = closes[i] - closes[i-1]
    if diff > 0: gains.push(diff), losses.push(0)
    else: gains.push(0), losses.push(abs(diff))

  // Seed with simple mean for first period
  avgGain = mean(gains.slice(0, period))
  avgLoss = mean(losses.slice(0, period))

  // Wilder's SMMA: α = 1/period
  for i = period to gains.length - 1:
    avgGain = (avgGain * (period - 1) + gains[i]) / period
    avgLoss = (avgLoss * (period - 1) + losses[i]) / period

  if avgLoss == 0: return 100
  rs = avgGain / avgLoss
  return 100 - (100 / (1 + rs))
```

If `computeRSI` returns `null`, the calling signal detector must return `null` immediately (do not proceed to other checks).

#### SMA Calculation (shared utility)

```
function computeSMA(values: number[], period: number): number
  if values.length < period: return NaN
  return mean(values.slice(-period))
```

#### ATR Calculation (shared utility -- for position sizing)

```
function computeATR(candles: IBacktestCandle[], period: number = 14): number
  if candles.length < period + 1: return NaN
  trueRanges = []
  for i = 1 to candles.length:
    tr = max(
      candles[i].high - candles[i].low,
      abs(candles[i].high - candles[i-1].close),
      abs(candles[i].low - candles[i-1].close)
    )
    trueRanges.push(tr)
  // Wilder's SMMA for ATR (same formula as RSI gains/losses)
  atr = mean(trueRanges.slice(0, period))
  for i = period to trueRanges.length - 1:
    atr = (atr * (period - 1) + trueRanges[i]) / period
  return atr
```

---

#### agent_01_vcp -- VCP Momentum Hunter

**Candle window needed:** 60 daily candles minimum (plus 28 candle RSI warm-up)

**Params used:** consolidationPct (0.07), volumeMultiplier (1.5), minContractions (2), rsiEntryMax (65), minRR (2.0)

**Algorithm:**

```
function detectSignal(candles, params):
  if candles.length < 60: return null

  today = candles[candles.length - 1]
  lookback = candles.slice(-60)

  // Step 1: Find the highest high in the lookback as the "left side" of the pattern
  overallHigh = max(lookback.map(c => c.high))
  overallHighIdx = index of first candle with high == overallHigh

  // Step 2: After the overall high, look for contracting price ranges
  // A "contraction" is a swing high-to-low range that is smaller than the previous one
  postHighCandles = lookback.slice(overallHighIdx + 1)
  if postHighCandles.length < 10: return null  // need enough data after the peak

  // Divide post-high candles into windows of ~10 days each
  windowSize = floor(postHighCandles.length / 3)  // at least 3 windows
  if windowSize < 3: return null

  contractions = []
  for i = 0 to 2:
    window = postHighCandles.slice(i * windowSize, (i + 1) * windowSize)
    range = (max(window highs) - min(window lows)) / max(window highs)
    avgVol = mean(window volumes)
    contractions.push({ range, avgVol })

  // Step 3: Verify contracting ranges
  validContractions = 0
  for i = 1 to contractions.length - 1:
    if contractions[i].range < contractions[i-1].range:
      validContractions++
    // Also check volume is drying up
    if contractions[i].avgVol < contractions[i-1].avgVol:
      validContractions++  // bonus for volume contraction

  if validContractions < params.minContractions: return null

  // Step 4: Check today's candle is a breakout
  // Pivot = highest high in the last contraction window
  lastWindow = postHighCandles.slice(-windowSize)
  pivot = max(lastWindow.map(c => c.high))

  // Breakout: today's close > pivot
  if today.close <= pivot: return null

  // Step 5: Volume confirmation -- today's volume >= volumeMultiplier * 20-day avg volume
  avgVol20 = mean(candles.slice(-20).map(c => c.volume))
  if today.volume < params.volumeMultiplier * avgVol20: return null

  // Step 6: RSI check -- must not be overbought (with warm-up enforcement)
  rsi = computeRSI(candles.map(c => c.close), 14)
  if rsi == null: return null  // insufficient warm-up data
  if rsi > params.rsiEntryMax: return null

  // Step 7: Check consolidation depth -- the total pullback from overallHigh should be within consolidationPct
  lowestInPattern = min(postHighCandles.map(c => c.low))
  pullbackPct = (overallHigh - lowestInPattern) / overallHigh
  if pullbackPct > params.consolidationPct * 3: return null  // too deep, not a VCP

  // Step 8: Compute entry, stop, targets
  entryPrice = today.close  // will use next-day open in runner
  stopLoss = min(lastWindow.map(c => c.low))  // below last contraction low
  risk = entryPrice - stopLoss
  if risk <= 0: return null

  target1 = entryPrice + risk * params.minRR
  target2 = entryPrice + risk * params.minRR * 1.5

  // Verify R:R meets minimum
  if (target1 - entryPrice) / risk < params.minRR: return null

  return {
    symbol: today.symbol,
    entryPrice,
    stopLoss,
    target1,
    target2,
    setup: 'VCP breakout with ' + validContractions + ' contractions, volume ' +
           (today.volume / avgVol20).toFixed(1) + 'x avg',
    confidence: 0.72,
  }
```

---

#### agent_02_breakout -- Breakout Chaser

**Candle window needed:** 30 daily candles minimum (plus 28 candle RSI warm-up)

**Params used:** consolidationDays (5), consolidationPct (0.07), breakoutVolumeMultiplier (2.0), maxEntryChase (0.01), minRR (1.8)

**Algorithm:**

```
function detectSignal(candles, params):
  if candles.length < 30: return null

  today = candles[candles.length - 1]

  // Step 1: Identify a tight consolidation base in recent candles
  // Look at the last consolidationDays candles (excluding today)
  basePeriod = candles.slice(-(params.consolidationDays + 1), -1)
  if basePeriod.length < params.consolidationDays: return null

  baseHigh = max(basePeriod.map(c => c.high))
  baseLow = min(basePeriod.map(c => c.low))
  baseRange = (baseHigh - baseLow) / baseHigh

  // Step 2: Base must be tight (range < consolidationPct)
  if baseRange > params.consolidationPct: return null

  // Step 3: Today must break above the base high
  pivot = baseHigh
  if today.close <= pivot: return null

  // Step 4: Entry must be within maxEntryChase of pivot (not too extended)
  chaseDistance = (today.close - pivot) / pivot
  if chaseDistance > params.maxEntryChase: return null

  // Step 5: Volume confirmation -- today's volume >= breakoutVolumeMultiplier * 20-day avg
  avgVol20 = mean(candles.slice(-21, -1).map(c => c.volume))
  if today.volume < params.breakoutVolumeMultiplier * avgVol20: return null

  // Step 6: RSI warm-up check
  rsi = computeRSI(candles.map(c => c.close), 14)
  if rsi == null: return null  // insufficient warm-up data

  // Step 7: Compute entry, stop, targets
  entryPrice = today.close  // runner uses next-day open
  stopLoss = baseLow  // below the consolidation base
  risk = entryPrice - stopLoss
  if risk <= 0: return null

  target1 = entryPrice + risk * params.minRR
  target2 = entryPrice + risk * params.minRR * 1.5

  if (target1 - entryPrice) / risk < params.minRR: return null

  return {
    symbol: today.symbol,
    entryPrice,
    stopLoss,
    target1,
    target2,
    setup: 'Breakout from ' + params.consolidationDays + '-day base (' +
           (baseRange * 100).toFixed(1) + '% range), volume ' +
           (today.volume / avgVol20).toFixed(1) + 'x avg',
    confidence: 0.68,
  }
```

---

#### agent_06_cash -- Cash Sentinel

**Candle window needed:** 0 (never scans)

```
function detectSignal(candles, params):
  return null  // Cash Sentinel never trades
```

---

#### agent_07_oversold -- Oversold Bouncer

**Candle window needed:** 30 daily candles minimum (plus 28 candle RSI warm-up)

**Params used:** maxRSI (30 for Nifty 50 stocks / 25 for Nifty 51-100 stocks), minVolumeMultiplier (2.0), maxSupportDistance (0.01), minRR (1.5)

**Algorithm:**

```
function detectSignal(candles, params, symbolTier: 'NIFTY50' | 'NIFTY100'):
  if candles.length < 30: return null

  today = candles[candles.length - 1]

  // Step 1: RSI(14) must be below maxRSI -- threshold varies by tier
  closes = candles.map(c => c.close)
  rsi = computeRSI(closes, 14)
  if rsi == null: return null  // insufficient warm-up data

  oversoldThreshold = symbolTier == 'NIFTY50' ? params.maxRSI : 25
  if rsi >= oversoldThreshold: return null

  // Step 2: Volume spike -- today's volume >= minVolumeMultiplier * 20-day avg volume
  recentCandles = candles.slice(-21, -1)  // 20 days excluding today
  avgVol20 = mean(recentCandles.map(c => c.volume))
  if today.volume < params.minVolumeMultiplier * avgVol20: return null

  // Step 3: Price near major support
  // Support = lowest close in the prior 20 candles (excluding today)
  support = min(recentCandles.map(c => c.close))

  // Today's close must be within maxSupportDistance of that support level
  distanceFromSupport = abs(today.close - support) / support
  if distanceFromSupport > params.maxSupportDistance: return null

  // Step 4: Compute entry, stop, targets
  entryPrice = today.close  // runner uses next-day open
  stopLoss = support * (1 - 0.005)  // 0.5% below support
  risk = entryPrice - stopLoss
  if risk <= 0: return null

  target1 = entryPrice + risk * params.minRR
  target2 = entryPrice + risk * params.minRR * 2.0  // mean-reversion trades can go further

  if (target1 - entryPrice) / risk < params.minRR: return null

  return {
    symbol: today.symbol,
    entryPrice,
    stopLoss,
    target1,
    target2,
    setup: 'Oversold bounce: RSI=' + rsi.toFixed(1) + ', volume ' +
           (today.volume / avgVol20).toFixed(1) + 'x avg, near support ' +
           support.toFixed(2),
    confidence: 0.65,
  }
```

---

#### agent_11_range -- Range Trader

**Candle window needed:** 60 daily candles minimum

**Params used:** minZoneTouches (3), maxStopDistance (0.005), targetProfitPct (0.03), minRR (1.5)

**Algorithm:**

```
function detectSignal(candles, params):
  if candles.length < 60: return null

  today = candles[candles.length - 1]
  lookback = candles.slice(-60)

  // Step 1: Find support and resistance zones
  // Cluster algorithm: group all closes into zones with 1% tolerance
  closes = lookback.map(c => c.close)
  closes.sort((a, b) => a - b)

  // Build zones by clustering
  zones = []
  zoneTolerance = 0.01  // 1%
  currentZone = { level: closes[0], touches: 1, prices: [closes[0]] }

  for i = 1 to closes.length - 1:
    if abs(closes[i] - currentZone.level) / currentZone.level <= zoneTolerance:
      currentZone.touches++
      currentZone.prices.push(closes[i])
      currentZone.level = mean(currentZone.prices)  // refine the zone center
    else:
      if currentZone.touches >= params.minZoneTouches:
        zones.push(currentZone)
      currentZone = { level: closes[i], touches: 1, prices: [closes[i]] }

  // Don't forget the last zone
  if currentZone.touches >= params.minZoneTouches:
    zones.push(currentZone)

  if zones.length < 2: return null  // need at least support + resistance

  // Step 2: Find nearest support (zone below today's close) and nearest resistance (zone above)
  supportZones = zones.filter(z => z.level < today.close)
  resistanceZones = zones.filter(z => z.level > today.close)

  if supportZones.length == 0 or resistanceZones.length == 0: return null

  support = supportZones[supportZones.length - 1].level  // highest support below price
  resistance = resistanceZones[0].level  // lowest resistance above price

  // Step 3: Today's close must be near support (within 1% of support zone)
  distanceFromSupport = (today.close - support) / support
  if distanceFromSupport > 0.01 or distanceFromSupport < -0.005: return null
  // Price should be at or slightly above support, not far below it

  // Step 4: Range must be wide enough for targetProfitPct
  rangeSize = (resistance - support) / support
  if rangeSize < params.targetProfitPct: return null

  // Step 5: Compute entry, stop, targets
  entryPrice = today.close  // runner uses next-day open
  stopLoss = support * (1 - params.maxStopDistance)  // 0.5% below support
  risk = entryPrice - stopLoss
  if risk <= 0: return null

  target1 = entryPrice * (1 + params.targetProfitPct)  // 3% above entry
  target2 = resistance  // full range target

  actualRR = (target1 - entryPrice) / risk
  if actualRR < params.minRR: return null

  return {
    symbol: today.symbol,
    entryPrice,
    stopLoss,
    target1,
    target2,
    setup: 'Range trade: support=' + support.toFixed(2) + ' (' +
           supportZones[supportZones.length - 1].touches + ' touches), resistance=' +
           resistance.toFixed(2) + ', range=' + (rangeSize * 100).toFixed(1) + '%',
    confidence: 0.65,
  }
```

---

### Runner Day-by-Day Loop (Pseudocode)

```
async function runBacktest(agentId, dateRange, options):
  // 1. Load the BacktestRun doc (or create one if called from CLI)
  backtestRun = await BacktestRun.findOne({ agentId, status: 'RUNNING' })
  agent = await Agent.findOne({ agentId })
  params = backtestRun.agentParamsSnapshot  // frozen snapshot

  // 2. Load all candles for all NIFTY100 symbols in date range
  //    Pre-load into a Map<symbol, candle[]> for fast lookup
  //    Respect semaphore: max 10 concurrent Groww API requests during fetch
  allCandles = Map<string, IBacktestCandle[]>
  for each symbol in NIFTY100_SYMBOLS (batched, semaphore of 10):
    candles = await BacktestCandle.find({
      symbol, exchange: 'NSE', interval: 'DAILY',
      date: { $gte: dateRange.start, $lte: dateRange.end }
    }).sort({ date: 1 })
    allCandles.set(symbol, candles)

  // Also load NIFTY index candles for regime filter
  niftyCandles = await BacktestCandle.find({ symbol: 'NIFTY', interval: 'DAILY', ... }).sort({ date: 1 })

  // 3. Build a sorted list of all unique trading dates
  tradingDates = sorted unique set of all candle dates across all symbols

  // 4. Get the signal detector for this agent
  detector = signalRegistry[agentId]  // from signals/index.ts

  // 5. Day-by-day loop
  openPositions = []  // in-memory tracking
  closedOrders = []
  equityCurve = []
  compoundedEquityCurve = []
  cumulativePnl = 0
  portfolioValue = 10_00_000  // starts at fixed capital base

  for each date in tradingDates:
    // 5a. Run regime filter FIRST (sequential)
    regime = detectRegime(niftyCandles, date)
    agentActive = isAgentActiveUnderRegime(agentId, regime)
    positionSizeMultiplier = regime == 'WEAK_BREADTH' ? 0.5 : 1.0

    if not agentActive:
      log('[regime] agent skipped: ' + regime)
      // still record equity curve point
      equityCurve.push({ date, cumulativePnlPct: cumulativePnl })
      compoundedEquityCurve.push({ date, portfolioValue })
      continue

    // 5b. Check exits on open positions FIRST (before new signals)
    for each position in openPositions:
      todayCandle = findCandle(allCandles, position.symbol, date)
      if not todayCandle: continue

      holdingDays = businessDaysBetween(position.entryDate, date)

      // Check gap-down stop (highest priority)
      if todayCandle.open <= position.stopLoss:
        exitPrice = todayCandle.open * 0.999
        closePosition(position, exitPrice, date, 'GAP_DOWN_STOP')
        continue

      // Check intraday stop
      if todayCandle.low <= position.stopLoss:
        exitPrice = position.stopLoss * 0.999
        closePosition(position, exitPrice, date, 'STOPPED_OUT')
        continue

      // Check trailing stop (close < EMA20 → exit next open)
      ema20 = computeEMA(getCandlesUpTo(allCandles, position.symbol, date).map(c => c.close), 20)
      if todayCandle.close < ema20:
        position.trailingStopTriggered = true  // will exit at next day open

      if position.trailingStopTriggered and position != justOpenedToday:
        closePosition(position, todayCandle.open, date, 'TRAILING_STOP')
        continue

      // Check target1 (if not already hit)
      if position.status == 'OPEN' and todayCandle.high >= position.target1:
        // Book 50% at target1, trail stop to entry
        position.status = 'TARGET1_HIT'
        record partial exit (50%, target1, date)
        position.stopLoss = position.effectiveEntryPrice  // trail to breakeven

      // Check target2
      if position.status == 'TARGET1_HIT' and todayCandle.high >= position.target2:
        closePosition(position, position.target2, date, 'TARGET2_HIT')
        continue

      // Check expiry (max holding days from agent.holdingDays.max)
      if holdingDays >= agent.holdingDays.max:
        closePosition(position, todayCandle.close, date, 'EXPIRED')
        continue

    // 5c. Scan for new signals (only if < 5 open positions and agent active)
    if openPositions.length < 5:
      for each symbol in NIFTY100_SYMBOLS:
        if openPositions.length >= 5: break
        if openPositions.any(p => p.symbol == symbol): continue  // skip if already holding

        history = getCandlesUpTo(allCandles, symbol, date)
        signal = detector(history, params)

        if signal != null:
          // Execute at NEXT day's open
          nextDayCandle = getNextCandle(allCandles, symbol, date)
          if not nextDayCandle: continue  // no data for next day

          actualEntry = nextDayCandle.open
          tier = isNifty50Symbol(symbol) ? 'NIFTY50' : 'NIFTY100'
          { effectiveEntryPrice, slippageApplied } = applySlippage(actualEntry, 'BUY', tier)

          // Compute position size using volatility scalar
          atr = computeATR(history)
          atrPct = atr / effectiveEntryPrice
          volatilityScalar = min((0.005 / atrPct) * positionSizeMultiplier, 1.5)
          basePct = agent.strategy.params.get('positionSizePct') || 0.1
          finalPct = basePct * volatilityScalar
          allocationAmount = clamp(10_00_000 * finalPct, 50_000, 2_00_000)

          // Recalculate stop/targets relative to actual entry
          risk = effectiveEntryPrice - signal.stopLoss
          if risk <= 0: continue

          order = createOrderDocument({ brokeragePaid: 40, ... })
          openPositions.push(order)

    // 5d. Record equity curve points
    dayPnl = sum of closed PnL today + unrealised PnL change of open positions
    cumulativePnl += dayPnl
    portfolioValue += portfolioValue * (dayPnl / 100)  // compounded
    equityCurve.push({ date, cumulativePnlPct: cumulativePnl })
    compoundedEquityCurve.push({ date, portfolioValue })

  // 6. Force-close any remaining open positions at last day's close
  for each position in openPositions:
    lastCandle = last candle for position.symbol
    closePosition(position, lastCandle.close, dateRange.end, 'EXPIRED')

  // 7. Bulk-insert all Order documents
  await Order.insertMany(allOrders)

  // 8. Compute metrics
  rawMetrics = computeRawMetrics(closedOrders)
  adjustedMetrics = computeAdjustedMetrics(rawMetrics, 40)

  // 9. Update BacktestRun
  backtestRun.metrics = { raw: rawMetrics, adjusted: adjustedMetrics, haircutPct: 40 }
  backtestRun.equityCurve = equityCurve
  backtestRun.compoundedEquityCurve = compoundedEquityCurve
  backtestRun.totalOrdersCreated = allOrders.length
  backtestRun.status = 'COMPLETED'
  backtestRun.completedAt = new Date()
  backtestRun.durationMs = now - backtestRun.startedAt
  await backtestRun.save()

  // 10. Update agent's latestBacktestRunId
  await Agent.updateOne({ agentId }, { $set: { latestBacktestRunId: backtestRun.runId } })

  return backtestRun
```

---

### Metric Computation Details (in `server/backtest/metrics.ts`)

```
function computeRawMetrics(orders: IOrder[]):
  totalTrades = orders.length
  wins = orders.filter(o => o.pnlPct > 0).length
  losses = totalTrades - wins
  winRate = totalTrades > 0 ? (wins / totalTrades) * 100 : 0

  grossWins = sum(orders.filter(o => o.pnlPct > 0).map(o => o.pnlPct))
  grossLosses = abs(sum(orders.filter(o => o.pnlPct <= 0).map(o => o.pnlPct)))
  profitFactor = grossLosses > 0 ? grossWins / grossLosses : grossWins > 0 ? Infinity : 0

  avgHoldDays = mean(orders.map(o => o.holdingDays))
  avgWinPct = mean(orders.filter(o => o.pnlPct > 0).map(o => o.pnlPct)) or 0
  avgLossPct = mean(orders.filter(o => o.pnlPct <= 0).map(o => abs(o.pnlPct))) or 0
  avgRR = mean(orders.map(o => abs(o.pnlPct) / ((o.effectiveEntryPrice - o.stopLoss) / o.effectiveEntryPrice * 100)))

  // Max consecutive losses
  maxConsecutiveLosses = 0, currentStreak = 0
  for each order sorted by exitDate:
    if order.pnlPct <= 0: currentStreak++; maxConsecutiveLosses = max(maxConsecutiveLosses, currentStreak)
    else: currentStreak = 0

  return { totalTrades, wins, losses, winRate, profitFactor, maxDrawdown, sharpeRatio, avgHoldDays, avgRR, avgWinPct, avgLossPct, maxConsecutiveLosses }


function computeMaxDrawdown(equityCurve: { date, cumulativePnlPct }[]):
  peak = 0
  maxDD = 0
  for each point in equityCurve:
    if point.cumulativePnlPct > peak: peak = point.cumulativePnlPct
    drawdown = peak - point.cumulativePnlPct
    if drawdown > maxDD: maxDD = drawdown
  return maxDD


function computeSharpeRatio(equityCurve: { date, cumulativePnlPct }[]):
  if equityCurve.length < 2: return 0

  dailyReturns = []
  for i = 1 to equityCurve.length - 1:
    dailyReturns.push(equityCurve[i].cumulativePnlPct - equityCurve[i-1].cumulativePnlPct)

  riskFreeDaily = 0.065 / 252
  meanReturn = mean(dailyReturns)
  stdDev = standardDeviation(dailyReturns)

  if stdDev == 0: return 0
  return ((meanReturn - riskFreeDaily) / stdDev) * sqrt(252)
```

---

## Approval Criteria for QA Gate

- Minimum: all 42 acceptance criteria pass.
- Test scenarios QA must run:

### Candle Fetcher

```bash
# 1. Fetch candles for 2 symbols only (fast test)
npx tsx server/scripts/fetchCandles.ts --symbols RELIANCE,TCS --days 30
# Expect: logs showing fetch + upsert for both symbols, no errors

# 2. Re-run the same command (idempotency)
npx tsx server/scripts/fetchCandles.ts --symbols RELIANCE,TCS --days 30
# Expect: same candle count, no duplicate key errors, upsert overwrites cleanly

# 3. Verify midnight UTC normalisation
# In mongo shell:
db.backtest_candles.findOne({ symbol: 'RELIANCE' })
# Expect: date field ends in T00:00:00.000Z

# 4. Full NIFTY 100 fetch (long-running, ~100 minutes for 1080 days)
npx tsx server/scripts/fetchCandles.ts
# Expect: 100 symbols processed (minus any filtered by liquidity), summary line at end
```

### Backtest Runner via CLI

```bash
# 5. Run backtest for agent_01_vcp
npx tsx server/scripts/runBacktest.ts --agent agent_01_vcp --start 2024-01-01 --end 2025-12-31
# Expect: BacktestRun created, orders generated, metrics printed, status COMPLETED

# 6. Run backtest for agent_06_cash
npx tsx server/scripts/runBacktest.ts --agent agent_06_cash --start 2024-01-01 --end 2025-12-31
# Expect: 0 trades, flat equity curve, profitFactor = 0, winRate = 0, status COMPLETED

# 7. Verify orders have correct flags
# In mongo shell:
db.orders.find({ backtestRunId: /^bt_agent_01/ }).limit(1)
# Expect: isHistorical: true, dataSource: 'BACKTEST', backtestRunId present, brokeragePaid: 40

# 8. Verify no order mixing
db.orders.find({ isHistorical: false, backtestRunId: { $exists: true } }).count()
# Expect: 0

# 9. Run for a date range with no candle data
npx tsx server/scripts/runBacktest.ts --agent agent_01_vcp --start 2010-01-01 --end 2010-12-31
# Expect: status FAILED with message about insufficient candle data
```

### Backtest Runner via API

```bash
# 10. Create a BacktestRun, then start it
curl -X POST http://localhost:3001/api/backtest-runs \
  -H 'Content-Type: application/json' \
  -d '{"agentId":"agent_07_oversold","dateRange":{"start":"2024-06-01","end":"2025-06-01"}}'
# Note the runId from response

# 11. Start the backtest
curl -X POST http://localhost:3001/api/backtest-runs/<runId>/start
# Expect: { "status": "started", "runId": "..." }

# 12. Poll until completed (wait 30s-2m depending on data)
curl http://localhost:3001/api/backtest-runs/<runId>
# Expect: status COMPLETED, metrics.raw and metrics.adjusted populated, equityCurve non-empty,
#         compoundedEquityCurve non-empty, survivorshipNote present

# 13. Fetch orders for the run
curl http://localhost:3001/api/backtest-runs/<runId>/orders
# Expect: orders array, each with isHistorical:true, survivorshipNote in response
```

### Signal Logic Spot Checks

```bash
# 14. Run all 4 trading agents on same date range; verify each produces >0 trades over 2 years of data
# agent_01_vcp, agent_02_breakout, agent_07_oversold, agent_11_range
# Expect: totalTrades > 0 for each (if data exists for the period)

# 15. Verify slippage is applied (tier-aware)
# Check a RELIANCE order (Nifty 50): effectiveEntryPrice should be ~0.03% above entryPrice
# Check a Nifty 100 non-Nifty-50 stock: effectiveEntryPrice should be ~0.075% above entryPrice

# 16. Verify max 5 concurrent positions
# Check that no single day has >5 OPEN orders for the same agent+backtestRunId

# 17. Verify gap-down stop simulation
# Find any order with exitReason: 'GAP_DOWN_STOP' and verify exitPrice == open * 0.999

# 18. Verify regime filter skipping
# Find a HIGH_VOLATILITY day in the backtest period; confirm agent_01_vcp has no orders on that day
# Log line should read: '[regime] agent skipped: HIGH_VOLATILITY'

# 19. Verify brokerage deduction
# Any order: pnlAbs should account for ₹40 round-trip brokerage
# Order document should have brokeragePaid: 40

# 20. Verify RSI warm-up enforcement
# First 28 candles of any symbol should produce no signals (return null)
# Check backtest output: no orders within the first 28 trading days of the candle history
```

### Metric Validation

```bash
# 21. Verify equity curve
curl http://localhost:3001/api/backtest-runs/<runId>
# Expect: equityCurve array starts at cumulativePnlPct: 0, has one entry per trading day

# 22. Verify compounded equity curve
# Expect: compoundedEquityCurve starts near 10_00_000, varies from there

# 23. Verify adjusted metrics
# adjusted.winRate should be raw.winRate * 0.6
# adjusted.profitFactor should be less than raw.profitFactor

# 24. Verify survivorshipNote is present and >= 10 chars on every BacktestRun
db.backtest_runs.find({ survivorshipNote: { $exists: false } }).count()
# Expect: 0
```

---

## Resolved Configuration

All open questions from the original DRAFT have been resolved. Decisions are canonical -- do not revisit without a new sprint contract.

### 1. Execution price: next-day open (confirmed)
Signal generated on Day T close. Entry executed at Day T+1 open. This is the only realistic model -- you cannot trade on a signal you just generated. NSE overnight gaps (0.3-1.2%) are kept in the backtest as they are real friction.

Slippage is tier-aware: Nifty 50 stocks = 0.03% (mid of 0.02-0.05% range), Nifty 51-100 stocks = 0.075% (mid of 0.05-0.10% range). Brokerage is ₹20/leg (Zerodha flat model), deducted at both entry and exit (₹40 round-trip), stored as `brokeragePaid` on the Order document.

### 2. Capital base: ₹10,00,000 per agent, fixed (not depleted)
Each agent has an isolated fixed capital base of ₹10L for clean strategy comparison. The capital does not deplete between trades -- all positions are sized against the original ₹10L. This is the primary metric for agent selection.

A secondary compounded equity curve (`compoundedEquityCurve`) is also tracked, starting at ₹10L and reinvesting all P&L. This is stored for real-world projection display but is not used for agent selection or learning threshold decisions.

### 3. Position sizing: volatility scalar formula (not flat 10%)
```
atrPct = ATR(14) / currentPrice
volatilityScalar = 0.5% / atrPct
finalPositionPct = agent.positionSizePct × min(volatilityScalar, 1.5)
```
Hard caps enforced after the formula: max 20% of capital (₹2L), min 5% of capital (₹50k). Max 5 simultaneous open positions per agent. Entry split: 60% at breakout candle, 40% on first pullback confirmation (optional pyramid leg).

### 4. Stop loss: gap-down aware (two separate mechanisms)
```
if open <= stopLoss:
    exitPrice = open × 0.999       # gap-down: exit at open with 0.1% slippage
elif low <= stopLoss:
    exitPrice = stopLoss × 0.999   # intraday stop hit
else:
    None                           # stop not hit
```
Additionally, a trailing stop triggers when `close < EMA(20)`: exit at next open. Exit reason codes: `GAP_DOWN_STOP`, `STOPPED_OUT`, `TRAILING_STOP`, `TARGET1_HIT`, `TARGET2_HIT`, `EXPIRED`.

### 5. Universe: NIFTY 100 (not NIFTY 50)
Nifty 100 provides more signal opportunities without moving into illiquid territory. The script uses `NIFTY100_SYMBOLS` from `server/groww.ts`. A liquidity filter is applied on top: 20-day avg daily turnover > ₹100Cr AND 20-day avg delivery % > 35%. Nifty 500 was considered and rejected due to data gaps and market impact at ₹10L position size.

### 6. RSI: Wilder's SMMA (confirmed) with 28-candle warm-up
The existing pseudocode already used Wilder's SMMA. Confirmed canonical. Formula: `smoothed_avg = (prev_avg × (period - 1) + current_value) / period`. Warm-up: skip first 28 candles (2 × RSI period). Signal detectors that call `computeRSI` and receive `null` must return `null` immediately -- do not proceed. Mid-cap (Nifty 51-100) RSI thresholds: oversold = 25, overbought = 75 (tighter than Nifty 50's 30/70).

### 7. Execution model: regime filter sequential, then agents concurrent
```
[Regime Filter -- sequential] → [All active agents -- Promise.all()] → [Synthesis -- sequential]
```
Regime filter runs against NIFTY index candles every day before any agent signal detection. Rules: `vix > 22` → `HIGH_VOLATILITY`; `close < sma200` → `BEAR_MARKET`; `advDecline < 0.4` → `WEAK_BREADTH`; else → `BULL_MARKET`. Concurrency cap: max 10 simultaneous Groww API calls via semaphore during the candle load phase.

### 8. Candle fetcher: CLI-only (confirmed)
Manual CLI script for now. A future sprint can add a weekly cron to refresh candles. Backtest fetcher is `server/scripts/fetchCandles.ts` only -- no scheduled job in this sprint.

### 9. Stop-loss intraday precision: pessimistic assumption (confirmed)
With daily candles, we cannot know the intraday sequence of events. The gap-down check runs first (pessimistic and correct: if open is below stop, you take that loss). The intraday stop (`low <= stopLoss`) is the next fallback. This is a known limitation documented in `survivorshipNote`.

### 10. Equity curve: percent of fixed capital base (confirmed)
`cumulativePnlPct` is the cumulative percentage return on the fixed ₹10L capital base. It is NOT a sum of individual trade PnL percentages. Each closed trade's P&L (in rupees, after brokerage) is divided by ₹10L to get its contribution to `cumulativePnlPct`.

---

## Known Risks From LEARNINGS.md

1. **[2026-04-04] Compound unique index with Date field does not enforce calendar-day uniqueness** -- BacktestCandle uses a Date in its unique compound index. The candle fetcher MUST normalise all dates to `new Date(dateString + 'T00:00:00Z')` before insert. Failure to do so will allow near-duplicate candles that differ only by milliseconds. This applies directly to Part A (fetchCandles.ts).

2. **[2026-04-04] Mongoose 8 pre-save hook -- next() is not callable** -- Any new models or pre-save hooks added in this sprint must not declare a `next` parameter. Applies to any schema middleware in new files.

3. **[2026-04-04] In-memory sequential counters reset on server restart** -- The runner creates Order documents with `orderId`. The `orderId` generator in `server/lib/orderId.ts` uses an in-memory counter. For bulk backtest order creation, use a different scheme: `bt_{backtestRunId}_{seq}` where seq is a simple loop counter within the single run (safe because a single run is a single process execution, no restart risk). Alternatively, seed the in-memory counter from DB max before starting the batch.

4. **[2026-04-05] NSE website API requires session cookie** -- Not directly applicable (we use Groww API, not NSE), but the candle fetcher must handle Groww session token expiry (already handled by `growwFetch` with auto-retry). Flag: if Groww returns 429 rate limit, the fetcher must back off, not retry immediately.

5. **[2026-04-05] Exporting a function-local constant causes TS2451** -- When extracting `generateSurvivorshipNote()` and `computeAdjustedMetrics()` from `backtestRuns.ts` to a shared lib, remove the original declarations from the route file. Do not leave both copies.

---

## Out of Scope

- **Live trading integration** -- This is pure historical replay. No real-time Groww API calls during the backtest loop (candles are pre-fetched).
- **Claude LLM calls during backtest** -- Signal detection is deterministic code. No Opus/Sonnet calls. Zero API cost for running backtests.
- **Dashboard UI for backtest results** -- No React components. That is Phase 5.
- **Agents 03-05, 08-10, 12-20** -- Only the 5 seeded agents are implemented. Additional agents will get signal detectors in future sprints.
- **Weekly candle backtesting** -- Only DAILY interval is supported in this sprint.
- **BacktestCandle data from sources other than Groww** -- No Yahoo Finance, no NSE direct.
- **Kelly criterion or dynamic sizing beyond ATR scalar** -- The volatility scalar formula is the ceiling of complexity for this sprint.
- **Advance/decline data source** -- The `WEAK_BREADTH` regime check requires advance/decline ratio. If this data is not available from Groww, the check is skipped and `WEAK_BREADTH` is never triggered. Document this limitation in `survivorshipNote`.
- **Intraday backtesting** -- Daily candles only. No intraday stop-loss precision beyond the gap-down/intraday heuristics defined in AC 18.

---
