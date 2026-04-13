# Live Trading Readiness -- NSE Swing Trading System

**Date:** 2026-04-12
**Capital base:** Rs 10,00,000
**Broker:** Groww / Zerodha (manual execution)
**Execution model:** Signal generation + position management. Human places all orders.

---

## Section 1: System Readiness Checklist

### BLOCKING -- Cannot go live without these

| # | Item | What needs to be done | How to verify |
|---|------|-----------------------|---------------|
| 1 | **dailyRunner agent dispatch** | The `src/cron/dailyRunner.ts` is a stub. It checks the circuit breaker but then prints "agent dispatch not yet implemented" and returns. The full agent dispatch loop (regime detection, agent activation, signal collection, order creation) must be built. | Run `npx tsx src/cron/dailyRunner.ts` on a market day. It should produce DailyRunState with `signalsCollected` > 0 and `ordersCreated` populated. Currently it logs the stub message. |
| 2 | **EOD checker for live orders** | `src/cron/eodChecker.ts` must evaluate stops, targets, and trailing stops on live (non-backtest) positions using real EOD prices from Groww. Verify it queries with `isHistorical: false`. | Create a test order with `isHistorical: false`, run eodChecker after market close. Confirm it updates the order status correctly. |
| 3 | **Live OHLCV data pipeline** | The backtest runner reads from `backtest_candles`. Live mode needs a daily candle fetch for all NIFTY100 + MIDCAP150 symbols from Groww, stored in `candle_cache` or a live-candles collection. Signal detectors need today's candle to generate signals. | Run the candle fetch script. Query `candle_cache` for today's date -- all universe symbols should have a record. |
| 4 | **Groww API subscription active** | Rs 499+taxes/month. Rate limits: 10 req/s, 300 req/min, 5000 req/day. | Hit `GET /v1/live-data/quote?trading_symbol=RELIANCE&exchange=NSE` from the server. Should return JSON, not 401/403. |
| 5 | **MongoDB in production mode** | MongoDB must be running with auth enabled, not the local dev instance. Data loss on a dev restart would destroy position tracking state. | Confirm `MONGODB_URI` points to a persistent instance (Atlas free tier or a self-hosted replica set). Run `db.stats()` to verify. |
| 6 | **Order notification system** | When the system generates a buy/sell signal, the trader must be notified immediately. Without this, signals expire (breakout entries are only valid within 0.8% of pivot). | Generate a test signal. Confirm notification arrives on the trader's phone within 5 minutes. Telegram bot, email, or push notification -- any channel is fine, but it must exist. |
| 7 | **Pre-market gap check in cron** | `server/scripts/checkPreMarketGap.ts` exists and works, but it must be wired into a real cron schedule (09:10 IST). Currently it is a manual script. | Check crontab or pm2/systemd config. Confirm it runs at 09:10 on weekdays and writes `marketCircuitBreaker` to DailyRunState. |
| 8 | **Market holiday calendar** | The system must skip execution on NSE holidays. Running on a holiday wastes API quota and produces stale data. | Maintain a JSON file or DB collection of NSE holidays for the current year. dailyRunner checks it before proceeding. |
| 9 | **Position tracker for manual execution** | The system generates signals, but the trader places orders manually. There must be a way to record the actual fill price (which may differ from the signal price). This feeds back into P&L tracking. | API route `POST /api/orders/:orderId/fill` or equivalent that accepts `actualEntryPrice`, `actualQuantity`, and updates the order record. |

### NON-BLOCKING -- Nice to have before go-live

| # | Item | What needs to be done | How to verify |
|---|------|-----------------------|---------------|
| 10 | Post-mortem generation on live trades | `src/cron/postMortem.ts` runs after market close on closed positions. Uses Opus. | After a live trade closes, check that a `postMortem` field is populated on the order document. |
| 11 | Weekly review cron wired | `src/cron/weeklyReview.ts` runs Friday 17:30. | Check cron config and verify `synthesis_reviews` collection gets a weekly entry. |
| 12 | Dashboard accessible from phone | The React dashboard at `localhost:3001` needs to be accessible remotely (ngrok, Tailscale, or deploy to a VPS). | Open the dashboard URL from a mobile device on a different network. |
| 13 | Excel trade report for live trades | The backtest Excel export exists. A similar export filtering `isHistorical: false` is needed for tax/record keeping. | Run the export. Confirm it only contains live trades. |

---

## Section 2: Data Infrastructure

### Daily Data Feeds

| Time (IST) | Feed | Source | What it provides | Failure impact |
|-------------|------|--------|------------------|----------------|
| 06:00 | Market context | NSE (via nseClient.ts) + Groww | Nifty 50 level, VIX proxy, FII/DII flows | Regime detection degrades. Fallback: use previous day's context. Do not skip the day -- run agents with stale context and flag it. |
| 09:10 | Pre-market gap check | Groww live quote for NIFTY 50 / NIFTYBEES | Gap vs previous close. Circuit breaker if < -1.5%. | If both NIFTY 50 and NIFTYBEES quotes fail, the script exits without setting the circuit breaker (documented in checkPreMarketGap.ts). Agents proceed normally. Acceptable -- false negative is better than halting on an API blip. |
| 09:15-09:30 | Universe candle refresh | Groww historical candle API | Today's opening data for NIFTY100 + MIDCAP150 (~250 symbols) | Without today's candle, signal detectors cannot run. This is a hard dependency. Retry 3 times with 30-second backoff. If all fail, skip the day and log. |
| 15:30-16:00 | EOD candle refresh | Groww historical candle API | Final OHLCV for the day | Required for stop/target evaluation. eodChecker cannot run without this. |

### Groww API Budget

- Daily quota: 5000 requests
- Morning universe fetch (250 symbols x 1 req each): 250 requests
- EOD universe fetch: 250 requests
- Pre-market check: 1-2 requests
- Live quotes during the day (for monitoring): ~50 requests
- **Total estimated daily: ~550 requests** (11% of quota)
- Headroom is large. No daily quota risk under normal operations.

### Cron Job Schedule (IST, Monday-Friday only)

```
09:10  checkPreMarketGap.ts    -- circuit breaker check
09:30  dailyRunner.ts          -- regime detection + signal generation
16:15  eodChecker.ts           -- stop/target evaluation
17:00  postMortem.ts           -- Opus analysis of closed trades
17:30  weeklyReview.ts         -- Friday only, agent ranking
```

All jobs use `withLock()` to prevent overlapping runs. All jobs are idempotent -- safe to re-run on the same day.

### Market Holidays

- Maintain `/data/nse-holidays-2026.json` with dates in `YYYY-MM-DD` format.
- Source: NSE circular published in December each year. Download from nseindia.com.
- The dailyRunner must check this calendar before executing. If today is a holiday, log and exit.
- Saturday and Sunday: cron should not be scheduled, but add a day-of-week guard as defense.

### Data Feed Failure Protocol

1. **Single feed failure (e.g., market context):** Log a warning, proceed with stale data. Flag the day in DailyRunState as `dataQuality: 'DEGRADED'`.
2. **Candle fetch failure (universe refresh):** Retry 3 times. If all fail, skip signal generation for the day. Do NOT generate signals on stale candles -- a breakout signal from yesterday's data is meaningless.
3. **Groww API down entirely:** Skip the day. No signals, no EOD check. Resume next day.
4. **MongoDB connection failure:** All crons fail. This is catastrophic for position tracking. Set up MongoDB Atlas monitoring alerts on connection failures.

---

## Section 3: Capital and Risk Limits

### Starting Capital

**Recommended: Rs 10,00,000** (matches backtest capital base exactly).

Do not start with less. The position sizing math (1% risk per trade, 6% portfolio heat cap) is calibrated to Rs 10L. At Rs 5L, the minimum trade amount of Rs 50,000 consumes 10% of capital per position, which breaks the diversification assumptions.

### Per-Trade Risk Limits (from runner.ts)

| Parameter | Value | Source |
|-----------|-------|--------|
| Max risk per trade | 1% of capital = Rs 10,000 | `MAX_RISK_PER_TRADE = 0.01` |
| Max portfolio heat | 6% of capital = Rs 60,000 at risk simultaneously | `MAX_PORTFOLIO_HEAT = 0.06` |
| Max concurrent positions | 5 | `openPositions.length >= 5` check |
| Position size floor | Rs 50,000 per trade | `Math.max(CAPITAL_BASE * finalPct, 50_000)` |
| Position size cap | Rs 2,00,000 per trade | `Math.min(..., 200_000)` |
| Max sector positions | 2 concurrent in same sector | `MAX_SECTOR_POSITIONS = 2` |
| Gap-risk sector haircut | 0.5x position size | Applied to PVTBANK, PSUBANK, NBFC, REALTY, PHARMA sectors |
| Slippage assumed | 5 bps (Nifty50), 8 bps (Nifty100), 12 bps (Nifty500/Midcap) | `applySlippage()` |

### Position Size by Regime

| Regime | Multiplier | Effective max per trade |
|--------|-----------|------------------------|
| BULL | 1.0x | Rs 2,00,000 |
| RANGE_BOUND | 0.75x | Rs 1,50,000 |
| CORRECTION | 0.5x | Rs 1,00,000 |
| BEAR | 0x (no new entries) | -- |
| HIGH_VOL | 0x (no new entries) | -- |

### Daily Loss Limit (Trader Circuit Breaker)

The system does not have a daily loss limit built in. The trader must enforce this manually:

- **Daily stop: -2% of capital (Rs 20,000).** If unrealized + realized losses for the day exceed Rs 20,000, do not take any new signals. Let existing positions ride their stops.
- **Weekly stop: -3% of capital (Rs 30,000).** If weekly P&L is below -Rs 30,000, skip all new signals until the following Monday.

### Monthly Drawdown Limit

- **Maximum acceptable drawdown: -6% of starting capital (Rs 60,000).**
- If the portfolio draws down 6% from its peak equity at any point in a calendar month, halt all new trades for the remainder of the month.
- Existing positions continue to be managed (stops, targets, trailing stops).
- At month-end, review: was the drawdown caused by strategy failure or regime misclassification? If the former, consider agent retirement.

### When Limits Are Hit

1. **Per-trade risk limit hit:** The system already enforces this -- it skips trades where the stop distance would require > 1% capital risk.
2. **Portfolio heat limit hit:** The system skips new signals when total heat > 6%. No trader action needed.
3. **Daily/weekly stop hit:** Trader manually ignores new signals. Mark the day in a trading journal.
4. **Monthly drawdown limit hit:** Halt for the month. This is the most important rule. No exceptions.

---

## Section 4: Agent Deployment Plan

### Phase 1: Proven Agents Only (Weeks 1-4)

Deploy **agent_01_vcp** and **agent_02_breakout** together.

| Agent | Allocation | Rationale |
|-------|-----------|-----------|
| agent_01_vcp | 50% of normal size (start at Rs 25K-50K per trade instead of Rs 50K-100K) | Best backtest performance (PF 1.72, Sharpe 0.87, 50 trades). But live execution introduces real slippage, real gap risk, real psychology. Start small. |
| agent_02_breakout | 50% of normal size | Strong PF 1.82, but relies on high win rate (65.6%), not R:R. A bad streak of 5 losses will feel worse than the backtest suggests. Start small to calibrate. |

**Graduation to full size:** After 20 live trades each (approximately 2-3 months in BULL regime), if live PF > 1.2 and live win rate is within 10% of backtest win rate, increase to full position sizing.

### Phase 2: Conditional Deployment (After 20+ live trades from Phase 1)

| Agent | Condition to Deploy |
|-------|-------------------|
| agent_03_trend_rider | Market enters a sustained BULL regime (Nifty > 200 DMA for 20+ consecutive days). Start at 25% position size. Needs 50+ live trades with PF > 1.2 before full allocation. Currently on PROBATION with PF 0.94 -- the 3-year backtest was 70% BEAR market, which is unfair to a BULL-only strategy. Live BULL market data is the real test. |

### Phase 3: Paper-Only Until Fixed

| Agent | What Must Happen |
|-------|-----------------|
| agent_07_oversold | **Do not deploy with real capital.** 4 trades in 3 years is statistically meaningless. The single -9.79% loss reveals structural gap-down risk in NIFTY100 stocks. Fix required: (1) test on NIFTY500 universe for more signal frequency, (2) add sector exclusions for banking/NBFC, (3) require stock above 200 DMA, (4) accumulate 30+ paper trades with PF > 1.0 before any real capital allocation. |

### Agent Retirement Criteria

Per MASTER.md thresholds:
- 40+ live trades AND PF < 1.0 --> PROBATION (system reduces activation frequency)
- 60+ live trades AND PF < 1.0 --> ELIMINATED (no longer activated)
- Recovery: PF > 1.2 over next 10 trades after PROBATION --> re-activate

---

## Section 5: Daily Operating Procedure

### Pre-Open (08:45 - 09:15 IST)

1. **Check system health.** Open the dashboard or SSH into the server. Verify:
   - MongoDB is connected (check server logs)
   - Groww API key is valid (the 09:10 pre-market check will confirm this)
   - No error logs from overnight processes

2. **Review pre-market gap check (09:10 output).** Check DailyRunState for today:
   - `marketCircuitBreaker: false` --> normal day, proceed
   - `marketCircuitBreaker: true` --> NIFTY gapped down > 1.5%. No new signals today. Existing positions still managed at EOD.

3. **Check for open positions.** Review all orders with `status: OPEN` or `status: TARGET1_HIT`. Note their current stop levels. If any stock has news (earnings, regulatory action), consider manual early exit before market open.

### Market Open (09:15 - 09:30 IST)

4. **Wait for dailyRunner output (09:30).** The system runs regime detection and generates signals. Check DailyRunState for:
   - `regimeDetected` -- what regime was identified today?
   - `activeAgents` -- which agents were activated?
   - `ordersCreated` -- any new buy signals?

5. **Execute buy signals.** For each new order in status `PENDING`:
   - Note the `effectiveEntryPrice` (this is the system's recommended price including slippage)
   - Note the `stopLoss`, `target1`, `target2`
   - Place a limit buy order at or near `effectiveEntryPrice` in your broker
   - **Critical timing:** Breakout signals (agent_02) are only valid within 0.8% of pivot. If the stock has already run 2-3% above the signal price, skip the trade.
   - Record actual fill price in the system (`POST /api/orders/:orderId/fill`)

6. **Place stop-loss orders.** After each fill, immediately place a stop-loss order at the `stopLoss` price in your broker. Do not rely on mental stops.

### During Market Hours (09:30 - 15:30 IST)

7. **Do nothing.** This is a swing trading system with 5-30 day hold periods. Intraday price action is noise. Do not:
   - Check prices repeatedly
   - Move stops based on intraday feelings
   - Take profits early because a stock "looks toppy"
   - Add to positions that are working

8. **Exception: earnings announcement.** If a held stock has earnings after market close today, the system's earnings exit logic will handle this at EOD. But if you learn about an unscheduled announcement (board meeting, regulatory action), consider manual exit.

### Post-Close (15:30 - 17:00 IST)

9. **Wait for EOD checker (16:15).** The system evaluates all open positions against today's OHLCV:
   - Stops hit --> order status changes to `STOPPED_OUT` or `GAP_DOWN_STOP`
   - T1 hit --> order status changes to `TARGET1_HIT`, stop moves to breakeven
   - T2 hit --> order status changes to `CLOSED`
   - Trailing stop hit --> order status changes to `TRAILING_STOP`

10. **Execute exit signals.** For each position that the system says should be closed:
    - Place the sell order in your broker (market or limit near close)
    - Update the order record with actual exit price

11. **For T1 partial exits:** Sell 50% of the position. Update the order with partial exit details. Move the stop-loss to breakeven in your broker.

12. **Review post-mortem (17:00).** Read the Opus-generated analysis for any trades closed today. This is where the system learns -- pay attention to patterns it identifies.

### Weekend Review (Saturday morning)

13. **Review the week's trades.** Check:
    - Total P&L for the week (should be tracked in the dashboard)
    - Win rate vs backtest expectation (agent_01: 62%, agent_02: 65.6%)
    - Any regime changes during the week
    - Any new entries to the symbol blacklist needed

14. **Check weekly review output (Friday 17:30).** Read the Opus weekly synthesis:
    - Agent rankings
    - Any strategy parameter suggestions
    - Regime outlook for next week

15. **Update trading journal.** Record:
    - Signals taken vs signals skipped (and why)
    - Execution quality (how close to signal price were fills?)
    - Emotional state during the week (this matters for manual execution)

---

## Section 6: Known Risks and Mitigations

### 1. Gap-Down Risk

**Severity: HIGH**

The backtest shows 7% of all exits were `GAP_DOWN_STOP` -- the stock opened below the stop-loss, resulting in a larger loss than planned. The average gap-down loss was significantly worse than the stop distance.

**Evidence from backtest:**
- ESCORTS: 10 gap events, avg -11.70% per gap (worst in system)
- WIPRO: 15 gap events, avg -9.88% per gap
- CANBK: 23 gap events, avg -8.35% per gap

**Mitigations already built:**
- Symbol blacklist removes the worst offenders (20 symbols banned)
- Gap-risk sectors (PVTBANK, PSUBANK, NBFC, REALTY, PHARMA) get 0.5x position size
- Gap-risk score > 50 triggers 0.5x position size
- Pre-market circuit breaker halts all new entries on NIFTY gap < -1.5%

**Residual risk:** A stock not on the blacklist can still gap down on unexpected news. With 1% max risk per trade and 6% portfolio heat cap, the worst-case single-day loss from gap-downs is approximately 2-3% of capital (if all 5 positions gap through their stops simultaneously).

**Trader action:** Accept this risk. It is the price of holding overnight positions. The position sizing and heat cap are designed to survive it.

### 2. Earnings Surprise Risk

**Severity: MEDIUM**

Earnings announcements cause the largest overnight gaps. The system has an earnings blackout window that exits positions before known earnings dates.

**Mitigations already built:**
- Earnings calendar in `EarningsCalendar` collection
- Runner checks `hasEarningsInWindow()` before entering
- Positions near earnings get an `EARNINGS_EXIT` override

**Residual risk:** Earnings dates in the calendar may be wrong or missing. Indian companies sometimes change dates with short notice. Unscheduled board meetings can cause earnings-equivalent gaps.

**Trader action:** Before placing any buy order, manually check if the stock has earnings in the next 7 days (Moneycontrol, BSE filings). If yes, skip the trade regardless of what the system says.

### 3. Regime Misclassification Risk

**Severity: MEDIUM**

The regime detector uses SMA(50), SMA(200), and a VIX proxy (ATR/close). It can misclassify:
- **False BULL in early BEAR:** Nifty is still above 200 DMA but rolling over. VCP and Breakout agents generate signals into a declining market.
- **False BEAR after a sharp correction:** Nifty dips below 200 DMA briefly during a healthy correction, suppressing all agents.

**Mitigations:**
- Position size multiplier reduces exposure in CORRECTION (0.5x) and RANGE_BOUND (0.75x)
- BEAR and HIGH_VOL regimes suppress all new entries (0x multiplier)

**Trader action:** If you believe the regime detector is wrong (e.g., it says BULL but the market "feels" toppy), you can override by skipping signals for that day. Log the override and the reason. Review at month-end -- if your overrides improved results, the regime detector needs tuning.

### 4. Low Trade Count Statistical Risk

**Severity: HIGH for agent_03 and agent_07**

| Agent | Backtest Trades | Statistical Confidence |
|-------|----------------|----------------------|
| agent_01_vcp | 50 | Moderate -- enough to trust directionally, not enough for precise PF estimate |
| agent_02_breakout | 32 | Low-moderate -- the 65.6% win rate could easily be 55% in reality |
| agent_03_trend_rider | 82 | Moderate count, but 70% of backtest period was BEAR (agent was dormant). Real BULL-regime trade count is ~25. |
| agent_07_oversold | 4 | Statistically meaningless. Cannot draw any conclusions. |

**The 40% survivorship bias haircut addresses this partially.** After haircut:
- agent_01 adjusted PF: 0.62 (below breakeven -- conservative floor)
- agent_02 adjusted PF: 0.62 (below breakeven -- conservative floor)

**Trader action:** The haircut is intentionally pessimistic. The real performance will likely be between the raw PF and the adjusted PF. Start with small positions and let the live trade count build confidence. Do not increase position size until you have 20+ live trades per agent.

### 5. API / Data Failure Risk

**Severity: LOW (but can cascade)**

**Groww API risks:**
- API key expires or subscription lapses -- all data feeds stop
- Rate limit (10 req/s) hit during bulk fetch -- some symbols get stale data
- Groww changes API contract without notice (undocumented API, not a public contract)

**NSE session cookie risk (from LEARNINGS.md):**
- NSE endpoints return HTML bot-detection page when session expires
- nseClient.ts handles this, but the cookie lifetime is unpredictable (< 30 min)

**MongoDB risk:**
- Local dev instance has no persistence guarantees
- If MongoDB restarts, in-memory counters reset (LEARNINGS.md: orderId collision risk)

**Mitigations:**
- `growwFetch()` handles auth headers and retries
- nseClient.ts handles cookie refresh
- OrderId uses DB-backed counter (LEARNINGS.md fix applied)

**Trader action:** Monitor server logs daily. If you see repeated "quote failed" or "HTML response" warnings, investigate immediately. A day of bad data is tolerable; a week of bad data will generate bad signals.

### 6. Execution Slippage Beyond Model

**Severity: MEDIUM**

The model assumes 5 bps slippage for Nifty50, 8 bps for Nifty100, 12 bps for midcap. In practice:
- Breakout entries on high-volume days may have worse slippage (everyone is buying)
- Stop-loss exits on gap-downs have unbounded slippage
- Illiquid midcap stocks (agent_03 universe) can have 20-50 bps slippage

**Trader action:** Track actual slippage on every trade (difference between signal price and fill price). If average slippage exceeds 15 bps on Nifty100 trades or 25 bps on midcap trades, the backtest results are not reliable. Pause and recalibrate.

---

## Section 7: Go/No-Go Decision Framework

### When to Start Live Trading

ALL of the following must be true:

- [ ] All 9 BLOCKING items from Section 1 are complete and verified
- [ ] dailyRunner has run successfully for 5 consecutive market days in paper mode (signals generated, no errors)
- [ ] eodChecker has correctly evaluated at least 3 paper positions (stop hit or target hit, verified manually)
- [ ] Pre-market gap check has run for 5 consecutive days without failure
- [ ] Market regime is BULL (Nifty > 200 DMA and > 50 DMA). Do not start live trading during BEAR or CORRECTION -- agents 01 and 02 are BULL-only.
- [ ] Trader has Rs 10,00,000 in the trading account (not margin, not borrowed)
- [ ] Trader has set up phone notifications for new signals
- [ ] Trader has written down the daily/weekly/monthly loss limits and posted them where they are visible during trading hours

### When to Pause (Temporary Halt)

Pause all new trades (continue managing existing positions) if ANY of the following:

- Weekly P&L exceeds -3% of capital (Rs -30,000)
- Monthly drawdown exceeds -4% of capital (Rs -40,000) from peak
- 5 consecutive losing trades across all agents (regardless of dollar amount)
- Regime changes from BULL to BEAR or HIGH_VOL mid-week
- System generates a signal for a stock you have material non-public information about (compliance risk)
- Server/API is unreliable for 2+ consecutive days
- Trader is emotionally compromised (angry, euphoric, distracted, sleep-deprived)

**Resume condition:** The triggering condition has resolved AND the trader has reviewed the pause period and documented what happened.

### When to Stop Permanently (Strategy Retirement)

Retire an individual agent if:

- 60+ live trades AND PF < 1.0 (per MASTER.md elimination threshold)
- Live win rate is more than 15 percentage points below backtest win rate (e.g., agent_02 backtest 65.6%, live 48% -- the edge has evaporated)
- Live average loss exceeds live average win by more than 30% (risk/reward has inverted)

Retire the entire system if:

- Total live P&L is -10% of capital (Rs -1,00,000) at any point
- After 100+ total live trades across all agents, aggregate PF < 1.0
- The market has structurally changed in a way that invalidates the strategy assumptions (e.g., NSE moves to T+0 settlement, eliminating overnight gaps -- this would change the entire risk profile)

---

## Section 8: Monitoring Dashboard Requirements

### Currently Available (in the React dashboard)

Based on MASTER.md component list:
- AgentLeaderboard -- agent rankings
- AgentDetail -- individual agent stats
- OpenPositions -- current open positions
- TradeJournal -- trade history
- PostMortemFeed -- Opus analysis
- RegimeDashboard -- current regime

### Missing / Required for Live Trading

| Priority | View | What it shows | Why it matters |
|----------|------|---------------|----------------|
| P0 | **Live Signal Alert Panel** | New signals generated today with entry price, stop, targets, and a countdown timer showing how long the signal is valid (breakout signals expire quickly). | Without this, the trader does not know when to act. This is the single most important missing piece. |
| P0 | **Execution Tracker** | For each signal: was it filled? At what price? What was the slippage vs model? Status: PENDING / FILLED / SKIPPED / EXPIRED. | Tracks the gap between model and reality. Without this, P&L tracking is inaccurate. |
| P0 | **Portfolio Heat Gauge** | Real-time visualization of current portfolio heat (% of capital at risk across all open positions) vs the 6% cap. Color-coded: green < 3%, yellow 3-5%, red > 5%. | Prevents the trader from over-allocating when signals cluster. |
| P1 | **Daily P&L Card** | Today's realized + unrealized P&L in rupees and percentage. Running total for the week and month. Shows distance to daily stop (-2%) and monthly drawdown limit (-6%). | The trader needs to see at a glance whether they are approaching their limits. |
| P1 | **Regime Timeline** | Visual timeline showing regime changes over the past 30 days. When did the current regime start? How long has it lasted? What was the previous regime? | Helps the trader understand context for agent activation decisions. |
| P1 | **Agent Live vs Backtest Comparison** | Side-by-side table: backtest PF, live PF, backtest win rate, live win rate, backtest avg win/loss, live avg win/loss. Highlights in red when live metrics diverge > 15% from backtest. | Early warning system for strategy degradation. |
| P2 | **Sector Exposure Map** | Treemap or bar chart showing current exposure by sector. Highlights when sector concentration exceeds 2 positions. | Prevents correlated drawdowns. |
| P2 | **Upcoming Earnings Calendar** | List of held stocks with upcoming earnings dates in the next 14 days. Red highlight for stocks with earnings in the next 3 days. | Prevents earnings surprise losses. Supplements the system's automated earnings blackout. |
| P2 | **System Health Monitor** | Last successful run time for each cron job. Groww API status (last successful call, error count today). MongoDB connection status. | Catches infrastructure failures before they cause trading errors. |

---

## Appendix A: Backtest Performance Summary (for reference)

| Agent | Trades | Win% | PF (raw) | PF (40% haircut) | Sharpe | Avg Win | Avg Loss | Max Consec Loss | Avg Hold |
|-------|--------|------|----------|-------------------|--------|---------|----------|-----------------|----------|
| agent_01_vcp | 50 | 62.0% | 1.72 | 0.62 | 0.87 | +4.22% | -4.01% | 3 | 23.3d |
| agent_02_breakout | 32 | 65.6% | 1.82 | 0.62 | 0.65 | +2.54% | -2.67% | 3 | 13.2d |
| agent_03_trend_rider | 82 | 50.0% | 0.94 | 0.40 | -0.13 | +3.91% | -4.14% | 8 | 11.1d |
| agent_07_oversold | 4 | 75.0% | 0.30 | -- | -0.63 | +0.98% | -9.79% | 1 | 6.0d |

**Critical caveat:** Only 2% of all trades across the system reached TARGET2 (full target). 32% expired at time limit, 29% hit trailing stop. The strategies are profitable but rarely hit home runs. Expect many small wins and occasional meaningful losses.

## Appendix B: System Constants Quick Reference

```
CAPITAL_BASE         = 10,00,000 (Rs 10 lakh)
MAX_RISK_PER_TRADE   = 1% (Rs 10,000)
MAX_PORTFOLIO_HEAT   = 6% (Rs 60,000)
MAX_CONCURRENT       = 5 positions
MAX_SECTOR_POSITIONS = 2
SLIPPAGE_BPS         = 5 (Nifty50) / 8 (Nifty100) / 12 (Midcap/N500)
CIRCUIT_BREAKER      = NIFTY gap < -1.5%
POS_SIZE_FLOOR       = Rs 50,000
POS_SIZE_CAP         = Rs 2,00,000
PROBATION_THRESHOLD  = 40 trades + PF < 1.0
ELIMINATION_THRESHOLD = 60 trades + PF < 1.0
```
