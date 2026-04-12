/**
 * eodPriceCheckJob — 16:15 IST weekdays.
 *
 * Fetches current prices for all open orders via Groww, evaluates
 * stop loss and target levels, updates order status and P&L.
 * Idempotent: checks eodCheckDone in DailyRunState before running.
 *
 * Uses computePnl() from slippage.ts for exit slippage on closes.
 * Checks growwBreaker before each Groww call — stops processing if OPEN.
 * Always filters orders by isHistorical: false (MASTER.md rule).
 */
import cron from 'node-cron';
import dayjs from 'dayjs';
import { withLock } from '../lib/withLock.js';
import { growwBreaker } from '../lib/circuitBreaker.js';
import { computePnl } from '../lib/slippage.js';
import { Order } from '../models/Order.js';
import { DailyRunState } from '../models/DailyRunState.js';
import { growwFetch } from '../../server/groww.js';
export function registerEodPriceCheckJob() {
    cron.schedule('15 16 * * 1-5', async () => {
        await withLock('eodPriceCheckJob', async () => {
            const todayKey = dayjs().format('YYYY-MM-DD');
            // Idempotency check
            try {
                const existing = await DailyRunState.findOne({ todayKey });
                if (existing?.eodCheckDone) {
                    console.log('[eodPriceCheck] Already done for today — skipping');
                    return;
                }
            }
            catch (stateErr) {
                console.warn('[eodPriceCheck] DailyRunState check failed:', stateErr.message);
            }
            // Fetch open orders — always filter by isHistorical: false
            let openOrders;
            try {
                openOrders = await Order.find({
                    status: { $in: ['OPEN', 'TARGET1_HIT'] },
                    isHistorical: false,
                });
            }
            catch (dbErr) {
                console.error('[eodPriceCheck] Failed to fetch open orders:', dbErr.message);
                return;
            }
            if (openOrders.length === 0) {
                console.log('[eodPriceCheck] No open orders');
                try {
                    await DailyRunState.updateOne({ todayKey }, { $set: { eodCheckDone: true } }, { upsert: true });
                }
                catch (stateErr) {
                    console.warn('[eodPriceCheck] DailyRunState update failed:', stateErr.message);
                }
                return;
            }
            console.log(`[eodPriceCheck] Checking ${openOrders.length} open orders`);
            let processed = 0;
            let skipped = 0;
            for (const order of openOrders) {
                // Check circuit breaker before each Groww call
                if (!growwBreaker.check()) {
                    console.error('[eodPriceCheck] Circuit breaker OPEN — stopping');
                    skipped = openOrders.length - processed;
                    break;
                }
                try {
                    // Fetch current price via Groww quote
                    const tradingSymbol = order.symbol.replace(/\.(NS|BO)$/i, '');
                    const quoteData = await growwFetch('/v1/live-data/quote', {
                        trading_symbol: tradingSymbol,
                        exchange: order.exchange || 'NSE',
                        segment: 'CASH',
                    });
                    const currentPrice = quoteData['last_price'] ?? 0;
                    if (!currentPrice) {
                        processed++;
                        continue;
                    }
                    const dayChange = quoteData['day_change_perc'] ?? 0;
                    // Add price snapshot
                    order.priceSnapshots = order.priceSnapshots || [];
                    order.priceSnapshots.push({
                        date: new Date(),
                        price: currentPrice,
                        dayChange,
                        niftyChange: 0, // filled by market context if available
                    });
                    // Update MAE / MFE
                    const entryP = order.effectiveEntryPrice || order.entryPrice || 0;
                    if (entryP > 0 && order.priceSnapshots.length > 0) {
                        const excursions = order.priceSnapshots.map(s => ((s.price - entryP) / entryP) * 100);
                        order.maxAdverseExcursion = Math.min(...excursions);
                        order.maxFavorableExcursion = Math.max(...excursions);
                    }
                    // Evaluate stop loss
                    if (order.stopLoss && currentPrice <= order.stopLoss) {
                        const { pnlPct } = computePnl(entryP, currentPrice);
                        order.status = 'STOPPED_OUT';
                        order.exitDate = new Date();
                        order.exitPrice = currentPrice;
                        order.exitReason = 'Stop loss triggered';
                        order.pnlPct = pnlPct;
                        order.holdingDays = Math.ceil((Date.now() - new Date(order.entryDate).getTime()) / 86400000);
                        if (order.positionSizeShares && entryP) {
                            order.pnlAbsolute = (pnlPct / 100) * order.positionSizeShares * entryP;
                        }
                        // MongoDB write failures: log and return, do NOT auto-retry
                        try {
                            await order.save();
                        }
                        catch (saveErr) {
                            console.error(`[eodPriceCheck] save failed for ${order.symbol} (STOPPED_OUT):`, saveErr.message);
                        }
                        console.log(`[eodPriceCheck] STOPPED_OUT: ${order.symbol} at ${currentPrice} (${pnlPct.toFixed(2)}%)`);
                        processed++;
                        continue;
                    }
                    // Evaluate Target 1
                    if (order.target1 && currentPrice >= order.target1 && order.status === 'OPEN') {
                        order.status = 'TARGET1_HIT';
                        console.log(`[eodPriceCheck] TARGET1_HIT: ${order.symbol} at ${currentPrice}`);
                    }
                    // Evaluate Target 2
                    if (order.target2 && currentPrice >= order.target2 && order.status === 'TARGET1_HIT') {
                        const { pnlPct } = computePnl(entryP, currentPrice);
                        order.status = 'TARGET2_HIT';
                        order.exitDate = new Date();
                        order.exitPrice = currentPrice;
                        order.exitReason = 'Target 2 reached';
                        order.pnlPct = pnlPct;
                        order.holdingDays = Math.ceil((Date.now() - new Date(order.entryDate).getTime()) / 86400000);
                        if (order.positionSizeShares && entryP) {
                            order.pnlAbsolute = (pnlPct / 100) * order.positionSizeShares * entryP;
                        }
                        try {
                            await order.save();
                        }
                        catch (saveErr) {
                            console.error(`[eodPriceCheck] save failed for ${order.symbol} (TARGET2_HIT):`, saveErr.message);
                        }
                        console.log(`[eodPriceCheck] TARGET2_HIT: ${order.symbol} at ${currentPrice} (${pnlPct.toFixed(2)}%)`);
                        processed++;
                        continue;
                    }
                    try {
                        await order.save();
                    }
                    catch (saveErr) {
                        console.error(`[eodPriceCheck] save failed for ${order.symbol}:`, saveErr.message);
                    }
                    processed++;
                    // Rate limit: 100ms between Groww calls
                    await new Promise(r => setTimeout(r, 100));
                }
                catch (err) {
                    console.error(`[eodPriceCheck] Error on ${order.symbol}: ${err.message}`);
                    processed++;
                }
            }
            if (skipped > 0) {
                console.warn(`[eodPriceCheck] Skipped ${skipped} orders due to circuit breaker`);
            }
            try {
                await DailyRunState.updateOne({ todayKey }, { $set: { eodCheckDone: true } }, { upsert: true });
            }
            catch (stateErr) {
                console.warn('[eodPriceCheck] DailyRunState update failed:', stateErr.message);
            }
            console.log(`[eodPriceCheck] Done — processed ${processed}, skipped ${skipped}`);
        });
    }, { timezone: 'Asia/Kolkata' });
    console.log('[eodPriceCheckJob] Registered — 16:15 IST weekdays');
}
