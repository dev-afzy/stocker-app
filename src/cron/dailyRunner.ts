/**
 * dailyRunner — 09:30 IST weekdays.
 *
 * Full agent dispatch loop (Wave 2A implementation).
 *
 * Steps:
 *   1. isMarketHoliday check — exit if holiday
 *   2. Circuit breaker check — exit if pre-market gap breaker is active
 *   3. fetchLiveCandles — populate BacktestCandle with today's real data
 *   4. Regime detection — query Nifty candles from BacktestCandle, call detectRegime()
 *   5. Load shared risk data (earnings map, gap scores, sector candles)
 *   6. Symbol quality gate pre-compute
 *   7. For each ACTIVE agent whose regime matches:
 *      - Iterate universe symbols
 *      - Apply all filters (blacklist, quality gate, earnings, sector momentum, correlation guard)
 *      - Run signal detector
 *      - Apply position sizing (volatility scalar, risk cap, ATR cap)
 *      - Apply gap-risk haircut and regime multiplier
 *      - Portfolio heat + concurrent position caps
 *      - Deduplication check
 *      - Create PENDING Order document (isHistorical: false)
 *      - Send Telegram notification
 *   8. Update DailyRunState with run summary
 *
 * CRON SCHEDULE (IST, Monday-Friday only):
 * 09:10  checkPreMarketGap.ts    — circuit breaker check
 * 09:30  dailyRunner.ts          — regime + signals (this file)
 * 16:15  eodChecker.ts           — stop/target evaluation
 * 17:00  postMortem.ts           — Opus analysis
 * 17:30  weeklyReview.ts         — Friday only
 *
 * NOTE: Wave 0 dependencies (isMarketHoliday, fetchLiveCandles) are imported
 * dynamically below with fallback stubs. When Wave 0 is built, they will resolve.
 */

import dayjs from 'dayjs'
import { withLock } from '../../server/lib/withLock.js'
import { DailyRunState } from '../../server/models/DailyRunState.js'
import { BacktestCandle, IBacktestCandle } from '../../server/models/BacktestCandle.js'
import { Order } from '../../server/models/Order.js'
import { Agent } from '../../server/models/Agent.js'
import { EarningsCalendar } from '../../server/models/EarningsCalendar.js'
import { GapRiskScore } from '../../server/models/GapRiskScore.js'
import { SectorIndexCandle } from '../../server/models/SectorIndexCandle.js'
import { applySlippage } from '../../server/lib/slippage.js'
import { generateOrderId } from '../../server/lib/orderId.js'
import { SYMBOL_BLACKLIST } from '../../server/lib/symbolBlacklist.js'
import {
  SECTOR_MAP,
  HIGH_GAP_RISK_SECTORS,
  SECTOR_TO_INDEX,
  MAX_SECTOR_POSITIONS,
} from '../../server/lib/sectorMap.js'
import { getSymbolTier } from '../../server/lib/symbolTier.js'
import { CAPITAL_BASE, MAX_PORTFOLIO_HEAT, MAX_RISK_PER_TRADE } from '../../server/lib/constants.js'
import {
  detectRegime,
  isAgentActiveUnderRegime,
  getPositionSizeMultiplier,
} from '../../server/backtest/regimeFilter.js'
import { signalRegistry } from '../../server/backtest/signals/index.js'
import { computeATR } from '../../server/backtest/signals/types.js'
import { NIFTY100_SYMBOLS, NIFTY_MIDCAP_150_SYMBOLS } from '../../server/groww.js'
import { sendSignalAlert } from '../../server/lib/telegram.js'

// ---------------------------------------------------------------------------
// Wave 0 dependency stubs
// These are replaced at import time when the real modules are built.
// ---------------------------------------------------------------------------

// TODO: Wave 0 dependency — server/lib/marketHoliday.ts
type IsMarketHolidayFn = (date: Date) => boolean
let isMarketHoliday: IsMarketHolidayFn = (_date: Date) => false

// TODO: Wave 0 dependency — server/scripts/fetchLiveCandles.ts
type FetchLiveCandlesResult = { fetched: number; failed: string[]; aborted?: boolean }
type FetchLiveCandlesFn = (symbols?: string[]) => Promise<FetchLiveCandlesResult>
let fetchLiveCandles: FetchLiveCandlesFn = async (_symbols?: string[]) => ({
  fetched: 0,
  failed: [],
  aborted: true,
})

/**
 * Attempt to load Wave 0 dependencies. Called once before withLock so that
 * dynamic import() occurs at module scope, not inside the lock body.
 */
async function loadWave0Dependencies(): Promise<void> {
  try {
    const mod = await import('../../server/lib/marketHoliday.js')
    isMarketHoliday = mod.isMarketHoliday
  } catch {
    console.warn(
      '[dailyRunner] marketHoliday module not yet available (Wave 0) — treating every day as a market day'
    )
  }

  try {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore — Wave 0 dependency: file does not exist until Wave 0 is built
    const mod = await import('../../server/scripts/fetchLiveCandles.js')
    fetchLiveCandles = (mod as { fetchLiveCandles: FetchLiveCandlesFn }).fetchLiveCandles
  } catch {
    console.warn(
      '[dailyRunner] fetchLiveCandles module not yet available (Wave 0) — live candle fetch will be skipped'
    )
  }
}

// ---------------------------------------------------------------------------
// Helpers (replicated from runner.ts — NOT imported from runner.ts to avoid
// pulling in the entire backtest module into the live runner path)
// ---------------------------------------------------------------------------

/**
 * Checks if any earnings event for this symbol falls within the next
 * windowCalDays calendar days from currentDate.
 */
function hasEarningsInWindow(
  earningsMap: Map<string, Date[]>,
  symbol: string,
  currentDate: Date,
  windowCalDays: number
): boolean {
  const events = earningsMap.get(symbol.toUpperCase())
  if (!events || events.length === 0) return false

  const windowEndTs = currentDate.getTime() + windowCalDays * 86_400_000
  for (const eventDate of events) {
    const ts = eventDate.getTime()
    if (ts >= currentDate.getTime() && ts <= windowEndTs) return true
  }
  return false
}

/**
 * Returns the 5-day sector return (%) from SectorIndexCandle data.
 * Returns null when data is insufficient — caller must skip filter when null.
 */
function getSector5dReturn(
  sectorCandles: Map<string, Array<{ date: Date; close: number }>>,
  sectorName: string,
  currentDate: Date
): number | null {
  const candles = sectorCandles.get(sectorName)
  if (!candles || candles.length < 2) return null

  const currentTs = currentDate.getTime()
  let latestIdx = -1
  for (let i = candles.length - 1; i >= 0; i--) {
    if (candles[i].date.getTime() <= currentTs) {
      latestIdx = i
      break
    }
  }
  if (latestIdx < 0) return null

  const lookbackTs = candles[latestIdx].date.getTime() - 7 * 86_400_000
  let olderIdx = -1
  for (let i = latestIdx - 1; i >= 0; i--) {
    if (candles[i].date.getTime() <= lookbackTs) {
      olderIdx = i
      break
    }
  }
  if (olderIdx < 0) return null

  const latestClose = candles[latestIdx].close
  const olderClose = candles[olderIdx].close
  if (olderClose <= 0) return null

  return ((latestClose - olderClose) / olderClose) * 100
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export async function runDailyRunner(): Promise<void> {
  await loadWave0Dependencies()

  await withLock('dailyRunner', async () => {
    // todayKey: YYYY-MM-DD using server local time (assumed IST, same as all other cron jobs).
    const todayKey = dayjs().format('YYYY-MM-DD')
    // midnight UTC normalisation (LEARNINGS.md: always normalise dates to midnight UTC for BacktestCandle queries)
    const today = new Date(todayKey + 'T00:00:00Z')

    console.log(`[dailyRunner] Starting run for ${todayKey}`)

    // ── Step 1: Market holiday check ──────────────────────────────────────
    if (isMarketHoliday(new Date())) {
      console.log('[dailyRunner] Market holiday — skipping')
      return
    }

    // ── Step 2: Find or create today's DailyRunState ──────────────────────
    let state = await DailyRunState.findOne({ todayKey })
    if (!state) {
      try {
        state = await DailyRunState.create({ todayKey })
      } catch (err) {
        // E11000 duplicate key: another process created it concurrently — re-fetch.
        state = await DailyRunState.findOne({ todayKey })
        if (!state) {
          console.error('[dailyRunner] Could not find or create DailyRunState — aborting')
          return
        }
      }
    }

    // ── Step 3: Circuit breaker check ─────────────────────────────────────
    if (state.marketCircuitBreaker === true) {
      console.log(
        `[dailyRunner] CIRCUIT_BREAKER: ${state.circuitBreakerReason ?? 'unknown reason'} — skipping all agents`
      )
      return
    }

    // ── Step 4: Fetch live candles ────────────────────────────────────────
    console.log('[dailyRunner] Fetching live candles...')
    let candleFetchResult: FetchLiveCandlesResult
    try {
      const allSymbols = [...new Set([...NIFTY100_SYMBOLS, ...NIFTY_MIDCAP_150_SYMBOLS])]
      candleFetchResult = await fetchLiveCandles(allSymbols)
    } catch (err) {
      console.error('[dailyRunner] fetchLiveCandles threw unexpectedly:', (err as Error).message)
      candleFetchResult = { fetched: 0, failed: [], aborted: true }
    }

    if (candleFetchResult.aborted || candleFetchResult.fetched === 0) {
      console.error(
        '[dailyRunner] Live candle fetch aborted or returned 0 symbols — cannot generate signals'
      )
      try {
        await DailyRunState.updateOne({ todayKey }, { $set: { dataQuality: 'DEGRADED' } })
      } catch (dbErr) {
        console.warn(
          '[dailyRunner] DailyRunState update failed (non-fatal):',
          (dbErr as Error).message
        )
      }
      return
    }

    console.log(
      `[dailyRunner] Candle fetch: ${candleFetchResult.fetched} fetched, ${candleFetchResult.failed.length} failed`
    )

    // ── Step 5: Regime detection ──────────────────────────────────────────
    // Fetch last 250 Nifty candles (need 200 for SMA(200) + buffer).
    // Try NIFTY symbol first, fall back to NIFTYBEES if not available.
    let niftyCandles: IBacktestCandle[] = []
    try {
      const raw = await BacktestCandle.find({
        symbol: 'NIFTY',
        interval: 'DAILY',
        date: { $lte: today },
      })
        .sort({ date: -1 })
        .limit(250)
        .lean()
      niftyCandles = (raw as IBacktestCandle[]).reverse() // oldest-first for detectRegime

      if (niftyCandles.length === 0) {
        const rawBees = await BacktestCandle.find({
          symbol: 'NIFTYBEES',
          interval: 'DAILY',
          date: { $lte: today },
        })
          .sort({ date: -1 })
          .limit(250)
          .lean()
        niftyCandles = (rawBees as IBacktestCandle[]).reverse()
      }
    } catch (err) {
      console.warn('[dailyRunner] Nifty candle query failed (non-fatal):', (err as Error).message)
    }

    const regime = detectRegime(niftyCandles, today)
    const positionSizeMultiplier = getPositionSizeMultiplier(regime)

    console.log(`[dailyRunner] Regime: ${regime} (sizeMultiplier=${positionSizeMultiplier})`)

    // BEAR / HIGH_VOL → multiplier=0 → persist and exit cleanly
    if (positionSizeMultiplier === 0) {
      console.log(
        `[dailyRunner] Regime ${regime}: positionSizeMultiplier=0 — no signals generated`
      )
      try {
        await DailyRunState.updateOne(
          { todayKey },
          {
            $set: {
              regimeDetected: regime,
              activeAgents: [],
              signalsCollected: 0,
              ordersCreated: 0,
            },
          }
        )
      } catch (dbErr) {
        console.warn(
          '[dailyRunner] DailyRunState update failed (non-fatal):',
          (dbErr as Error).message
        )
      }
      return
    }

    // ── Step 6: Load shared risk data ─────────────────────────────────────

    // 6a. Earnings calendar: symbol → Date[] for events in next 14 days
    const earningsMap = new Map<string, Date[]>()
    try {
      const futureBuffer = new Date(today.getTime() + 14 * 86_400_000)
      const earningsEvents = await EarningsCalendar.find({
        eventType: { $in: ['RESULTS', 'BOARD_MEETING'] },
        eventDate: { $gte: today, $lte: futureBuffer },
      })
        .select('symbol eventDate')
        .lean()

      for (const ev of earningsEvents) {
        const rec = ev as { symbol: string; eventDate: Date }
        const sym = rec.symbol.toUpperCase()
        const existing = earningsMap.get(sym) ?? []
        existing.push(rec.eventDate)
        earningsMap.set(sym, existing)
      }
      for (const [sym, dates] of earningsMap.entries()) {
        earningsMap.set(sym, dates.sort((a, b) => a.getTime() - b.getTime()))
      }
      console.log(`[dailyRunner] Loaded earnings events for ${earningsMap.size} symbols`)
    } catch (err) {
      console.warn('[dailyRunner] EarningsCalendar load failed (non-fatal):', (err as Error).message)
    }

    // 6b. Gap risk scores: symbol → score (0-100)
    const gapScores = new Map<string, number>()
    try {
      const scoreRecords = await GapRiskScore.find({}).lean()
      for (const r of scoreRecords) {
        const rec = r as { symbol: string; score: number }
        gapScores.set(rec.symbol, rec.score)
      }
      console.log(`[dailyRunner] Loaded gap risk scores for ${gapScores.size} symbols`)
    } catch (err) {
      console.warn('[dailyRunner] GapRiskScore load failed (non-fatal):', (err as Error).message)
    }

    // 6c. Sector index candles for 5d return filter
    const sectorCandles = new Map<string, Array<{ date: Date; close: number }>>()
    try {
      const lookbackStart = new Date(today.getTime() - 14 * 86_400_000)
      const sectorDocs = await SectorIndexCandle.find({
        date: { $gte: lookbackStart, $lte: today },
      })
        .select('sectorName date close')
        .lean()

      for (const doc of sectorDocs) {
        const d = doc as { sectorName: string; date: Date; close: number }
        const existing = sectorCandles.get(d.sectorName) ?? []
        existing.push({ date: d.date, close: d.close })
        sectorCandles.set(d.sectorName, existing)
      }
      for (const [name, candles] of sectorCandles.entries()) {
        sectorCandles.set(name, candles.sort((a, b) => a.date.getTime() - b.date.getTime()))
      }
      console.log(`[dailyRunner] Loaded sector candles for ${sectorCandles.size} sectors`)
    } catch (err) {
      console.warn('[dailyRunner] SectorIndexCandle load failed (non-fatal):', (err as Error).message)
    }

    // ── Step 7: Symbol quality gate ───────────────────────────────────────
    // Pre-compute from live order history (last 180 days before today).
    // Skip symbols with <40% win rate AND >=8 trades (same thresholds as runner.ts).
    const MIN_QUALITY_TRADES = 8
    const MIN_QUALITY_WIN_RATE = 0.4
    const qualityWindowStart = new Date(today.getTime() - 180 * 24 * 60 * 60 * 1000)
    const symbolQualityMap = new Map<string, { trades: number; wins: number; winRate: number }>()

    try {
      const qualityOrders = await Order.find({
        isHistorical: false,
        dataSource: 'LIVE',
        exitDate: { $gte: qualityWindowStart, $lte: today },
        status: { $nin: ['OPEN', 'PENDING'] },
      })
        .select('symbol pnlAbsolute')
        .lean()

      for (const o of qualityOrders) {
        const sym = (o as { symbol: string }).symbol
        if (!sym) continue
        const pnl = (o as { pnlAbsolute?: number }).pnlAbsolute ?? 0
        const entry = symbolQualityMap.get(sym) ?? { trades: 0, wins: 0, winRate: 0 }
        entry.trades += 1
        if (pnl > 0) entry.wins += 1
        entry.winRate = entry.trades > 0 ? entry.wins / entry.trades : 0
        symbolQualityMap.set(sym, entry)
      }

      const filteredCount = [...symbolQualityMap.values()].filter(
        (q) => q.trades >= MIN_QUALITY_TRADES && q.winRate < MIN_QUALITY_WIN_RATE
      ).length
      console.log(
        `[dailyRunner] Symbol quality gate: ${filteredCount} symbols below ${MIN_QUALITY_WIN_RATE * 100}% win rate will be skipped`
      )
    } catch (err) {
      console.warn('[dailyRunner] Symbol quality gate query failed (non-fatal):', (err as Error).message)
    }

    // ── Step 8: Load active agents ────────────────────────────────────────
    let agents: Awaited<ReturnType<typeof Agent.find>>
    try {
      agents = await Agent.find({ status: 'ACTIVE' })
    } catch (err) {
      console.error('[dailyRunner] Agent.find failed — cannot proceed:', (err as Error).message)
      return
    }

    console.log(`[dailyRunner] Found ${agents.length} ACTIVE agents`)

    // ── Step 9: Agent dispatch loop ───────────────────────────────────────
    let totalSignals = 0
    let totalOrders = 0
    const activeAgentIds: string[] = []

    for (const agent of agents) {
      const { agentId } = agent

      // Check regime activation matrix
      if (!isAgentActiveUnderRegime(agentId, regime)) {
        console.log(`[dailyRunner] REGIME_SKIP ${agentId}: not active under ${regime}`)
        continue
      }

      // Get signal detector
      const detector = signalRegistry[agentId]
      if (!detector) {
        console.log(`[dailyRunner] No detector registered for ${agentId} — skipping`)
        continue
      }

      activeAgentIds.push(agentId)

      // Extract params from Mongoose Map — MASTER.md: always use .get()
      // Cast to Map<string, unknown> to satisfy TypeScript when compiled under the
      // frontend tsconfig (which lacks full Node Map types).
      const params: Record<string, unknown> = {}
      if (agent.strategy.params) {
        const paramsMap = agent.strategy.params as unknown as Map<string, unknown>
        for (const [k, v] of paramsMap.entries()) {
          params[k] = v
        }
      }

      // Determine scan universe
      const universeParam = (params['universe'] as string | undefined) ?? 'NIFTY100'
      const universeSymbols: string[] =
        universeParam === 'MIDCAP150' ? NIFTY_MIDCAP_150_SYMBOLS : NIFTY100_SYMBOLS

      // Query this agent's current OPEN + PENDING live positions
      // (used for heat, sector count, and concurrent position checks within the loop)
      type LivePosition = { symbol: string; capitalAtRisk?: number }
      let openOrders: LivePosition[] = []
      try {
        openOrders = (await Order.find({
          agentId,
          isHistorical: false,
          status: { $in: ['OPEN', 'PENDING'] },
        })
          .select('symbol capitalAtRisk')
          .lean()) as LivePosition[]
      } catch (err) {
        console.warn(
          `[dailyRunner] Order query failed for ${agentId} (non-fatal):`,
          (err as Error).message
        )
        openOrders = []
      }

      // Current portfolio heat from existing live positions for this agent
      let currentHeat = openOrders.reduce((sum, o) => sum + ((o.capitalAtRisk ?? 0) / CAPITAL_BASE), 0)

      console.log(
        `[dailyRunner] ${agentId}: universe=${universeSymbols.length} symbols, ` +
          `openPositions=${openOrders.length}, heat=${(currentHeat * 100).toFixed(2)}%`
      )

      for (const symbol of universeSymbols) {
        try {
          // Max concurrent positions: 5 per agent
          if (openOrders.length >= 5) {
            console.log(
              `[dailyRunner] ${agentId} MAX_POSITIONS_SKIP: already ${openOrders.length} open/pending`
            )
            break
          }

          // Already have a position in this symbol
          if (openOrders.some((o) => o.symbol === symbol)) continue

          // Global symbol blacklist
          if (SYMBOL_BLACKLIST.has(symbol)) continue

          // Dynamic quality gate — only when sufficient sample size
          const symbolQuality = symbolQualityMap.get(symbol)
          if (
            symbolQuality &&
            symbolQuality.trades >= MIN_QUALITY_TRADES &&
            symbolQuality.winRate < MIN_QUALITY_WIN_RATE
          ) {
            continue
          }

          // Deduplication: no OPEN or PENDING order for this agent+symbol today
          try {
            const existingCount = await Order.countDocuments({
              agentId,
              symbol,
              todayKey,
              isHistorical: false,
              status: { $in: ['OPEN', 'PENDING'] },
            })
            if (existingCount > 0) {
              console.log(`[dailyRunner] DEDUP_SKIP ${agentId} ${symbol}: existing order for ${todayKey}`)
              continue
            }
          } catch (err) {
            console.warn(
              `[dailyRunner] Dedup query failed for ${agentId}/${symbol} (non-fatal):`,
              (err as Error).message
            )
          }

          // Earnings blackout: skip if earnings within next 7 calendar days
          if (hasEarningsInWindow(earningsMap, symbol, today, 7)) {
            console.log(`[dailyRunner] EARNINGS_SKIP ${agentId} ${symbol}`)
            continue
          }

          // Sector momentum filter: skip if sector 5d return < -3%
          const symbolSector = SECTOR_MAP[symbol] ?? 'OTHER'
          const sectorIndex = SECTOR_TO_INDEX[symbolSector]
          if (sectorIndex) {
            const return5d = getSector5dReturn(sectorCandles, sectorIndex, today)
            if (return5d !== null && return5d < -3) {
              console.log(
                `[dailyRunner] SECTOR_MOMENTUM_SKIP ${symbol}: ${sectorIndex} 5d=${return5d.toFixed(2)}%`
              )
              continue
            }
            // If return5d === null: skip filter — do not block entry on missing data (AC19)
          }

          // Correlation guard: max MAX_SECTOR_POSITIONS per sector
          const sectorCount = openOrders.filter(
            (o) => (SECTOR_MAP[o.symbol] ?? 'OTHER') === symbolSector
          ).length
          if (sectorCount >= MAX_SECTOR_POSITIONS) {
            console.log(`[dailyRunner] SECTOR_SKIP ${symbol}: already ${sectorCount} positions in ${symbolSector}`)
            continue
          }

          // Fetch last 300 candles for this symbol, oldest-first
          let candles: IBacktestCandle[]
          try {
            const raw = await BacktestCandle.find({
              symbol,
              interval: 'DAILY',
              date: { $lte: today },
            })
              .sort({ date: -1 })
              .limit(300)
              .lean()
            candles = (raw as IBacktestCandle[]).reverse() // oldest-first for signal detectors
          } catch (err) {
            console.warn(
              `[dailyRunner] Candle query failed for ${symbol} (non-fatal):`,
              (err as Error).message
            )
            continue
          }

          // Insufficient history — minimum 50 candles required
          if (candles.length < 50) continue

          // Run signal detector
          const tier = getSymbolTier(symbol)
          const signal = detector(candles, params, tier)
          if (!signal) continue

          totalSignals++
          console.log(
            `[dailyRunner] SIGNAL ${agentId} ${symbol}: entry=${signal.entryPrice?.toFixed(2)}, stop=${signal.stopLoss?.toFixed(2)}`
          )

          // ── Position sizing ─────────────────────────────────────────────
          // Use signal.entryPrice as the raw price. For live orders, this is
          // computed by the signal detector from the latest candle close.
          const rawEntry = signal.entryPrice ?? candles[candles.length - 1].close ?? 0
          if (rawEntry <= 0) continue

          const { effectiveEntryPrice, slippageApplied } = applySlippage(rawEntry, 'BUY', tier)
          const riskPerShare = effectiveEntryPrice - signal.stopLoss
          if (riskPerShare <= 0) continue

          const atr = computeATR(candles, 14)
          const atrPct =
            effectiveEntryPrice > 0 && !isNaN(atr) ? atr / effectiveEntryPrice : 0.005

          const basePct = (params['positionSizePct'] as number) ?? 0.1
          const volatilityScalar = Math.min(
            atrPct > 0 ? (0.005 / atrPct) * positionSizeMultiplier : 1.0,
            1.5
          )
          const finalPct = basePct * volatilityScalar
          const allocationAmount = Math.min(
            Math.max(CAPITAL_BASE * finalPct, 50_000),
            200_000
          )
          const agentShares = Math.floor(allocationAmount / effectiveEntryPrice)

          // Risk-based cap: max 1% of capital per trade
          const maxRiskCapital = CAPITAL_BASE * MAX_RISK_PER_TRADE
          const maxSharesByRisk = riskPerShare > 0 ? Math.floor(maxRiskCapital / riskPerShare) : 0

          // ATR-based cap: 1 day ATR move = 1% capital
          const atrBasedMaxShares = atr > 0
            ? Math.floor((MAX_RISK_PER_TRADE * CAPITAL_BASE) / atr)
            : agentShares

          let positionSizeShares = Math.min(maxSharesByRisk, agentShares, atrBasedMaxShares)
          if (positionSizeShares <= 0) continue

          // Gap-risk haircut: 0.5x for high-gap-risk symbols or sectors
          const gapScore = gapScores.get(symbol) ?? 0
          const isHighGapRisk = gapScore > 50 || HIGH_GAP_RISK_SECTORS.has(symbolSector)
          if (isHighGapRisk) {
            const original = positionSizeShares
            positionSizeShares = Math.floor(positionSizeShares * 0.5)
            console.log(
              `[dailyRunner] GAP_RISK_SIZE ${symbol}: score=${gapScore}, sector=${symbolSector}, shares ${original} -> ${positionSizeShares}`
            )
            if (positionSizeShares <= 0) continue
          }

          // Portfolio heat cap: max 6% total
          const tradeHeat = (riskPerShare * positionSizeShares) / CAPITAL_BASE
          if (currentHeat + tradeHeat > MAX_PORTFOLIO_HEAT) {
            console.log(
              `[dailyRunner] HEAT_SKIP ${agentId} ${symbol}: ` +
                `heat=${(currentHeat * 100).toFixed(2)}% + ${(tradeHeat * 100).toFixed(2)}% > ${(MAX_PORTFOLIO_HEAT * 100).toFixed(0)}%`
            )
            continue
          }

          // ATR-based dynamic targets (same formula as runner.ts)
          const atrTarget = !isNaN(atr) ? effectiveEntryPrice + atr * 3.0 : signal.target1
          const finalTarget1 = Math.max(signal.target1, atrTarget)
          const finalTarget2 = Math.max(
            signal.target2,
            effectiveEntryPrice + (effectiveEntryPrice - signal.stopLoss) * 4.0
          )

          const capitalAtRisk = positionSizeShares * riskPerShare

          // ── Create Order document ───────────────────────────────────────
          let orderId: string
          try {
            orderId = generateOrderId(agentId)
          } catch (err) {
            console.error(
              `[dailyRunner] generateOrderId failed for ${agentId} (skipping):`,
              (err as Error).message
            )
            continue
          }

          try {
            await Order.create({
              orderId,
              agentId,
              agentVersion: agent.version,
              symbol,
              exchange: 'NSE',
              setup: signal.setup,
              entryDate: new Date(),
              entryPrice: rawEntry,
              theoreticalEntryPrice: rawEntry,
              effectiveEntryPrice,
              slippageApplied,
              stopLoss: signal.stopLoss,
              target1: finalTarget1,
              target2: finalTarget2,
              positionSizePct: finalPct,
              positionSizeShares,
              capitalAtRisk,
              status: 'PENDING',
              isHistorical: false,
              dataSource: 'LIVE',
              marketAtEntry: {
                niftyBias: regime,
              },
            })

            totalOrders++
            currentHeat += tradeHeat

            // Update in-memory openOrders for subsequent heat/sector checks in this agent cycle
            openOrders.push({ symbol, capitalAtRisk })

            console.log(
              `[dailyRunner] ORDER_CREATED ${orderId} ${agentId} ${symbol}: ` +
                `entry=${effectiveEntryPrice.toFixed(2)}, stop=${signal.stopLoss.toFixed(2)}, ` +
                `T1=${finalTarget1.toFixed(2)}, T2=${finalTarget2.toFixed(2)}, ` +
                `shares=${positionSizeShares}, heat=${(currentHeat * 100).toFixed(2)}%, ` +
                `slip=${(slippageApplied * 10000).toFixed(1)}bps`
            )

            // ── Telegram notification ─────────────────────────────────────
            sendSignalAlert({
              symbol,
              agentId,
              orderId,
              entryPrice: rawEntry,
              effectiveEntryPrice,
              stopLoss: signal.stopLoss,
              target1: finalTarget1,
              target2: finalTarget2,
              positionSizeShares,
              capitalAtRisk,
              setup: signal.setup,
              regime,
            }).catch((err) => {
              console.warn('[dailyRunner] Telegram alert failed (non-fatal):', (err as Error).message)
            })
          } catch (err) {
            // MongoDB write failure: log and continue.
            // Do NOT auto-retry — risk of duplicate records (MASTER.md).
            const code = (err as { code?: number }).code
            if (code === 11000) {
              console.log(
                `[dailyRunner] DEDUP_SKIP ${agentId} ${symbol}: duplicate key for ${todayKey}`
              )
            } else {
              console.error(
                `[dailyRunner] Order.create failed for ${agentId}/${symbol}:`,
                (err as Error).message
              )
            }
          }
        } catch (symbolErr) {
          // Isolate per-symbol errors — one symbol must never stop other symbols
          console.error(
            `[dailyRunner] Unexpected error for ${agentId}/${symbol}:`,
            (symbolErr as Error).message
          )
        }
      }
    }

    // ── Step 10: Persist run summary ──────────────────────────────────────
    try {
      await DailyRunState.updateOne(
        { todayKey },
        {
          $set: {
            regimeDetected: regime,
            activeAgents: activeAgentIds,
            signalsCollected: totalSignals,
            ordersCreated: totalOrders,
          },
        }
      )
    } catch (err) {
      console.warn('[dailyRunner] DailyRunState final update failed (non-fatal):', (err as Error).message)
    }

    console.log(
      `[dailyRunner] Completed. regime=${regime}, activeAgents=${activeAgentIds.length}, ` +
        `signals=${totalSignals}, orders=${totalOrders}`
    )
  })
}
