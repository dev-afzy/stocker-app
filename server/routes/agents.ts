import { Router, Request, Response } from 'express';
import { Agent } from '../models/Agent.js';
import { Order } from '../models/Order.js';

const router = Router();

// GET all agents (with optional status filter)
router.get('/', async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    if (req.query.status) filter.status = req.query.status;

    const agents = await Agent.find(filter).select(
      '-strategyHistory -strategy.learningNotes'
    );
    res.json({ agents, count: agents.length });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// GET single agent with full detail
router.get('/:agentId', async (req: Request, res: Response) => {
  try {
    const agent = await Agent.findOne({ agentId: req.params.agentId });
    if (!agent) {
      res.status(404).json({ error: 'Agent not found' });
      return;
    }
    res.json(agent);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// PATCH agent status (manual override)
router.patch('/:agentId/status', async (req: Request, res: Response) => {
  const { status, reason } = req.body;
  const allowed = ['ACTIVE', 'PROBATION', 'ELIMINATED', 'DORMANT'];
  if (!allowed.includes(status)) {
    res.status(400).json({ error: 'Invalid status' });
    return;
  }

  try {
    const update: Record<string, unknown> = { status };
    if (status === 'PROBATION') {
      update.probationReason = reason;
      update.probationStarted = new Date();
    }
    if (status === 'ELIMINATED') {
      update.eliminatedAt = new Date();
      update.eliminationReason = reason;
    }

    const agent = await Agent.findOneAndUpdate(
      { agentId: req.params.agentId },
      update,
      { new: true }
    );
    if (!agent) {
      res.status(404).json({ error: 'Agent not found' });
      return;
    }
    res.json(agent);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// GET agent performance summary
router.get('/:agentId/performance', async (req: Request, res: Response) => {
  try {
    const agent = await Agent.findOne({ agentId: req.params.agentId });
    if (!agent) {
      res.status(404).json({ error: 'Agent not found' });
      return;
    }

    // CRITICAL: always filter on isHistorical — never mix live and backtest
    const orders = await Order.find({
      agentId: req.params.agentId,
      isHistorical: false,
      status: { $ne: 'OPEN' },
    })
      .sort({ exitDate: -1 })
      .limit(50);

    res.json({
      agent: agent.performance,
      recentTrades: orders.map((o) => ({
        orderId: o.orderId,
        symbol: o.symbol,
        setup: o.setup,
        entryDate: o.entryDate,
        exitDate: o.exitDate,
        pnlPct: o.pnlPct,
        status: o.status,
        fitScore: o.fitScoreAtEntry,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
