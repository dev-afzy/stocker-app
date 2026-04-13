# Phase 5 — Dashboard
## Agent Leaderboard, Individual Agent Pages, Post-Mortem Feed, Performance Analytics

> **Prerequisite:** Phase 4 complete. At least a few closed trades with post-mortems.  
> **Estimated time:** 2–3 weeks  
> **Goal:** A real command centre — not just a trade list. Regime visibility, agent health at a glance, post-mortem feed, and P&L analytics.

---

## What Gets Built

```
React Pages:
├── /agents                    → Agent Command Centre (today's regime + active agents)
├── /agents/leaderboard        → Ranked by profit factor with regime breakdown
├── /agents/:agentId           → Individual agent deep-dive
├── /orders                    → All trades with filters
├── /orders/:orderId           → Single trade detail + post-mortem
├── /analytics                 → System-level P&L, regime performance, fit score validation
└── /postmortems               → Daily post-mortem feed

New API Endpoints:
├── GET /api/dashboard/today        → Regime + active agents + open positions
├── GET /api/dashboard/leaderboard  → Ranked agents
├── GET /api/analytics/regime       → Performance by regime
├── GET /api/analytics/fitscore     → Fit score validation
└── GET /api/synthesis/history      → Weekly review history
```

---

## Step 5.1 — Dashboard API Endpoints

**File: `src/routes/dashboard.js`**

```javascript
const express = require('express');
const router = express.Router();
const Agent = require('../models/Agent');
const Order = require('../models/Order');
const MarketContextHistory = require('../models/MarketContextHistory');
const SynthesisReview = require('../models/SynthesisReview');

/**
 * GET /api/dashboard/today
 * Today's regime, active agents, open positions summary
 */
router.get('/today', async (req, res) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const [marketContext, openOrders, latestSynthesis, agents] = await Promise.all([
      MarketContextHistory.findOne({ date: { $gte: today } }).sort({ date: -1 }),
      Order.find({ status: 'OPEN', isHistorical: false }),
      SynthesisReview.findOne({ reviewType: 'DAILY' }).sort({ reviewDate: -1 }),
      Agent.find({}).select('agentId name status performance marketRegime'),
    ]);

    const openByAgent = {};
    for (const order of openOrders) {
      if (!openByAgent[order.agentId]) openByAgent[order.agentId] = [];
      openByAgent[order.agentId].push({
        orderId: order.orderId,
        symbol: order.symbol,
        setup: order.setup,
        entryPrice: order.effectiveEntryPrice,
        entryDate: order.entryDate,
        target1: order.target1,
        stopLoss: order.stopLoss,
        riskReward: order.riskReward,
      });
    }

    res.json({
      regime: marketContext?.regime || 'UNKNOWN',
      regimeConfidence: marketContext?.regimeConfidence,
      niftyPrice: marketContext?.niftyPrice,
      niftyChange1D: marketContext?.niftyChange1D,
      vix: marketContext?.vix,
      fiiActivity: marketContext?.fiiActivity,
      leadingSector: marketContext?.leadingSector,
      marketFetchedAt: marketContext?.date,
      openPositionsCount: openOrders.length,
      openByAgent,
      activeAgentIds: latestSynthesis?.marketRegime?.activeAgents || [],
      dormantAgentIds: latestSynthesis?.marketRegime?.dormantAgents || [],
      todaySynthesisNote: latestSynthesis?.marketRegime?.reasoning,
      agents: agents.map(a => ({
        agentId: a.agentId,
        name: a.name,
        status: a.status,
        regime: a.marketRegime,
        trades: a.performance.totalTrades,
        profitFactor: a.performance.profitFactor,
        winRate: a.performance.winRate,
        openCount: (openByAgent[a.agentId] || []).length,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/dashboard/leaderboard
 * Agents ranked by profit factor with performance breakdown
 */
router.get('/leaderboard', async (req, res) => {
  try {
    const agents = await Agent.find({}).sort({ 'performance.profitFactor': -1 });

    const leaderboard = agents.map((a, idx) => ({
      rank: idx + 1,
      agentId: a.agentId,
      name: a.name,
      status: a.status,
      regime: a.marketRegime,
      version: a.version,
      totalTrades: a.performance.totalTrades,
      wins: a.performance.wins,
      losses: a.performance.losses,
      winRate: a.performance.winRate,
      profitFactor: a.performance.profitFactor,
      avgWinPct: a.performance.avgWinPct,
      avgLossPct: a.performance.avgLossPct,
      avgHoldingDays: a.performance.avgHoldingDays,
      maxDrawdown: a.performance.maxDrawdown,
      byRegime: a.performance.byRegime,
      backtestReliability: a.backtestReliability,
    }));

    res.json({ leaderboard });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/analytics/regime
 * Performance breakdown by regime
 */
router.get('/analytics/regime', async (req, res) => {
  try {
    const result = await Order.aggregate([
      { $match: { isHistorical: false, status: { $ne: 'OPEN' }, pnlPct: { $ne: null } } },
      {
        $group: {
          _id: '$marketAtEntry.niftyBias',
          totalTrades: { $sum: 1 },
          wins: { $sum: { $cond: [{ $gt: ['$pnlPct', 0] }, 1, 0] } },
          avgPnl: { $avg: '$pnlPct' },
          grossGain: { $sum: { $cond: [{ $gt: ['$pnlPct', 0] }, '$pnlPct', 0] } },
          grossLoss: { $sum: { $cond: [{ $lt: ['$pnlPct', 0] }, '$pnlPct', 0] } },
        },
      },
    ]);

    const formatted = result.map(r => ({
      regime: r._id || 'UNKNOWN',
      totalTrades: r.totalTrades,
      winRate: r.totalTrades ? r.wins / r.totalTrades : 0,
      avgPnl: r.avgPnl,
      profitFactor: r.grossLoss !== 0 ? Math.abs(r.grossGain / r.grossLoss) : r.grossGain > 0 ? 999 : 0,
    }));

    res.json({ regimePerformance: formatted });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/analytics/fitscore
 * Validate whether fit score actually predicts outcomes
 */
router.get('/analytics/fitscore', async (req, res) => {
  try {
    const result = await Order.aggregate([
      { $match: { isHistorical: false, status: { $ne: 'OPEN' }, fitScoreAtEntry: { $ne: null } } },
      {
        $bucket: {
          groupBy: '$fitScoreAtEntry',
          boundaries: [0, 50, 60, 70, 80, 90, 101],
          default: 'unknown',
          output: {
            trades: { $sum: 1 },
            wins: { $sum: { $cond: [{ $gt: ['$pnlPct', 0] }, 1, 0] } },
            avgPnl: { $avg: '$pnlPct' },
          },
        },
      },
    ]);

    res.json({
      fitScoreValidation: result.map(r => ({
        scoreRange: r._id === 0 ? '0–49' : r._id === 50 ? '50–59' : r._id === 60 ? '60–69' : r._id === 70 ? '70–79' : r._id === 80 ? '80–89' : '90–100',
        trades: r.trades,
        winRate: r.trades ? r.wins / r.trades : 0,
        avgPnl: r.avgPnl,
      })),
      insight: 'If the fit score system is working, win rate should increase monotonically with score range.',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
```

**Register in `app.js`:**
```javascript
const dashboardRoutes = require('./routes/dashboard');
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/analytics', dashboardRoutes); // same router handles both
```

---

## Step 5.2 — React: Agent Command Centre

**File: `src/client/pages/AgentCommandCentre.jsx`**

```jsx
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';

const REGIME_COLOURS = {
  BULLISH:      { bg: 'bg-green-100',  text: 'text-green-800',  border: 'border-green-300' },
  BEARISH:      { bg: 'bg-red-100',    text: 'text-red-800',    border: 'border-red-300' },
  VOLATILE:     { bg: 'bg-yellow-100', text: 'text-yellow-800', border: 'border-yellow-300' },
  TRANSITIONING:{ bg: 'bg-orange-100', text: 'text-orange-800', border: 'border-orange-300' },
  UNKNOWN:      { bg: 'bg-gray-100',   text: 'text-gray-700',   border: 'border-gray-300' },
};

const STATUS_COLOURS = {
  ACTIVE:     'bg-green-100 text-green-800',
  PROBATION:  'bg-yellow-100 text-yellow-800',
  ELIMINATED: 'bg-red-100 text-red-800',
  DORMANT:    'bg-gray-100 text-gray-600',
};

export default function AgentCommandCentre() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/dashboard/today')
      .then(r => r.json())
      .then(d => { setData(d); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  if (loading) return <div className="p-8 text-gray-500">Loading...</div>;
  if (!data) return <div className="p-8 text-red-500">Failed to load dashboard</div>;

  const regime = data.regime || 'UNKNOWN';
  const rc = REGIME_COLOURS[regime] || REGIME_COLOURS.UNKNOWN;

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">

      {/* === REGIME BANNER === */}
      <div className={`rounded-xl border-2 p-5 ${rc.bg} ${rc.border}`}>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-gray-500">Today's Market Regime</p>
            <h1 className={`text-3xl font-bold mt-1 ${rc.text}`}>{regime}</h1>
            {data.regimeConfidence && (
              <p className="text-sm mt-1 text-gray-600">
                {(data.regimeConfidence * 100).toFixed(0)}% confidence
              </p>
            )}
            {data.todaySynthesisNote && (
              <p className="text-sm mt-2 text-gray-700 italic max-w-2xl">
                "{data.todaySynthesisNote}"
              </p>
            )}
          </div>
          <div className="text-right">
            <p className="text-sm text-gray-500">Nifty 50</p>
            <p className="text-2xl font-bold">
              {data.niftyPrice ? `₹${data.niftyPrice.toLocaleString()}` : '—'}
            </p>
            {data.niftyChange1D !== undefined && (
              <p className={`text-sm font-medium ${data.niftyChange1D >= 0 ? 'text-green-700' : 'text-red-700'}`}>
                {data.niftyChange1D >= 0 ? '+' : ''}{data.niftyChange1D?.toFixed(2)}%
              </p>
            )}
          </div>
        </div>

        {/* Market stats row */}
        <div className="grid grid-cols-4 gap-4 mt-4">
          <Stat label="VIX" value={data.vix?.toFixed(1) || '—'} />
          <Stat label="FII" value={data.fiiActivity || '—'} />
          <Stat label="Leading Sector" value={data.leadingSector || '—'} />
          <Stat label="Open Positions" value={data.openPositionsCount} />
        </div>
      </div>

      {/* === AGENT GRID === */}
      <div>
        <h2 className="text-xl font-bold mb-3">Agent Roster</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {(data.agents || []).map(agent => {
            const isActive = data.activeAgentIds?.includes(agent.agentId);
            const isDormant = data.dormantAgentIds?.includes(agent.agentId);
            const openTrades = data.openByAgent?.[agent.agentId] || [];

            return (
              <Link
                key={agent.agentId}
                to={`/agents/${agent.agentId}`}
                className="block border rounded-lg p-4 hover:shadow-md transition-shadow bg-white"
              >
                <div className="flex justify-between items-start">
                  <div>
                    <p className="font-semibold text-gray-900">{agent.name}</p>
                    <p className="text-xs text-gray-500">{agent.regime} specialist</p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span className={`px-2 py-0.5 rounded text-xs font-medium ${STATUS_COLOURS[agent.status]}`}>
                      {agent.status}
                    </span>
                    {isActive && (
                      <span className="px-2 py-0.5 rounded text-xs bg-blue-100 text-blue-800">
                        ACTIVE TODAY
                      </span>
                    )}
                    {isDormant && !isActive && (
                      <span className="px-2 py-0.5 rounded text-xs bg-gray-100 text-gray-500">
                        DORMANT
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 mt-3 text-center">
                  <div>
                    <p className="text-lg font-bold text-gray-900">
                      {agent.profitFactor ? agent.profitFactor.toFixed(2) : '—'}
                    </p>
                    <p className="text-xs text-gray-500">P.Factor</p>
                  </div>
                  <div>
                    <p className="text-lg font-bold text-gray-900">
                      {agent.winRate ? `${(agent.winRate * 100).toFixed(0)}%` : '—'}
                    </p>
                    <p className="text-xs text-gray-500">Win Rate</p>
                  </div>
                  <div>
                    <p className="text-lg font-bold text-gray-900">{agent.trades}</p>
                    <p className="text-xs text-gray-500">Trades</p>
                  </div>
                </div>

                {openTrades.length > 0 && (
                  <div className="mt-2 pt-2 border-t">
                    <p className="text-xs text-blue-700 font-medium">
                      {openTrades.length} open: {openTrades.map(t => t.symbol).join(', ')}
                    </p>
                  </div>
                )}
              </Link>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="text-center">
      <p className="text-sm font-semibold">{value}</p>
      <p className="text-xs text-gray-500">{label}</p>
    </div>
  );
}
```

---

## Step 5.3 — React: Agent Leaderboard

**File: `src/client/pages/AgentLeaderboard.jsx`**

```jsx
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';

export default function AgentLeaderboard() {
  const [data, setData] = useState([]);

  useEffect(() => {
    fetch('/api/dashboard/leaderboard')
      .then(r => r.json())
      .then(d => setData(d.leaderboard || []));
  }, []);

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <h1 className="text-2xl font-bold mb-4">Agent Leaderboard</h1>
      <p className="text-sm text-gray-500 mb-4">
        Ranked by Profit Factor. Minimum 25 trades for meaningful evaluation.
      </p>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-gray-500">
              <th className="pb-2 pr-4">#</th>
              <th className="pb-2 pr-4">Agent</th>
              <th className="pb-2 pr-4">Status</th>
              <th className="pb-2 pr-4">Trades</th>
              <th className="pb-2 pr-4 text-right">Win Rate</th>
              <th className="pb-2 pr-4 text-right">Profit Factor</th>
              <th className="pb-2 pr-4 text-right">Avg Win</th>
              <th className="pb-2 pr-4 text-right">Avg Loss</th>
              <th className="pb-2 pr-4 text-right">Avg Hold</th>
            </tr>
          </thead>
          <tbody>
            {data.map(agent => (
              <tr key={agent.agentId} className="border-b hover:bg-gray-50">
                <td className="py-3 pr-4 text-gray-400">#{agent.rank}</td>
                <td className="py-3 pr-4">
                  <Link to={`/agents/${agent.agentId}`} className="font-medium text-blue-700 hover:underline">
                    {agent.name}
                  </Link>
                  <p className="text-xs text-gray-400">{agent.regime} · v{agent.version}</p>
                </td>
                <td className="py-3 pr-4">
                  <StatusBadge status={agent.status} />
                </td>
                <td className="py-3 pr-4">
                  <span>{agent.totalTrades}</span>
                  {agent.totalTrades < 25 && (
                    <span className="ml-1 text-xs text-yellow-600">(early)</span>
                  )}
                </td>
                <td className="py-3 pr-4 text-right">
                  {agent.winRate ? `${(agent.winRate * 100).toFixed(1)}%` : '—'}
                </td>
                <td className={`py-3 pr-4 text-right font-bold ${
                  agent.profitFactor >= 1.5 ? 'text-green-700' :
                  agent.profitFactor >= 1.0 ? 'text-gray-900' : 'text-red-600'
                }`}>
                  {agent.profitFactor ? agent.profitFactor.toFixed(2) : '—'}
                </td>
                <td className="py-3 pr-4 text-right text-green-700">
                  {agent.avgWinPct ? `+${agent.avgWinPct.toFixed(1)}%` : '—'}
                </td>
                <td className="py-3 pr-4 text-right text-red-600">
                  {agent.avgLossPct ? `${agent.avgLossPct.toFixed(1)}%` : '—'}
                </td>
                <td className="py-3 pr-4 text-right text-gray-500">
                  {agent.avgHoldingDays ? `${agent.avgHoldingDays.toFixed(1)}d` : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-4 p-3 bg-gray-50 rounded text-xs text-gray-500">
        <strong>Reading this table:</strong> Profit Factor = total gross gain ÷ total gross loss.
        Target: &gt;1.5 after 50 trades. Below 1.0 after 40 trades = probation risk.
        Trades below 25 are shown for reference only — not statistically reliable.
      </div>
    </div>
  );
}

function StatusBadge({ status }) {
  const colours = {
    ACTIVE: 'bg-green-100 text-green-800',
    PROBATION: 'bg-yellow-100 text-yellow-800',
    ELIMINATED: 'bg-red-100 text-red-800',
    DORMANT: 'bg-gray-100 text-gray-500',
  };
  return (
    <span className={`px-2 py-0.5 rounded text-xs ${colours[status] || ''}`}>{status}</span>
  );
}
```

---

## Step 5.4 — React: Individual Agent Deep-Dive

**File: `src/client/pages/AgentDetailPage.jsx`**

```jsx
import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { Link } from 'react-router-dom';

export default function AgentDetailPage() {
  const { agentId } = useParams();
  const [agent, setAgent] = useState(null);
  const [performance, setPerformance] = useState(null);

  useEffect(() => {
    Promise.all([
      fetch(`/api/agents/${agentId}`).then(r => r.json()),
      fetch(`/api/agents/${agentId}/performance`).then(r => r.json()),
    ]).then(([a, p]) => {
      setAgent(a);
      setPerformance(p);
    });
  }, [agentId]);

  if (!agent) return <div className="p-8 text-gray-500">Loading...</div>;

  const perf = agent.performance;

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">

      {/* === HEADER === */}
      <div className="flex justify-between items-start">
        <div>
          <h1 className="text-2xl font-bold">{agent.name}</h1>
          <p className="text-sm text-gray-500">{agent.agentId} · v{agent.version} · {agent.marketRegime} specialist</p>
        </div>
        <StatusBadge status={agent.status} large />
      </div>

      {/* === PERFORMANCE STATS === */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard label="Profit Factor" value={perf.profitFactor?.toFixed(2) || '—'} highlight={perf.profitFactor >= 1.5} warning={perf.profitFactor < 1.0} />
        <StatCard label="Win Rate" value={perf.winRate ? `${(perf.winRate * 100).toFixed(1)}%` : '—'} />
        <StatCard label="Total Trades" value={perf.totalTrades} note={perf.totalTrades < 25 ? 'Early — unreliable' : null} />
        <StatCard label="Avg Holding" value={perf.avgHoldingDays ? `${perf.avgHoldingDays.toFixed(1)} days` : '—'} />
        <StatCard label="Avg Win" value={perf.avgWinPct ? `+${perf.avgWinPct.toFixed(2)}%` : '—'} positive />
        <StatCard label="Avg Loss" value={perf.avgLossPct ? `${perf.avgLossPct.toFixed(2)}%` : '—'} negative />
        <StatCard label="Max Drawdown" value={perf.maxDrawdown ? `${perf.maxDrawdown.toFixed(2)}%` : '—'} />
        <StatCard label="Max Consec. Losses" value={perf.maxConsecutiveLosses || 0} />
      </div>

      {/* === PERFORMANCE BY REGIME === */}
      {perf.byRegime && (
        <div>
          <h2 className="font-semibold mb-2">Performance by Regime</h2>
          <div className="grid grid-cols-3 gap-4">
            {['BULLISH', 'BEARISH', 'VOLATILE'].map(r => {
              const d = perf.byRegime[r] || {};
              return (
                <div key={r} className="border rounded p-3">
                  <p className="font-medium text-sm">{r}</p>
                  <p className="text-xs text-gray-500 mt-1">{d.trades || 0} trades</p>
                  <p className="text-sm mt-1">WR: {d.winRate ? `${(d.winRate * 100).toFixed(0)}%` : '—'} | PF: {d.profitFactor?.toFixed(2) || '—'}</p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* === STRATEGY === */}
      <div>
        <h2 className="font-semibold mb-2">Strategy</h2>
        <div className="bg-gray-50 rounded p-4 text-sm text-gray-700 whitespace-pre-line">
          {agent.strategy?.description}
        </div>
      </div>

      {/* === LEARNING NOTES === */}
      {agent.strategy?.learningNotes?.length > 0 && (
        <div>
          <h2 className="font-semibold mb-2">
            Learning Notes
            <span className="ml-2 text-xs text-gray-400 font-normal">
              ({agent.strategy.learningNotes.length}/10 slots used)
            </span>
          </h2>
          <ol className="space-y-2">
            {agent.strategy.learningNotes.map((note, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-gray-400 text-sm mt-0.5">{i + 1}.</span>
                <span className="text-sm text-gray-700">{note}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* === CONSTITUTION === */}
      <div>
        <h2 className="font-semibold mb-2">Core Identity (Immutable)</h2>
        <p className="text-sm text-gray-700 italic">{agent.constitution?.coreIdentity}</p>
        <ul className="mt-2 space-y-1">
          {(agent.constitution?.inviolableRules || []).map((rule, i) => (
            <li key={i} className="text-sm text-red-700">🔒 {rule}</li>
          ))}
        </ul>
      </div>

      {/* === RECENT TRADES === */}
      {performance?.recentTrades && (
        <div>
          <h2 className="font-semibold mb-2">Recent Trades</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-gray-500 text-xs">
                  <th className="pb-2 pr-3">Symbol</th>
                  <th className="pb-2 pr-3">Setup</th>
                  <th className="pb-2 pr-3">Entry</th>
                  <th className="pb-2 pr-3">Exit</th>
                  <th className="pb-2 pr-3">Status</th>
                  <th className="pb-2 pr-3 text-right">P&L</th>
                  <th className="pb-2 pr-3 text-right">Fit Score</th>
                </tr>
              </thead>
              <tbody>
                {performance.recentTrades.map(trade => (
                  <tr key={trade.orderId} className="border-b hover:bg-gray-50">
                    <td className="py-2 pr-3">
                      <Link to={`/orders/${trade.orderId}`} className="text-blue-700 hover:underline font-medium">
                        {trade.symbol}
                      </Link>
                    </td>
                    <td className="py-2 pr-3 text-gray-500 text-xs">{trade.setup}</td>
                    <td className="py-2 pr-3 text-gray-500 text-xs">
                      {trade.entryDate ? new Date(trade.entryDate).toLocaleDateString('en-IN') : '—'}
                    </td>
                    <td className="py-2 pr-3 text-gray-500 text-xs">
                      {trade.exitDate ? new Date(trade.exitDate).toLocaleDateString('en-IN') : 'Open'}
                    </td>
                    <td className="py-2 pr-3">
                      <span className={`text-xs px-1.5 py-0.5 rounded ${
                        trade.status === 'STOPPED_OUT' ? 'bg-red-100 text-red-700' :
                        trade.status === 'TARGET2_HIT' ? 'bg-green-100 text-green-700' :
                        trade.status === 'TARGET1_HIT' ? 'bg-blue-100 text-blue-700' :
                        'bg-gray-100 text-gray-600'
                      }`}>{trade.status}</span>
                    </td>
                    <td className={`py-2 pr-3 text-right font-medium ${
                      trade.pnlPct > 0 ? 'text-green-700' : trade.pnlPct < 0 ? 'text-red-600' : 'text-gray-500'
                    }`}>
                      {trade.pnlPct != null ? `${trade.pnlPct > 0 ? '+' : ''}${trade.pnlPct.toFixed(2)}%` : '—'}
                    </td>
                    <td className="py-2 pr-3 text-right text-gray-500">
                      {trade.fitScore || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, note, highlight, warning, positive, negative }) {
  return (
    <div className="border rounded p-3">
      <p className={`text-lg font-bold ${
        highlight ? 'text-green-700' : warning ? 'text-red-600' :
        positive ? 'text-green-700' : negative ? 'text-red-600' : 'text-gray-900'
      }`}>{value}</p>
      <p className="text-xs text-gray-500 mt-0.5">{label}</p>
      {note && <p className="text-xs text-yellow-600 mt-0.5">{note}</p>}
    </div>
  );
}

function StatusBadge({ status, large }) {
  const colours = {
    ACTIVE: 'bg-green-100 text-green-800',
    PROBATION: 'bg-yellow-100 text-yellow-800',
    ELIMINATED: 'bg-red-100 text-red-800',
    DORMANT: 'bg-gray-100 text-gray-500',
  };
  return (
    <span className={`px-3 py-1 rounded ${large ? 'text-sm' : 'text-xs'} font-medium ${colours[status] || ''}`}>
      {status}
    </span>
  );
}
```

---

## Step 5.5 — React: Post-Mortem Feed

**File: `src/client/pages/PostMortemFeed.jsx`**

```jsx
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';

export default function PostMortemFeed() {
  const [orders, setOrders] = useState([]);
  const [filter, setFilter] = useState('ALL');

  useEffect(() => {
    const q = filter !== 'ALL' ? `?agentId=${filter}` : '';
    fetch(`/api/orders${q}&limit=30`)
      .then(r => r.json())
      .then(d => {
        const withMortems = (d.orders || []).filter(o => o.postMortem?.generatedAt);
        setOrders(withMortems);
      });
  }, [filter]);

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <h1 className="text-2xl font-bold mb-2">Post-Mortem Feed</h1>
      <p className="text-sm text-gray-500 mb-4">
        Opus-generated trade analysis. Every closed trade gets one.
      </p>

      <div className="space-y-4">
        {orders.length === 0 && (
          <p className="text-gray-400 text-sm py-8 text-center">No post-mortems yet</p>
        )}
        {orders.map(order => (
          <PostMortemCard key={order.orderId} order={order} />
        ))}
      </div>
    </div>
  );
}

function PostMortemCard({ order }) {
  const [expanded, setExpanded] = useState(false);
  const m = order.postMortem;

  const resultColour = order.pnlPct > 0 ? 'border-green-400' : order.pnlPct < 0 ? 'border-red-400' : 'border-gray-300';

  return (
    <div className={`border-l-4 ${resultColour} bg-white border border-l-4 rounded-lg p-4`}>
      <div className="flex justify-between items-start">
        <div>
          <div className="flex items-center gap-2">
            <Link to={`/orders/${order.orderId}`} className="font-bold text-gray-900 hover:underline">
              {order.symbol}
            </Link>
            <span className="text-xs text-gray-500">{order.setup}</span>
            <span className={`text-xs font-medium ${order.pnlPct > 0 ? 'text-green-700' : 'text-red-600'}`}>
              {order.pnlPct > 0 ? '+' : ''}{order.pnlPct?.toFixed(2)}%
            </span>
          </div>
          <p className="text-xs text-gray-500 mt-0.5">
            {order.agentName} · {order.holdingDays}d hold ·{' '}
            {new Date(order.exitDate).toLocaleDateString('en-IN')}
          </p>
        </div>
        <button
          onClick={() => setExpanded(!expanded)}
          className="text-xs text-blue-600 hover:underline"
        >
          {expanded ? 'Collapse' : 'Read analysis'}
        </button>
      </div>

      {/* Summary always visible */}
      <p className="text-sm text-gray-700 mt-2">{m.whatWentRight || m.whatWentWrong}</p>

      {/* Expanded view */}
      {expanded && (
        <div className="mt-3 space-y-3 border-t pt-3">
          {m.whatWentRight && (
            <Section label="✅ What Went Right" text={m.whatWentRight} />
          )}
          {m.whatWentWrong && (
            <Section label="❌ What Went Wrong" text={m.whatWentWrong} />
          )}
          {m.whatWasLucky && (
            <Section label="🎲 What Was Lucky" text={m.whatWasLucky} />
          )}
          {m.strategyLearning && (
            <Section label="📚 Strategy Learning" text={m.strategyLearning} highlight />
          )}
          {m.paramSuggestion?.param && (
            <div className="bg-blue-50 rounded p-2 text-xs">
              <strong>Param suggestion:</strong> {m.paramSuggestion.param}:
              {m.paramSuggestion.currentValue} → {m.paramSuggestion.suggestedValue}
              <br />{m.paramSuggestion.reasoning}
            </div>
          )}
          {m.fitScoreRelevance && (
            <Section label="🎯 Fit Score Relevance" text={m.fitScoreRelevance} />
          )}
        </div>
      )}
    </div>
  );
}

function Section({ label, text, highlight }) {
  return (
    <div className={highlight ? 'bg-yellow-50 rounded p-2' : ''}>
      <p className="text-xs font-semibold text-gray-500">{label}</p>
      <p className="text-sm text-gray-700 mt-0.5">{text}</p>
    </div>
  );
}
```

---

## Step 5.6 — React: System Analytics

**File: `src/client/pages/AnalyticsPage.jsx`**

```jsx
import { useState, useEffect } from 'react';

export default function AnalyticsPage() {
  const [regimeData, setRegimeData] = useState([]);
  const [fitScoreData, setFitScoreData] = useState([]);

  useEffect(() => {
    Promise.all([
      fetch('/api/analytics/regime').then(r => r.json()),
      fetch('/api/analytics/fitscore').then(r => r.json()),
    ]).then(([r, f]) => {
      setRegimeData(r.regimePerformance || []);
      setFitScoreData(f.fitScoreValidation || []);
    });
  }, []);

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-8">
      <h1 className="text-2xl font-bold">System Analytics</h1>

      {/* Regime Performance */}
      <div>
        <h2 className="text-lg font-semibold mb-3">Performance by Market Regime</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-gray-500 text-xs">
                <th className="pb-2 pr-4">Regime</th>
                <th className="pb-2 pr-4 text-right">Trades</th>
                <th className="pb-2 pr-4 text-right">Win Rate</th>
                <th className="pb-2 pr-4 text-right">Profit Factor</th>
                <th className="pb-2 pr-4 text-right">Avg P&L</th>
              </tr>
            </thead>
            <tbody>
              {regimeData.map(r => (
                <tr key={r.regime} className="border-b">
                  <td className="py-2 pr-4 font-medium">{r.regime}</td>
                  <td className="py-2 pr-4 text-right">{r.totalTrades}</td>
                  <td className="py-2 pr-4 text-right">{(r.winRate * 100).toFixed(1)}%</td>
                  <td className={`py-2 pr-4 text-right font-medium ${r.profitFactor >= 1.5 ? 'text-green-700' : r.profitFactor < 1.0 ? 'text-red-600' : ''}`}>
                    {r.profitFactor.toFixed(2)}
                  </td>
                  <td className={`py-2 pr-4 text-right ${r.avgPnl > 0 ? 'text-green-700' : 'text-red-600'}`}>
                    {r.avgPnl > 0 ? '+' : ''}{r.avgPnl?.toFixed(2)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Fit Score Validation */}
      <div>
        <h2 className="text-lg font-semibold mb-1">Fit Score Validation</h2>
        <p className="text-sm text-gray-500 mb-3">
          Win rate should increase with fit score if the system is working.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-gray-500 text-xs">
                <th className="pb-2 pr-4">Fit Score Range</th>
                <th className="pb-2 pr-4 text-right">Trades</th>
                <th className="pb-2 pr-4 text-right">Win Rate</th>
                <th className="pb-2 pr-4 text-right">Avg P&L</th>
              </tr>
            </thead>
            <tbody>
              {fitScoreData.map(r => (
                <tr key={r.scoreRange} className="border-b">
                  <td className="py-2 pr-4 font-medium">{r.scoreRange}</td>
                  <td className="py-2 pr-4 text-right">{r.trades}</td>
                  <td className="py-2 pr-4 text-right">
                    {r.trades > 0 ? `${(r.winRate * 100).toFixed(1)}%` : '—'}
                  </td>
                  <td className={`py-2 pr-4 text-right ${r.avgPnl > 0 ? 'text-green-700' : 'text-red-600'}`}>
                    {r.trades > 0 ? `${r.avgPnl > 0 ? '+' : ''}${r.avgPnl?.toFixed(2)}%` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-gray-400 mt-2">
          If the 70–100 range doesn't outperform 50–69, recalibrate the fit score algorithm.
        </p>
      </div>
    </div>
  );
}
```

---

## Step 5.7 — Navigation Update

```jsx
// src/client/components/Navbar.jsx — add these links
const navItems = [
  { path: '/',               label: 'Today' },
  { path: '/agents/leaderboard', label: 'Leaderboard' },
  { path: '/orders',         label: 'Orders' },
  { path: '/postmortems',    label: 'Post-Mortems' },
  { path: '/analytics',      label: 'Analytics' },
];
```

---

## Phase 5 Testing Checklist

```
□ /api/dashboard/today returns regime, nifty price, open positions
□ Regime banner shows correct colour coding (green/red/yellow)
□ Agent grid shows ACTIVE TODAY badge for synthesis-activated agents
□ Leaderboard is sorted by profit factor descending
□ Agents with < 25 trades show "(early — unreliable)" note
□ Individual agent page shows all learning notes
□ Constitutional inviolable rules are shown with lock icon
□ Post-mortem feed only shows trades with generated post-mortems
□ Expanding a post-mortem card shows full analysis
□ Fit score validation table renders (may be all dashes if no closed trades yet)
□ Regime analytics aggregation query returns correct totals
□ All pages gracefully handle empty state (no data yet)
□ Routing works for /agents/:agentId with real agentId
```
