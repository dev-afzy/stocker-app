/**
 * Market context routes.
 *
 * GET /api/market-context/today   — returns today's MarketContextHistory or 404
 * GET /api/market-context/history?days=7 — returns last N days sorted by todayKey desc
 */
import { Router } from 'express';
import dayjs from 'dayjs';
import { MarketContextHistory } from '../models/MarketContextHistory.js';
const router = Router();
router.get('/today', async (_req, res) => {
    try {
        const todayKey = dayjs().format('YYYY-MM-DD');
        const doc = await MarketContextHistory.findOne({ todayKey });
        if (!doc) {
            res.status(404).json({ error: 'No market context for today' });
            return;
        }
        res.json(doc);
    }
    catch (err) {
        console.error('[marketContext] GET /today error:', err.message);
        res.status(500).json({ error: 'Internal server error' });
    }
});
router.get('/history', async (req, res) => {
    try {
        const rawDays = parseInt(String(req.query['days'] ?? '7'), 10);
        const days = Math.min(Math.max(isNaN(rawDays) ? 7 : rawDays, 1), 30);
        const docs = await MarketContextHistory.find({})
            .sort({ todayKey: -1 })
            .limit(days);
        res.json(docs);
    }
    catch (err) {
        console.error('[marketContext] GET /history error:', err.message);
        res.status(500).json({ error: 'Internal server error' });
    }
});
export default router;
