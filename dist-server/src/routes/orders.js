import { Router } from 'express';
import { Order } from '../models/Order.js';
import { applySlippage, computePnl } from '../lib/slippage.js';
import { generateOrderId } from '../lib/orderId.js';
const router = Router();
// IMPORTANT: /stats/summary must be registered BEFORE /:orderId
// otherwise Express matches "stats" as an orderId parameter.
// GET performance stats across all orders
router.get('/stats/summary', async (req, res) => {
    try {
        const filter = {
            isHistorical: false,
            status: { $ne: 'OPEN' },
        };
        if (req.query.agentId)
            filter.agentId = req.query.agentId;
        const result = await Order.aggregate([
            { $match: filter },
            {
                $group: {
                    _id: null,
                    totalTrades: { $sum: 1 },
                    wins: { $sum: { $cond: [{ $gt: ['$pnlPct', 0] }, 1, 0] } },
                    losses: { $sum: { $cond: [{ $lt: ['$pnlPct', 0] }, 1, 0] } },
                    // MASTER.md: profitFactor = grossWins / |grossLosses| using MONETARY amounts.
                    // Summing pnlPct (percentages) across trades of different position sizes
                    // produces a meaningless number — always sum pnlAbsolute instead.
                    grossWins: {
                        $sum: { $cond: [{ $gt: ['$pnlAbsolute', 0] }, '$pnlAbsolute', 0] },
                    },
                    grossLosses: {
                        $sum: { $cond: [{ $lt: ['$pnlAbsolute', 0] }, '$pnlAbsolute', 0] },
                    },
                    avgPnlPct: { $avg: '$pnlPct' },
                    avgHoldingDays: { $avg: '$holdingDays' },
                },
            },
        ]);
        if (!result.length) {
            res.json({ totalTrades: 0 });
            return;
        }
        const stats = result[0];
        stats.winRate = stats.totalTrades
            ? stats.wins / stats.totalTrades
            : 0;
        // Profit factor: grossWins / Math.abs(grossLosses) — MASTER.md rule (monetary amounts).
        // Edge cases: both zero → 0; wins with no losses → Infinity.
        if (stats.grossWins === 0 && stats.grossLosses === 0) {
            stats.profitFactor = 0;
        }
        else if (stats.grossLosses === 0) {
            stats.profitFactor = Infinity;
        }
        else {
            stats.profitFactor = stats.grossWins / Math.abs(stats.grossLosses);
        }
        res.json(stats);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET orders with filters
router.get('/', async (req, res) => {
    try {
        // CRITICAL: always default isHistorical to false — never mix live and backtest
        const filter = { isHistorical: false };
        if (req.query.status)
            filter.status = req.query.status;
        if (req.query.agentId)
            filter.agentId = req.query.agentId;
        if (req.query.symbol)
            filter.symbol = req.query.symbol;
        const limit = parseInt(req.query.limit, 10) || 50;
        const orders = await Order.find(filter)
            .sort({ createdAt: -1 })
            .limit(limit);
        res.json({ orders, count: orders.length });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET single order
router.get('/:orderId', async (req, res) => {
    try {
        const order = await Order.findOne({ orderId: req.params.orderId });
        if (!order) {
            res.status(404).json({ error: 'Order not found' });
            return;
        }
        res.json(order);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST create order manually (for testing Phase 1 before AI is added)
router.post('/', async (req, res) => {
    try {
        const { agentId, symbol, setup, entryPrice, stopLoss, target1, target2, } = req.body;
        // Input validation — guard before any field access to avoid TypeError / NaN propagation
        if (!agentId || typeof agentId !== 'string' || agentId.trim() === '') {
            res.status(400).json({ error: 'agentId is required and must be a non-empty string' });
            return;
        }
        if (!symbol || typeof symbol !== 'string' || symbol.trim() === '') {
            res.status(400).json({ error: 'symbol is required and must be a non-empty string' });
            return;
        }
        if (entryPrice === undefined || entryPrice === null) {
            res.status(400).json({ error: 'entryPrice is required' });
            return;
        }
        const parsedEntryPrice = Number(entryPrice);
        if (!isFinite(parsedEntryPrice) || parsedEntryPrice <= 0) {
            res.status(400).json({ error: 'entryPrice must be a positive number' });
            return;
        }
        // MASTER.md: Always call applySlippage before creating an Order.
        // Use parsedEntryPrice (validated numeric) — not the raw req.body value.
        const { effectiveEntryPrice, slippageApplied } = applySlippage(parsedEntryPrice, 'BUY');
        const portfolioSize = parseInt(process.env.HYPOTHETICAL_CAPITAL || '', 10) || 1000000;
        const maxPositionPct = 0.05; // 5% per position
        const capitalForTrade = portfolioSize * maxPositionPct;
        const positionSizeShares = Math.floor(capitalForTrade / effectiveEntryPrice);
        const order = new Order({
            orderId: generateOrderId(agentId),
            agentId,
            symbol: symbol.toUpperCase(),
            setup,
            entryDate: new Date(),
            entryPrice: parsedEntryPrice,
            stopLoss,
            target1,
            target2,
            riskReward: target1 && stopLoss
                ? (target1 - parsedEntryPrice) / (parsedEntryPrice - stopLoss)
                : null,
            theoreticalEntryPrice: parsedEntryPrice,
            effectiveEntryPrice,
            slippageApplied,
            positionSizePct: maxPositionPct * 100,
            positionSizeShares,
            capitalAtRisk: positionSizeShares * (parsedEntryPrice - (stopLoss || 0)),
        });
        await order.save();
        res.status(201).json(order);
    }
    catch (err) {
        if (err.code === 11000) {
            res
                .status(409)
                .json({ error: 'Duplicate open order for this agent/symbol today' });
            return;
        }
        res.status(500).json({ error: err.message });
    }
});
// PATCH update order status (manual exit, etc.)
router.patch('/:orderId', async (req, res) => {
    try {
        const { status, exitPrice, exitReason } = req.body;
        const order = await Order.findOne({ orderId: req.params.orderId });
        if (!order) {
            res.status(404).json({ error: 'Order not found' });
            return;
        }
        if (status)
            order.status = status;
        if (exitPrice) {
            // MASTER.md: P&L must use effectiveEntryPrice — never fall back to raw entryPrice.
            // Guard here so corrupt/legacy documents don't silently write NaN P&L.
            if (!order.effectiveEntryPrice || order.effectiveEntryPrice <= 0) {
                res.status(400).json({
                    error: 'Cannot compute P&L: order is missing a valid effectiveEntryPrice',
                });
                return;
            }
            order.exitPrice = exitPrice;
            order.exitDate = new Date();
            order.exitReason = exitReason || 'Manual exit';
            order.holdingDays = Math.ceil((order.exitDate.getTime() - order.entryDate.getTime()) / 86400000);
            // MASTER.md: P&L uses effectiveEntryPrice, never raw entryPrice
            const { pnlPct } = computePnl(order.effectiveEntryPrice, exitPrice);
            order.pnlPct = pnlPct;
            order.pnlAbsolute =
                (pnlPct / 100) *
                    ((order.positionSizeShares || 0) * order.effectiveEntryPrice);
        }
        await order.save();
        res.json(order);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
export default router;
