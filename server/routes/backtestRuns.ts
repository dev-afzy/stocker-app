import { Router, Request, Response } from 'express';
import { BacktestRun } from '../models/BacktestRun.js';
import { Order } from '../models/Order.js';
import { Agent } from '../models/Agent.js';
import { runBacktestById } from '../backtest/runner.js';

const router = Router();

// ---------------------------------------------------------------------------
// Utility: default survivorship note
// ---------------------------------------------------------------------------
function generateSurvivorshipNote(): string {
  return (
    'Backtest results are subject to survivorship bias. Only stocks that existed ' +
    'and were liquid during the test period are included. Past performance does ' +
    'not guarantee future results.'
  );
}

// ---------------------------------------------------------------------------
// Utility: DB-backed runId generation
// Format: bt_{agentId}_{YYYYMMDD}_{sequence 3-padded}
// LEARNINGS.md [2026-04-04]: in-memory counters reset on restart — use DB max query.
// ---------------------------------------------------------------------------
async function generateRunId(agentId: string, dateStr: string): Promise<string> {
  const prefix = `bt_${agentId}_${dateStr}_`;

  // Find the highest existing sequence for this agent+date prefix
  const latest = await BacktestRun.findOne(
    { runId: { $regex: `^${prefix.replace(/_/g, '\\_')}` } },
    { runId: 1 },
    { sort: { runId: -1 } }
  ).lean();

  let nextSeq = 1;
  if (latest) {
    const parts = (latest as { runId: string }).runId.split('_');
    const lastPart = parts[parts.length - 1];
    const parsed = parseInt(lastPart, 10);
    if (!isNaN(parsed)) {
      nextSeq = parsed + 1;
    }
  }

  return `${prefix}${String(nextSeq).padStart(3, '0')}`;
}

// ---------------------------------------------------------------------------
// Utility: compute adjusted metrics from raw metrics + haircutPct
// Haircut formula (MASTER.md):
//   adjusted.winRate = raw.winRate * (1 - haircutPct / 100)
//   adjusted.profitFactor = recomputed from adjusted win rate + avgWinPct/avgLossPct
//   Other fields (maxDrawdown, sharpeRatio, avgHoldDays, avgRR) copied from raw unchanged
// ---------------------------------------------------------------------------
function computeAdjustedMetrics(
  raw: {
    winRate?: number;
    profitFactor?: number;
    maxDrawdown?: number;
    sharpeRatio?: number;
    avgHoldDays?: number;
    avgRR?: number;
    avgWinPct?: number;
    avgLossPct?: number;
  },
  haircutPct: number
): {
  winRate: number;
  profitFactor: number;
  maxDrawdown?: number;
  sharpeRatio?: number;
  avgHoldDays?: number;
  avgRR?: number;
} {
  const rawWinRate = raw.winRate ?? 0;
  const adjustedWinRate = rawWinRate * (1 - haircutPct / 100);

  // Recompute profitFactor from adjusted win/loss expectations (Option A from sprint contract)
  // profitFactor = (adjustedWinRate/100 * avgWinPct) / ((1 - adjustedWinRate/100) * avgLossPct)
  let adjustedProfitFactor = 0;
  const avgWin = raw.avgWinPct ?? 0;
  const avgLoss = raw.avgLossPct ?? 0;
  if (avgLoss > 0) {
    const winFraction = adjustedWinRate / 100;
    const lossFraction = 1 - winFraction;
    if (lossFraction > 0) {
      adjustedProfitFactor = (winFraction * avgWin) / (lossFraction * avgLoss);
    }
  }

  return {
    winRate: adjustedWinRate,
    profitFactor: adjustedProfitFactor,
    maxDrawdown: raw.maxDrawdown,
    sharpeRatio: raw.sharpeRatio,
    avgHoldDays: raw.avgHoldDays,
    avgRR: raw.avgRR,
  };
}

// ---------------------------------------------------------------------------
// GET /api/backtest-runs
// List all runs. Supports: ?agentId=, ?status=
// Sorted by completedAt descending. Adjusted metrics shown as primary.
// AC8
// ---------------------------------------------------------------------------
router.get('/', async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    if (req.query.agentId) filter.agentId = req.query.agentId;
    if (req.query.status) filter.status = req.query.status;

    const runs = await BacktestRun.find(filter).sort({ completedAt: -1 });
    res.json({ runs, count: runs.length });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// ---------------------------------------------------------------------------
// GET /api/backtest-runs/:runId
// Single run detail. Does NOT embed orders.
// AC9, AC13
// ---------------------------------------------------------------------------
router.get('/:runId', async (req: Request, res: Response) => {
  try {
    const run = await BacktestRun.findOne({ runId: req.params.runId });
    if (!run) {
      res.status(404).json({ error: 'BacktestRun not found' });
      return;
    }
    res.json(run);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// ---------------------------------------------------------------------------
// GET /api/backtest-runs/:runId/orders
// Orders for a run. Hardcodes isHistorical:true, dataSource:'BACKTEST'.
// Includes survivorshipNote from parent run in top-level response field.
// AC10, AC14
// ---------------------------------------------------------------------------
router.get('/:runId/orders', async (req: Request, res: Response) => {
  try {
    const run = await BacktestRun.findOne(
      { runId: req.params.runId },
      { survivorshipNote: 1 }
    ).lean();

    if (!run) {
      res.status(404).json({ error: 'BacktestRun not found' });
      return;
    }

    // AC14: hardcode isHistorical:true, dataSource:'BACKTEST' — never mix live and backtest
    const orders = await Order.find({
      backtestRunId: req.params.runId,
      isHistorical: true,
      dataSource: 'BACKTEST',
    }).sort({ entryDate: 1 });

    res.json({
      survivorshipNote: (run as { survivorshipNote: string }).survivorshipNote,
      orders,
      count: orders.length,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// ---------------------------------------------------------------------------
// POST /api/backtest-runs
// Create a new run in RUNNING status.
// Auto-populates agentVersion, agentParamsSnapshot from Agent document.
// Generates DB-backed runId. Auto-populates survivorshipNote if not provided.
// AC11
// ---------------------------------------------------------------------------
router.post('/', async (req: Request, res: Response) => {
  try {
    const { agentId, dateRange, description, survivorshipNote: callerNote } = req.body;

    if (!agentId || typeof agentId !== 'string' || agentId.trim() === '') {
      res.status(400).json({ error: 'agentId is required' });
      return;
    }
    if (!dateRange?.start || !dateRange?.end) {
      res.status(400).json({ error: 'dateRange.start and dateRange.end are required' });
      return;
    }

    // Fetch agent — return 404 if not found (not 500)
    const agent = await Agent.findOne({ agentId });
    if (!agent) {
      res.status(404).json({ error: `Agent '${agentId}' not found` });
      return;
    }

    // Generate date string for runId (YYYYMMDD based on today UTC)
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');

    const runId = await generateRunId(agentId, dateStr);

    // Build params snapshot from Mongoose Map — use .get() per MASTER.md pattern
    const paramsSnapshot: Record<string, unknown> = {};
    if (agent.strategy.params) {
      for (const [k, v] of agent.strategy.params.entries()) {
        paramsSnapshot[k] = v;
      }
    }

    const note: string =
      typeof callerNote === 'string' && callerNote.length >= 10
        ? callerNote
        : generateSurvivorshipNote();

    const run = new BacktestRun({
      runId,
      agentId,
      agentName: agent.name,
      agentVersion: agent.version,
      agentParamsSnapshot: paramsSnapshot,
      strategyDescriptionSnapshot: agent.strategy.description,
      dateRange: {
        start: new Date(dateRange.start),
        end: new Date(dateRange.end),
      },
      description,
      status: 'RUNNING',
      survivorshipNote: note,
      startedAt: new Date(),
    });

    await run.save();
    res.status(201).json(run);
  } catch (err) {
    const mongoErr = err as { code?: number; message?: string };
    if (mongoErr.code === 11000) {
      res.status(409).json({ error: 'A BacktestRun with this runId already exists' });
      return;
    }
    res.status(500).json({ error: (err as Error).message });
  }
});

// ---------------------------------------------------------------------------
// POST /api/backtest-runs/:runId/start
// Triggers the backtest runner asynchronously for an existing RUNNING run.
// Returns immediately with 202 { status: 'started', runId }.
// AC22
// ---------------------------------------------------------------------------
router.post('/:runId/start', async (req: Request<{ runId: string }>, res: Response) => {
  try {
    const runId: string = req.params.runId;
    const run = await BacktestRun.findOne({ runId });
    if (!run) {
      res.status(404).json({ error: `BacktestRun '${runId}' not found` });
      return;
    }
    if (run.status !== 'RUNNING') {
      res.status(400).json({
        error: `BacktestRun '${runId}' has status '${run.status}'. Only RUNNING runs can be started.`,
      });
      return;
    }

    // Return 202 immediately — run in background (AC22: don't await)
    res.status(202).json({ status: 'started', runId });

    // Fire and forget — errors are caught and written to the run document
    runBacktestById(runId).catch((err: unknown) => {
      console.error(`[backtest] run ${runId} failed:`, (err as Error).message);
      BacktestRun.updateOne(
        { runId },
        {
          $set: {
            status: 'FAILED',
            completedAt: new Date(),
          },
        }
      ).catch((dbErr: unknown) =>
        console.error(
          `[backtest] failed to mark run ${runId} as FAILED:`,
          (dbErr as Error).message
        )
      );
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// ---------------------------------------------------------------------------
// PATCH /api/backtest-runs/:runId/complete
// Transitions RUNNING → COMPLETED. Accepts raw metrics. Computes adjusted.
// AC12, AC3
// ---------------------------------------------------------------------------
router.patch('/:runId/complete', async (req: Request, res: Response) => {
  try {
    const run = await BacktestRun.findOne({ runId: req.params.runId });
    if (!run) {
      res.status(404).json({ error: 'BacktestRun not found' });
      return;
    }

    // Only allow transition from RUNNING
    if (run.status !== 'RUNNING') {
      res.status(400).json({
        error: `Cannot complete a run with status '${run.status}'. Only RUNNING runs can be completed.`,
      });
      return;
    }

    const { raw } = req.body;
    if (!raw || typeof raw !== 'object' || Object.keys(raw).length === 0) {
      res.status(400).json({ error: 'raw metrics payload is required and must not be empty' });
      return;
    }

    const haircutPct: number = run.metrics?.haircutPct ?? 40;
    const adjusted = computeAdjustedMetrics(raw, haircutPct);

    const completedAt = new Date();
    const durationMs = completedAt.getTime() - run.startedAt.getTime();

    run.status = 'COMPLETED';
    run.completedAt = completedAt;
    run.durationMs = durationMs;
    run.metrics = {
      raw,
      adjusted,
      haircutPct,
    };

    await run.save();
    res.json(run);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
