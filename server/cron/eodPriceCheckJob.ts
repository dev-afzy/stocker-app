/**
 * eodPriceCheckJob — 16:15 IST weekdays.
 *
 * Evaluates all open live (non-backtest) positions against today's final
 * OHLCV candle from BacktestCandle and updates order status / P&L.
 *
 * Exit evaluation priorities (first match wins per order):
 *   1. Gap-down stop   — today's open <= stopLoss → exit at open
 *   2. Intraday stop   — today's low  <= stopLoss → exit at stopLoss
 *   3. Earnings exit   — earnings event within 5 calendar days
 *   4. 1R partial      — price reached 1R profit (50% exit, stop to breakeven)
 *   5. Target 1 hit    — high >= target1 (50% partial, stop to breakeven, stay open)
 *   6. Target 2 hit    — high >= target2 (full close)
 *   7. Rule A          — breakeven at +1.5R (move stop only, not an exit)
 *   8. ATR trailing stop — close < highestHigh − atrMultiplier×ATR(14)
 *   9. Rule C          — winner protect: maxRMultiple >= 2.0 and current R < 0.5
 *  10. Regime exit     — BEAR / HIGH_VOL and position is profitable
 *  11. Time stop       — hold >= timeStopDays and progress < 0.5R
 *  12. Max hold        — holdingDays >= agent.holdingDays.max
 *
 * MASTER.md: always filter orders with isHistorical: false.
 * MASTER.md: withLock wraps all job logic — lock name 'eodChecker'.
 * MASTER.md: DailyRunState.eodCheckDone checked for idempotency.
 * LEARNINGS.md: BacktestCandle dates normalised to midnight UTC.
 * LEARNINGS.md: MongoDB write failures → log and return, never auto-retry.
 * LEARNINGS.md: Mongoose pre-save hooks must NOT declare next parameter.
 */

import cron from 'node-cron'
import dayjs from 'dayjs'
import { withLock } from '../lib/withLock.js'
import { isMarketHoliday } from '../lib/marketHoliday.js'
import { applySlippage } from '../lib/slippage.js'
import { getSymbolTier } from '../lib/symbolTier.js'
import { sendTelegramMessage } from '../lib/telegram.js'
import { Order, IOrder } from '../models/Order.js'
import { DailyRunState } from '../models/DailyRunState.js'
import { BacktestCandle, IBacktestCandle } from '../models/BacktestCandle.js'
import { EarningsCalendar } from '../models/EarningsCalendar.js'
import { Agent } from '../models/Agent.js'
import {
  detectRegime,
} from '../backtest/regimeFilter.js'
import { computeATR } from '../backtest/signals/types.js'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Calendar-day count between two dates (absolute, not business days).
 */
function daysBetween(start: Date, end: Date): number {
  return Math.round(Math.abs(end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24))
}

/**
 * Returns true if any earnings event for this symbol falls within the next
 * windowCalDays calendar days from currentDate (inclusive of today).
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

// ---------------------------------------------------------------------------
// Exit notification helpers
// ---------------------------------------------------------------------------

async function sendExitNotification(
  order: IOrder,
  exitPrice: number,
  reason: string,
  holdingDays: number,
  pnlAbsolute: number,
  pnlPct: number
): Promise<void> {
  const fmt = (n: number): string =>
    n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

  const pnlSign = pnlAbsolute >= 0 ? '+' : ''
  const message = [
    `<b>EXIT — ${order.agentId}</b>`,
    `${order.symbol} — ${reason}`,
    `Exit: Rs ${fmt(exitPrice)} | Entry: Rs ${fmt(order.effectiveEntryPrice ?? order.entryPrice ?? 0)}`,
    `P&amp;L: ${pnlSign}Rs ${Math.round(pnlAbsolute).toLocaleString('en-IN')} (${pnlSign}${pnlPct.toFixed(2)}%)`,
    `Hold: ${holdingDays} day${holdingDays !== 1 ? 's' : ''}`,
  ].join('\n')

  await sendTelegramMessage(message)
}

async function sendPartialExitNotification(
  order: IOrder,
  partialExitPrice: number,
  newStopLoss: number,
  remainingShares: number
): Promise<void> {
  const fmt = (n: number): string =>
    n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

  const message = [
    `<b>T1 HIT (50% exit) — ${order.agentId}</b>`,
    `${order.symbol} — target 1 reached`,
    `Partial exit: Rs ${fmt(partialExitPrice)}`,
    `Stop moved to breakeven: Rs ${fmt(newStopLoss)}`,
    `Remaining: ${remainingShares} share${remainingShares !== 1 ? 's' : ''}`,
  ].join('\n')

  await sendTelegramMessage(message)
}

// ---------------------------------------------------------------------------
// Core evaluation logic
// ---------------------------------------------------------------------------

export async function runEodCheck(): Promise<void> {
  const todayKey = dayjs().format('YYYY-MM-DD')
  // midnight UTC normalisation — LEARNINGS.md requirement for BacktestCandle queries
  const today = new Date(todayKey + 'T00:00:00Z')

  console.log(`[eodChecker] Starting EOD check for ${todayKey}`)

  // Step 1: Market holiday check
  if (isMarketHoliday(new Date())) {
    console.log('[eodChecker] Market holiday — skipping')
    return
  }

  await withLock('eodChecker', async () => {
    // Step 2: Idempotency check
    try {
      const existing = await DailyRunState.findOne({ todayKey })
      if (existing?.eodCheckDone) {
        console.log('[eodChecker] Already done for today — skipping')
        return
      }
    } catch (stateErr) {
      console.warn('[eodChecker] DailyRunState check failed:', (stateErr as Error).message)
    }

    // Step 3: Fetch all live open orders
    let openOrders: IOrder[]
    try {
      openOrders = await Order.find({
        isHistorical: false,
        status: { $in: ['OPEN', 'TARGET1_HIT'] },
      })
    } catch (dbErr) {
      console.error('[eodChecker] Failed to fetch open orders:', (dbErr as Error).message)
      return
    }

    if (openOrders.length === 0) {
      console.log('[eodChecker] No open live orders — marking done')
      try {
        await DailyRunState.updateOne(
          { todayKey },
          { $set: { eodCheckDone: true } },
          { upsert: true }
        )
      } catch (stateErr) {
        console.warn('[eodChecker] DailyRunState update failed:', (stateErr as Error).message)
      }
      return
    }

    console.log(`[eodChecker] Evaluating ${openOrders.length} open live orders`)

    // Step 4: Get today's OHLCV candles for all symbols in one batch query
    const symbols = [...new Set(openOrders.map((o) => o.symbol))]
    const candleMap = new Map<string, IBacktestCandle>()
    try {
      const candles = await BacktestCandle.find({
        symbol: { $in: symbols },
        interval: 'DAILY',
        date: today,
      }).lean()

      for (const c of candles) {
        candleMap.set((c as IBacktestCandle).symbol, c as IBacktestCandle)
      }
      console.log(`[eodChecker] Loaded candles for ${candleMap.size}/${symbols.length} symbols`)
    } catch (candleErr) {
      console.error('[eodChecker] BacktestCandle batch fetch failed:', (candleErr as Error).message)
      // Continue — per-order missing-candle warnings will be emitted below
    }

    // Step 5: Load earnings map for the next 14 days
    const earningsMap = new Map<string, Date[]>()
    try {
      const futureBuffer = new Date(today.getTime() + 14 * 86_400_000)
      const earningsEvents = await EarningsCalendar.find({
        eventType: { $in: ['RESULTS', 'BOARD_MEETING'] },
        eventDate: { $gte: today, $lte: futureBuffer },
        symbol: { $in: symbols },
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
      console.log(`[eodChecker] Loaded earnings events for ${earningsMap.size} symbols`)
    } catch (earningsErr) {
      console.warn('[eodChecker] EarningsCalendar load failed (non-fatal):', (earningsErr as Error).message)
    }

    // Step 6: Load today's regime for regime-exit rule
    let regime: string = 'BULL'
    try {
      const raw = await BacktestCandle.find({
        symbol: 'NIFTY',
        interval: 'DAILY',
        date: { $lte: today },
      })
        .sort({ date: -1 })
        .limit(250)
        .lean()
      const niftyCandles = (raw as IBacktestCandle[]).reverse()
      if (niftyCandles.length > 0) {
        regime = detectRegime(niftyCandles, today)
      }
    } catch (regimeErr) {
      console.warn('[eodChecker] Regime detection failed (non-fatal):', (regimeErr as Error).message)
    }

    // Step 7: Cache agent params to avoid N+1 queries
    const agentIds = [...new Set(openOrders.map((o) => o.agentId))]
    type AgentParams = {
      atrTrailMultiplier?: number
      minHoldDays?: number
      usePartialExit?: boolean
      holdingDaysMax?: number
      agentId: string
    }
    const agentParamsCache = new Map<string, AgentParams>()

    try {
      const agents = await Agent.find({ agentId: { $in: agentIds } })
      for (const agent of agents) {
        const params: AgentParams = { agentId: agent.agentId }
        const paramsMap = agent.strategy.params as unknown as Map<string, unknown>
        if (paramsMap) {
          params.atrTrailMultiplier = paramsMap.get('atrTrailMultiplier') as number | undefined
          params.minHoldDays = (paramsMap.get('minHoldDays') as number | undefined) ?? 0
          params.usePartialExit = (paramsMap.get('usePartialExit') as boolean | undefined) !== false
        }
        params.holdingDaysMax = agent.holdingDays?.max ?? 30
        agentParamsCache.set(agent.agentId, params)
      }
      console.log(`[eodChecker] Loaded agent params for ${agentParamsCache.size} agents`)
    } catch (agentErr) {
      console.warn('[eodChecker] Agent param load failed (non-fatal):', (agentErr as Error).message)
    }

    // Step 8: Evaluate each open order
    let processed = 0
    let skipped = 0

    for (const order of openOrders) {
      try {
        // Get today's candle — skip order with warning if missing
        const candle = candleMap.get(order.symbol)
        if (!candle) {
          console.warn(
            `[eodChecker] No candle for ${order.symbol} on ${todayKey} — skipping order ${order.orderId}`
          )
          skipped++
          continue
        }

        const effectiveEntry = order.effectiveEntryPrice ?? order.entryPrice ?? 0
        if (effectiveEntry <= 0) {
          console.warn(`[eodChecker] No effectiveEntryPrice on order ${order.orderId} — skipping`)
          skipped++
          continue
        }

        const stopLoss = order.stopLoss ?? 0
        const target1 = order.target1 ?? Infinity
        const target2 = order.target2 ?? Infinity
        const holdingDays = daysBetween(new Date(order.entryDate), today)
        const tier = getSymbolTier(order.symbol)

        const agentParams = agentParamsCache.get(order.agentId) ?? {
          agentId: order.agentId,
          atrTrailMultiplier: undefined,
          minHoldDays: 0,
          usePartialExit: true,
          holdingDaysMax: 30,
        }

        const candleOpen = candle.open ?? 0
        const candleHigh = candle.high ?? 0
        const candleLow = candle.low ?? 0
        const candleClose = candle.close ?? 0

        // ─── Rule A: Move stop to breakeven at +1.5R (always active) ─────
        const originalStopLoss = order.stopLoss ?? 0
        const riskPerShare = effectiveEntry - originalStopLoss
        if (riskPerShare > 0 && stopLoss < effectiveEntry && candleClose > 0) {
          const currentRMultiple = (candleClose - effectiveEntry) / riskPerShare
          if (currentRMultiple >= 1.5 && order.stopLoss != null) {
            order.stopLoss = effectiveEntry
          }
        }

        // Update maxRMultiple tracker (Rule C)
        if (riskPerShare > 0 && candleClose > 0) {
          const currentR = (candleClose - effectiveEntry) / riskPerShare
          const prevMaxR = order.maxRMultiple ?? 0
          if (currentR > prevMaxR) {
            order.maxRMultiple = currentR
          }
        }

        // Update highestHighSinceEntry
        const prevHighest = order.highestHighSinceEntry ?? effectiveEntry
        const newHighest = Math.max(prevHighest, candleHigh)
        order.highestHighSinceEntry = newHighest

        // Update MAE / MFE from price snapshots
        const snaps = order.priceSnapshots ?? []
        if (effectiveEntry > 0 && snaps.length > 0) {
          const excursions = snaps.map((s) => ((s.price - effectiveEntry) / effectiveEntry) * 100)
          order.maxAdverseExcursion = Math.min(...excursions)
          order.maxFavorableExcursion = Math.max(...excursions)
        }

        let exited = false

        // ─── Priority 1: Gap-down stop ────────────────────────────────────
        if (stopLoss > 0 && candleOpen <= stopLoss) {
          // Exit at actual open (gap fills stop — no further slippage adjustment)
          // In runner.ts: exitRaw = candleOpen * 0.999; we replicate that
          const rawExitPrice = candleOpen * 0.999
          const exitPrice = rawExitPrice // gap already filled worse; no additional slip

          const pnlPct = ((exitPrice - effectiveEntry) / effectiveEntry) * 100
          const pnlAbsolute = (exitPrice - effectiveEntry) * (order.positionSizeShares ?? 0)

          order.status = 'STOPPED_OUT'
          order.exitDate = today
          order.exitPrice = exitPrice
          order.exitReason = 'GAP_DOWN_STOP'
          order.pnlPct = pnlPct
          order.pnlAbsolute = pnlAbsolute
          order.holdingDays = holdingDays

          console.log(
            `[eodChecker] GAP_DOWN_STOP ${order.symbol} ${order.orderId}: open=${candleOpen}, stop=${stopLoss}, exit=${exitPrice.toFixed(2)}, pnl=${pnlPct.toFixed(2)}%`
          )

          try {
            await order.save()
          } catch (saveErr) {
            console.error(
              `[eodChecker] save failed ${order.orderId} (GAP_DOWN_STOP):`,
              (saveErr as Error).message
            )
          }

          sendExitNotification(order, exitPrice, 'GAP_DOWN_STOP', holdingDays, pnlAbsolute, pnlPct)
            .catch((e) => console.warn('[eodChecker] Telegram failed (non-fatal):', (e as Error).message))

          processed++
          exited = true
          continue
        }

        // ─── Priority 2: Intraday stop hit ────────────────────────────────
        if (stopLoss > 0 && candleLow <= stopLoss) {
          const { effectiveEntryPrice: exitPrice } = applySlippage(stopLoss, 'SELL', tier)

          const pnlPct = ((exitPrice - effectiveEntry) / effectiveEntry) * 100
          const pnlAbsolute = (exitPrice - effectiveEntry) * (order.positionSizeShares ?? 0)

          order.status = 'STOPPED_OUT'
          order.exitDate = today
          order.exitPrice = exitPrice
          order.exitReason = 'STOPPED_OUT'
          order.pnlPct = pnlPct
          order.pnlAbsolute = pnlAbsolute
          order.holdingDays = holdingDays

          console.log(
            `[eodChecker] STOPPED_OUT ${order.symbol} ${order.orderId}: low=${candleLow}, stop=${stopLoss}, exit=${exitPrice.toFixed(2)}, pnl=${pnlPct.toFixed(2)}%`
          )

          try {
            await order.save()
          } catch (saveErr) {
            console.error(
              `[eodChecker] save failed ${order.orderId} (STOPPED_OUT):`,
              (saveErr as Error).message
            )
          }

          sendExitNotification(order, exitPrice, 'STOPPED_OUT', holdingDays, pnlAbsolute, pnlPct)
            .catch((e) => console.warn('[eodChecker] Telegram failed (non-fatal):', (e as Error).message))

          processed++
          exited = true
          continue
        }

        // ─── Priority 3: Earnings exit ────────────────────────────────────
        if (hasEarningsInWindow(earningsMap, order.symbol, today, 5)) {
          const { effectiveEntryPrice: exitPrice } = applySlippage(candleClose, 'SELL', tier)

          const pnlPct = ((exitPrice - effectiveEntry) / effectiveEntry) * 100
          const pnlAbsolute = (exitPrice - effectiveEntry) * (order.positionSizeShares ?? 0)

          order.status = 'MANUAL_EXIT'
          order.exitDate = today
          order.exitPrice = exitPrice
          order.exitReason = 'EARNINGS_EXIT'
          order.pnlPct = pnlPct
          order.pnlAbsolute = pnlAbsolute
          order.holdingDays = holdingDays

          console.log(
            `[eodChecker] EARNINGS_EXIT ${order.symbol} ${order.orderId}: pnl=${pnlPct.toFixed(2)}%`
          )

          try {
            await order.save()
          } catch (saveErr) {
            console.error(
              `[eodChecker] save failed ${order.orderId} (EARNINGS_EXIT):`,
              (saveErr as Error).message
            )
          }

          sendExitNotification(order, exitPrice, 'EARNINGS_EXIT', holdingDays, pnlAbsolute, pnlPct)
            .catch((e) => console.warn('[eodChecker] Telegram failed (non-fatal):', (e as Error).message))

          processed++
          exited = true
          continue
        }

        const minHoldDays = agentParams.minHoldDays ?? 0

        if (holdingDays >= minHoldDays) {
          // ─── Priority 4: 1R partial exit ──────────────────────────────
          const usePartialExit = agentParams.usePartialExit !== false
          if (!order.partialExitDone && usePartialExit && riskPerShare > 0) {
            const oneRLevel = effectiveEntry + riskPerShare
            if (candleClose >= oneRLevel) {
              const { effectiveEntryPrice: partialPrice } = applySlippage(oneRLevel, 'SELL', tier)
              const partialShares = Math.floor((order.positionSizeShares ?? 0) * 0.5)
              const remainingShares = (order.positionSizeShares ?? 0) - partialShares
              const newStop = effectiveEntry // move to breakeven

              order.partialExits = order.partialExits ?? []
              order.partialExits.push({
                date: today,
                price: partialPrice,
                pctOfPosition: 50,
                reason: 'PARTIAL_1R',
              })
              order.partialExitDone = true
              order.stopLoss = newStop

              console.log(
                `[eodChecker] PARTIAL_1R ${order.symbol} ${order.orderId}: ` +
                `partialPrice=${partialPrice.toFixed(2)}, stop moved to breakeven=${newStop.toFixed(2)}`
              )

              try {
                await order.save()
              } catch (saveErr) {
                console.error(
                  `[eodChecker] save failed ${order.orderId} (PARTIAL_1R):`,
                  (saveErr as Error).message
                )
              }

              sendPartialExitNotification(order, partialPrice, newStop, remainingShares)
                .catch((e) => console.warn('[eodChecker] Telegram failed (non-fatal):', (e as Error).message))

              processed++
              exited = true
              continue
            }
          }

          // ─── Priority 5: Target 1 hit (partial, stay open) ────────────
          if (!order.partialExitDone && order.status === 'OPEN' && candleHigh >= target1) {
            const { effectiveEntryPrice: t1Price } = applySlippage(target1, 'SELL', tier)
            const partialShares = Math.floor((order.positionSizeShares ?? 0) * 0.5)
            const remainingShares = (order.positionSizeShares ?? 0) - partialShares
            const newStop = effectiveEntry // move to breakeven

            order.status = 'TARGET1_HIT'
            order.partialExits = order.partialExits ?? []
            order.partialExits.push({
              date: today,
              price: t1Price,
              pctOfPosition: 50,
              reason: 'TARGET1_HIT',
            })
            order.stopLoss = newStop
            // partialExitDone stays false for TARGET1_HIT path — only PARTIAL_1R sets it

            console.log(
              `[eodChecker] TARGET1_HIT ${order.symbol} ${order.orderId}: ` +
              `t1Price=${t1Price.toFixed(2)}, stop moved to breakeven=${newStop.toFixed(2)}`
            )

            try {
              await order.save()
            } catch (saveErr) {
              console.error(
                `[eodChecker] save failed ${order.orderId} (TARGET1_HIT):`,
                (saveErr as Error).message
              )
            }

            sendPartialExitNotification(order, t1Price, newStop, remainingShares)
              .catch((e) => console.warn('[eodChecker] Telegram failed (non-fatal):', (e as Error).message))

            processed++
            exited = true
            continue
          }

          // ─── Priority 6: Target 2 hit (full close) ────────────────────
          if (
            (order.status === 'TARGET1_HIT' || order.partialExitDone) &&
            candleHigh >= target2
          ) {
            const { effectiveEntryPrice: exitPrice } = applySlippage(target2, 'SELL', tier)

            // P&L accounts for partial exit if one occurred
            let pnlAbsolute: number
            if ((order.partialExits ?? []).length > 0) {
              const partialPrice = order.partialExits![0].price
              const totalShares = order.positionSizeShares ?? 0
              const firstHalfPnl = (partialPrice - effectiveEntry) * totalShares * 0.5
              const secondHalfPnl = (exitPrice - effectiveEntry) * totalShares * 0.5
              pnlAbsolute = firstHalfPnl + secondHalfPnl
            } else {
              pnlAbsolute = (exitPrice - effectiveEntry) * (order.positionSizeShares ?? 0)
            }
            const tradeAmount = (order.positionSizeShares ?? 0) * effectiveEntry
            const pnlPct = tradeAmount > 0 ? (pnlAbsolute / tradeAmount) * 100 : 0

            order.status = 'TARGET2_HIT'
            order.exitDate = today
            order.exitPrice = exitPrice
            order.exitReason = 'TARGET2_HIT'
            order.pnlPct = pnlPct
            order.pnlAbsolute = pnlAbsolute
            order.holdingDays = holdingDays

            console.log(
              `[eodChecker] TARGET2_HIT ${order.symbol} ${order.orderId}: exit=${exitPrice.toFixed(2)}, pnl=${pnlPct.toFixed(2)}%`
            )

            try {
              await order.save()
            } catch (saveErr) {
              console.error(
                `[eodChecker] save failed ${order.orderId} (TARGET2_HIT):`,
                (saveErr as Error).message
              )
            }

            sendExitNotification(order, exitPrice, 'TARGET2_HIT', holdingDays, pnlAbsolute, pnlPct)
              .catch((e) => console.warn('[eodChecker] Telegram failed (non-fatal):', (e as Error).message))

            processed++
            exited = true
            continue
          }

          // ─── Priority 7: ATR trailing stop ────────────────────────────
          // Only when agent has atrTrailMultiplier set AND partial exit not yet done.
          if (agentParams.atrTrailMultiplier != null && !order.partialExitDone) {
            // Fetch last 20 candles for this symbol for ATR(14) computation
            try {
              const historicalRaw = await BacktestCandle.find({
                symbol: order.symbol,
                interval: 'DAILY',
                date: { $lte: today },
              })
                .sort({ date: -1 })
                .limit(20)
                .lean()

              const historical = (historicalRaw as IBacktestCandle[]).reverse() // oldest-first

              if (historical.length >= 15) {
                const atr14 = computeATR(historical, 14)
                if (!isNaN(atr14) && atr14 > 0) {
                  const rawAtrLevel = newHighest - agentParams.atrTrailMultiplier * atr14
                  // Floor ATR trail at hard stop — can only tighten, never go below stop
                  const atrTrailLevel = Math.max(rawAtrLevel, order.stopLoss ?? 0)

                  if (candleClose < atrTrailLevel) {
                    const { effectiveEntryPrice: exitPrice } = applySlippage(atrTrailLevel, 'SELL', tier)

                    const pnlPct = ((exitPrice - effectiveEntry) / effectiveEntry) * 100
                    const pnlAbsolute = (exitPrice - effectiveEntry) * (order.positionSizeShares ?? 0)

                    order.status = 'MANUAL_EXIT'
                    order.exitDate = today
                    order.exitPrice = exitPrice
                    order.exitReason = 'ATR_TRAILING_STOP'
                    order.pnlPct = pnlPct
                    order.pnlAbsolute = pnlAbsolute
                    order.holdingDays = holdingDays

                    console.log(
                      `[eodChecker] ATR_TRAILING_STOP ${order.symbol} ${order.orderId}: ` +
                      `close=${candleClose}, trail=${atrTrailLevel.toFixed(2)}, exit=${exitPrice.toFixed(2)}, pnl=${pnlPct.toFixed(2)}%`
                    )

                    try {
                      await order.save()
                    } catch (saveErr) {
                      console.error(
                        `[eodChecker] save failed ${order.orderId} (ATR_TRAILING_STOP):`,
                        (saveErr as Error).message
                      )
                    }

                    sendExitNotification(order, exitPrice, 'ATR_TRAILING_STOP', holdingDays, pnlAbsolute, pnlPct)
                      .catch((e) => console.warn('[eodChecker] Telegram failed (non-fatal):', (e as Error).message))

                    processed++
                    exited = true
                    continue
                  }
                }
              }
            } catch (atrErr) {
              console.warn(
                `[eodChecker] ATR fetch failed for ${order.symbol} (non-fatal):`,
                (atrErr as Error).message
              )
            }
          }

          // ─── Rule C: Winner protection ────────────────────────────────
          // Not applied to agent_01_vcp (VCP needs big multi-week winners).
          const maxRMultiple = order.maxRMultiple ?? 0
          if (
            order.agentId !== 'agent_01_vcp' &&
            maxRMultiple >= 2.0 &&
            riskPerShare > 0 &&
            candleClose > 0
          ) {
            const currentR = (candleClose - effectiveEntry) / riskPerShare
            if (currentR < 0.5) {
              const { effectiveEntryPrice: exitPrice } = applySlippage(candleClose, 'SELL', tier)

              const pnlPct = ((exitPrice - effectiveEntry) / effectiveEntry) * 100
              const pnlAbsolute = (exitPrice - effectiveEntry) * (order.positionSizeShares ?? 0)

              order.status = 'MANUAL_EXIT'
              order.exitDate = today
              order.exitPrice = exitPrice
              order.exitReason = 'WINNER_PROTECT'
              order.pnlPct = pnlPct
              order.pnlAbsolute = pnlAbsolute
              order.holdingDays = holdingDays

              console.log(
                `[eodChecker] WINNER_PROTECT ${order.symbol} ${order.orderId}: maxR=${maxRMultiple.toFixed(2)}, currentR=${((candleClose - effectiveEntry) / riskPerShare).toFixed(2)}, exit=${exitPrice.toFixed(2)}`
              )

              try {
                await order.save()
              } catch (saveErr) {
                console.error(
                  `[eodChecker] save failed ${order.orderId} (WINNER_PROTECT):`,
                  (saveErr as Error).message
                )
              }

              sendExitNotification(order, exitPrice, 'WINNER_PROTECT', holdingDays, pnlAbsolute, pnlPct)
                .catch((e) => console.warn('[eodChecker] Telegram failed (non-fatal):', (e as Error).message))

              processed++
              exited = true
              continue
            }
          }

          // ─── Rule D: Regime deterioration exit ────────────────────────
          if ((regime === 'BEAR' || regime === 'HIGH_VOL') && riskPerShare > 0 && candleClose > effectiveEntry) {
            const { effectiveEntryPrice: exitPrice } = applySlippage(candleClose, 'SELL', tier)

            const pnlPct = ((exitPrice - effectiveEntry) / effectiveEntry) * 100
            const pnlAbsolute = (exitPrice - effectiveEntry) * (order.positionSizeShares ?? 0)

            order.status = 'MANUAL_EXIT'
            order.exitDate = today
            order.exitPrice = exitPrice
            order.exitReason = 'REGIME_EXIT'
            order.pnlPct = pnlPct
            order.pnlAbsolute = pnlAbsolute
            order.holdingDays = holdingDays

            console.log(
              `[eodChecker] REGIME_EXIT ${order.symbol} ${order.orderId}: regime=${regime}, exit=${exitPrice.toFixed(2)}, pnl=${pnlPct.toFixed(2)}%`
            )

            try {
              await order.save()
            } catch (saveErr) {
              console.error(
                `[eodChecker] save failed ${order.orderId} (REGIME_EXIT):`,
                (saveErr as Error).message
              )
            }

            sendExitNotification(order, exitPrice, 'REGIME_EXIT', holdingDays, pnlAbsolute, pnlPct)
              .catch((e) => console.warn('[eodChecker] Telegram failed (non-fatal):', (e as Error).message))

            processed++
            exited = true
            continue
          }

          // ─── Rule B: Time stop ────────────────────────────────────────
          // VCP and TrendRider are exempt (handled by ATR trail / holdingDays.max).
          const timeStopDays =
            order.agentId === 'agent_01_vcp' || order.agentId === 'agent_03_trend_rider'
              ? Infinity
              : 8

          if (
            holdingDays >= timeStopDays &&
            riskPerShare > 0 &&
            originalStopLoss < effectiveEntry &&
            candleClose > 0
          ) {
            const progressR = (candleClose - effectiveEntry) / (effectiveEntry - originalStopLoss)
            if (progressR < 0.5) {
              const { effectiveEntryPrice: exitPrice } = applySlippage(candleClose, 'SELL', tier)

              const pnlPct = ((exitPrice - effectiveEntry) / effectiveEntry) * 100
              const pnlAbsolute = (exitPrice - effectiveEntry) * (order.positionSizeShares ?? 0)

              order.status = 'MANUAL_EXIT'
              order.exitDate = today
              order.exitPrice = exitPrice
              order.exitReason = 'TIME_STOP'
              order.pnlPct = pnlPct
              order.pnlAbsolute = pnlAbsolute
              order.holdingDays = holdingDays

              console.log(
                `[eodChecker] TIME_STOP ${order.symbol} ${order.orderId}: holdDays=${holdingDays}, progressR=${progressR.toFixed(2)}, exit=${exitPrice.toFixed(2)}`
              )

              try {
                await order.save()
              } catch (saveErr) {
                console.error(
                  `[eodChecker] save failed ${order.orderId} (TIME_STOP):`,
                  (saveErr as Error).message
                )
              }

              sendExitNotification(order, exitPrice, 'TIME_STOP', holdingDays, pnlAbsolute, pnlPct)
                .catch((e) => console.warn('[eodChecker] Telegram failed (non-fatal):', (e as Error).message))

              processed++
              exited = true
              continue
            }
          }

          // ─── Max holding period ───────────────────────────────────────
          const maxHoldDays = agentParams.holdingDaysMax ?? 30
          if (holdingDays >= maxHoldDays) {
            const { effectiveEntryPrice: exitPrice } = applySlippage(candleClose, 'SELL', tier)

            const pnlPct = ((exitPrice - effectiveEntry) / effectiveEntry) * 100
            const pnlAbsolute = (exitPrice - effectiveEntry) * (order.positionSizeShares ?? 0)

            order.status = 'MANUAL_EXIT'
            order.exitDate = today
            order.exitPrice = exitPrice
            order.exitReason = 'EXPIRED'
            order.pnlPct = pnlPct
            order.pnlAbsolute = pnlAbsolute
            order.holdingDays = holdingDays

            console.log(
              `[eodChecker] EXPIRED ${order.symbol} ${order.orderId}: holdDays=${holdingDays} >= max=${maxHoldDays}, exit=${exitPrice.toFixed(2)}`
            )

            try {
              await order.save()
            } catch (saveErr) {
              console.error(
                `[eodChecker] save failed ${order.orderId} (EXPIRED):`,
                (saveErr as Error).message
              )
            }

            sendExitNotification(order, exitPrice, 'EXPIRED', holdingDays, pnlAbsolute, pnlPct)
              .catch((e) => console.warn('[eodChecker] Telegram failed (non-fatal):', (e as Error).message))

            processed++
            exited = true
            continue
          }
        }

        // No exit triggered — persist updated state (highestHighSinceEntry, maxRMultiple, stopLoss moves)
        if (!exited) {
          try {
            await order.save()
          } catch (saveErr) {
            console.error(
              `[eodChecker] save failed ${order.orderId} (state update):`,
              (saveErr as Error).message
            )
          }
          processed++
        }
      } catch (orderErr) {
        // Isolate per-order errors — one order failure must never stop others
        console.error(
          `[eodChecker] Unexpected error on order ${order.orderId} / ${order.symbol}:`,
          (orderErr as Error).message
        )
        skipped++
      }
    }

    // Step 9: Mark eodCheckDone in DailyRunState
    try {
      await DailyRunState.updateOne(
        { todayKey },
        { $set: { eodCheckDone: true } },
        { upsert: true }
      )
    } catch (stateErr) {
      console.warn('[eodChecker] DailyRunState update failed:', (stateErr as Error).message)
    }

    console.log(`[eodChecker] Done — processed ${processed}, skipped ${skipped}`)
  })
}

// ---------------------------------------------------------------------------
// Cron registration
// ---------------------------------------------------------------------------

export function registerEodCheckerJob(): void {
  cron.schedule('15 16 * * 1-5', async () => {
    try {
      await runEodCheck()
    } catch (err) {
      // withLock already logs; catch here to prevent unhandled promise rejection
      console.error('[eodCheckerJob] Unhandled error in runEodCheck:', (err as Error).message)
    }
  }, { timezone: 'Asia/Kolkata' })

  console.log('[eodCheckerJob] Registered — 16:15 IST weekdays')
}

