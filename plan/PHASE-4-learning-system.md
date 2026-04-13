# Phase 4 — Learning System
## Post-Mortems, Learning Notes, Param Tuning, Convergence Detection, Probation/Elimination

> **Prerequisite:** Phase 3 complete. At least 2 weeks of live signals and closed trades.  
> **Estimated time:** 2–3 weeks  
> **Goal:** Agents that learn from every trade and improve over time — with safeguards against overfitting

---

## The Most Important Rule in This Phase

**Never trigger strategy rewrites on fewer than 25 trades.**

Small samples produce noise-driven "learnings" that make agents worse, not better. A 3-loss streak means nothing statistically. Enforce the thresholds below as hard rules — not guidelines.

```
learningNote added:      → every closed trade (no minimum)
param micro-adjustment:  → 10+ trades AND clear directional pattern
strategy rewrite:        → 25+ trades AND profitFactor < 1.2 for 3 consecutive weeks
probation:               → 40+ trades AND profitFactor < 1.0
elimination:             → 60+ trades AND profitFactor < 0.9
```

---

## File Structure

```
stocker-app/
├── src/
│   ├── agents/
│   │   ├── postMortem.js            ← Post-mortem generation (Opus)
│   │   ├── learningSystem.js        ← Note management, param tuning
│   │   ├── weeklyReview.js          ← Weekly synthesis review
│   │   └── prompts/
│   │       ├── postMortemPrompt.js  ← Post-mortem prompt builder
│   │       └── weeklyReviewPrompt.js← Weekly review prompt builder
│   └── cron/
│       └── dailyRunner.js           ← Add 17:00 + Friday 17:30 crons
```

---

## Step 4.1 — Post-Mortem Prompt

**File: `src/agents/prompts/postMortemPrompt.js`**

```javascript
function buildPostMortemSystemPrompt() {
  return `You are a skeptical external auditor reviewing trades made by another AI system.
You have no loyalty to the original decision and no incentive to make the results look good.
Your job is to find flaws — in winning trades as much as losing ones.

ADVERSARIAL MINDSET:
- If the trade won: your first question is "was this skill or luck?" Prove it was skill.
- If the trade lost: was the setup genuinely bad, or was execution correct but outcome unlucky?
- You are NOT the agent that made the decision. You are its harshest critic.
- Do not let a good P&L excuse poor reasoning, and do not let a bad P&L condemn good reasoning.

HONESTY RULES (non-negotiable):
1. Distinguish skill from luck explicitly in every post-mortem.
2. If news context is missing, state: "News context unavailable — attribution confidence is low."
3. A winning trade with sloppy reasoning gets a LOW setupQuality rating regardless of outcome.
4. A losing trade with correct reasoning gets credit for process even if the result was bad.
5. Never use vague language like "market conditions were challenging" — name the specific condition.
6. State your confidence level (high/medium/low) for each attribution claim.

OUTPUT: Respond ONLY with valid JSON — no preamble, no markdown fences.\`;
}

function buildPostMortemUserMessage({ order, agent, marketAtEntry, marketAtExit, newsContext }) {
  const holdingDays = order.holdingDays || 0;
  const pnlStr = order.pnlPct > 0 ? `+${order.pnlPct.toFixed(2)}%` : `${order.pnlPct.toFixed(2)}%`;

  const priceJourney = order.priceSnapshots.map(s =>
    `${s.date?.toISOString?.()?.split?.('T')[0]}: ₹${s.price} (${s.dayChange > 0 ? '+' : ''}${s.dayChange?.toFixed?.(2) || '?'}%)`
  ).join('\n');

  return `## Trade Post-Mortem

### Trade Details
- Symbol: ${order.symbol} (${order.companyName || ''})
- Agent: ${agent.name} v${order.agentVersion}
- Setup: ${order.setup}
- Entry: ₹${order.effectiveEntryPrice} on ${order.entryDate?.toISOString?.()?.split?.('T')[0]}
- Exit: ₹${order.exitPrice} on ${order.exitDate?.toISOString?.()?.split?.('T')[0]}
- Result: ${pnlStr} | Holding: ${holdingDays} days | Status: ${order.status}
- Stop Loss: ₹${order.stopLoss} | Target 1: ₹${order.target1} | Target 2: ₹${order.target2}
- R:R at Entry: ${order.riskReward}
- Fit Score at Entry: ${order.fitScoreAtEntry} | Flags: ${(order.fitFlags || []).join(', ') || 'None'}

### Max Adverse Excursion: ${order.maxAdverseExcursion?.toFixed?.(2) || 'N/A'}%
### Max Favorable Excursion: ${order.maxFavorableExcursion?.toFixed?.(2) || 'N/A'}%

### Agent's Entry Reasoning
${order.entryReasoning || 'Not recorded'}

### Market Context at Entry
- Nifty: ₹${marketAtEntry?.niftyPrice} | Regime: ${marketAtEntry?.niftyBias}
- VIX: ${marketAtEntry?.vix}
- FII: ${marketAtEntry?.fiiActivity}
- Sector: ${marketAtEntry?.sectorBias || 'Unknown'}
- Earnings Risk: ${marketAtEntry?.hasEarningsRisk ? `YES — ${marketAtEntry.earningsRiskDetail}` : 'None'}

### Headlines at Entry
${(marketAtEntry?.newsHeadlines || []).join('\n') || 'No headlines recorded'}

### NSE Announcements at Entry
${(marketAtEntry?.nseAnnouncements || []).join('\n') || 'No announcements recorded'}

### Price Journey During Hold
${priceJourney || 'No snapshots recorded'}

### Market Context at Exit
- Nifty: ₹${marketAtExit?.niftyPrice || 'Unknown'} | Regime: ${marketAtExit?.regime || 'Unknown'}
- VIX: ${marketAtExit?.vix || 'Unknown'}

### News During Hold (if available)
${(newsContext || []).join('\n') || 'News context not available for this period'}

### Agent's Current Learning Notes (for context)
${(agent.strategy?.learningNotes || []).join('\n') || 'None yet'}

---

Analyse this trade. Output:
{
  "verdict": "WIN",
  "whatWentRight": "Specific explanation of what worked",
  "whatWentWrong": "Even in wins — what risks were taken, what could have gone better",
  "whatWasLucky": "Honest assessment of luck vs skill in this outcome",
  "setupQuality": "HIGH | MEDIUM | LOW",
  "setupQualityReason": "Was the setup textbook or was it forced?",
  "marketContextRole": "How much did market regime help or hurt?",
  "fitScoreRelevance": "Did the fit score accurately predict this outcome?",
  "reasons": [
    "Specific reason 1 (confidence: high)",
    "Specific reason 2 (confidence: medium)"
  ],
  "strategyLearning": "One concrete, specific learning note for this agent — not generic advice",
  "paramSuggestion": {
    "param": "maxVix",
    "currentValue": 20,
    "suggestedValue": 17,
    "reasoning": "3/4 losses occurred when VIX exceeded 17"
  },
  "patternForSharedPool": {
    "relevant": true,
    "patternId": "earnings_gap_failure",
    "description": "Technical setup failed due to earnings gap despite no formal earnings risk flag",
    "conditions": "Setup technically valid, earnings within 12 days (not caught by 10-day filter)"
  }
}`;
}

module.exports = { buildPostMortemSystemPrompt, buildPostMortemUserMessage };
```

---

## Step 4.2 — Post-Mortem Runner

**File: `src/agents/postMortem.js`**

```javascript
const { callClaude, parseJSON, MODELS } = require('./claudeClient');
const { buildPostMortemSystemPrompt, buildPostMortemUserMessage } = require('./prompts/postMortemPrompt');
const { addLearningNote, updateSharedPool } = require('./learningSystem');
const Order = require('../models/Order');
const Agent = require('../models/Agent');
const MarketContextHistory = require('../models/MarketContextHistory');

/**
 * Generate post-mortems for all trades closed today.
 * Runs at 17:00 IST daily.
 */
async function runPostMortems() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const closedToday = await Order.find({
    exitDate: { $gte: today },
    isHistorical: false,
    pnlPct: { $ne: null },
    'postMortem.generatedAt': { $exists: false }, // not already generated
  });

  if (closedToday.length === 0) {
    console.log('[PostMortem] No trades closed today');
    return;
  }

  console.log(`[PostMortem] Generating post-mortems for ${closedToday.length} trades`);

  for (const order of closedToday) {
    await generatePostMortem(order);
    await new Promise(r => setTimeout(r, 500)); // pace Opus calls
  }
}

async function generatePostMortem(order) {
  try {
    const agent = await Agent.findOne({ agentId: order.agentId });
    if (!agent) return;

    // Fetch market context at entry date
    const entryDate = new Date(order.entryDate);
    entryDate.setHours(0, 0, 0, 0);
    const marketAtEntry = await MarketContextHistory.findOne({
      date: { $gte: entryDate, $lt: new Date(entryDate.getTime() + 86400000) }
    });

    // Fetch market context at exit
    const exitDate = new Date(order.exitDate);
    exitDate.setHours(0, 0, 0, 0);
    const marketAtExit = await MarketContextHistory.findOne({
      date: { $gte: exitDate, $lt: new Date(exitDate.getTime() + 86400000) }
    });

    const response = await callClaude({
      model: MODELS.SYNTHESIS,
      system: buildPostMortemSystemPrompt(),
      messages: [{
        role: 'user',
        content: buildPostMortemUserMessage({
          order,
          agent,
          marketAtEntry: { ...order.marketAtEntry, ...marketAtEntry?.toObject?.() },
          marketAtExit: marketAtExit?.toObject?.() || {},
          newsContext: [],  // TODO: fetch archived news for order period
        }),
      }],
      maxTokens: 2000,
    });

    const mortem = parseJSON(response.text);

    // Save post-mortem to order
    order.postMortem = {
      ...mortem,
      generatedBy: MODELS.SYNTHESIS,
      generatedAt: new Date(),
      tokensUsed: response.inputTokens + response.outputTokens,
    };
    await order.save();

    // Write learning note to agent (FIFO ring buffer, max 10)
    if (mortem.strategyLearning) {
      await addLearningNote(agent, mortem.strategyLearning);
    }

    // Apply param suggestion if provided
    if (mortem.paramSuggestion?.param) {
      await applyParamSuggestion(agent, mortem.paramSuggestion);
    }

    // Write to shared learning pool if pattern is cross-agent
    if (mortem.patternForSharedPool?.relevant) {
      await updateSharedPool(mortem.patternForSharedPool, order, agent);
    }

    console.log(`[PostMortem] Generated for ${order.symbol} (${order.status}) — ${mortem.verdict}`);

  } catch (err) {
    console.error(`[PostMortem] Error for ${order.orderId}:`, err.message);
  }
}

module.exports = { runPostMortems, generatePostMortem };
```

---

## Step 4.3 — Learning System

**File: `src/agents/learningSystem.js`**

```javascript
const Agent = require('../models/Agent');
const Order = require('../models/Order');
const MarketPattern = require('../models/MarketPattern');

const MAX_LEARNING_NOTES = 10;

/**
 * Add a learning note to an agent (FIFO ring buffer, max 10).
 */
async function addLearningNote(agent, note) {
  const notes = agent.strategy.learningNotes || [];

  // Deduplicate — don't add essentially the same note twice
  const isDuplicate = notes.some(n =>
    n.toLowerCase().includes(note.toLowerCase().slice(0, 30))
  );
  if (isDuplicate) {
    console.log(`[Learning] Skipping duplicate note for ${agent.agentId}`);
    return;
  }

  notes.push(note);

  // FIFO: drop oldest if over limit
  if (notes.length > MAX_LEARNING_NOTES) {
    const dropped = notes.shift();
    console.log(`[Learning] Dropped oldest note for ${agent.agentId}: "${dropped.slice(0, 50)}..."`);
  }

  agent.strategy.learningNotes = notes;
  await agent.save();
  console.log(`[Learning] Added note to ${agent.agentId}: "${note.slice(0, 80)}..."`);
}

/**
 * Apply a param suggestion from a post-mortem.
 * Only applies if the change is within safe bounds (max ±20% of current value).
 */
async function applyParamSuggestion(agent, suggestion) {
  const { param, currentValue, suggestedValue, reasoning } = suggestion;

  // Safety check: only adjust by at most 20% in either direction
  const changeRatio = Math.abs(suggestedValue - currentValue) / currentValue;
  if (changeRatio > 0.20) {
    console.log(`[Learning] Param change too large for ${agent.agentId}.${param}: ${changeRatio * 100}% — capping`);
    return;
  }

  // Only auto-apply if we have enough trades to trust the signal
  if (agent.performance.totalTrades < 10) {
    console.log(`[Learning] Insufficient trades (${agent.performance.totalTrades}) for param adjustment — skipping`);
    return;
  }

  agent.strategy.params.set(param, suggestedValue);
  console.log(`[Learning] Param updated ${agent.agentId}.${param}: ${currentValue} → ${suggestedValue} (${reasoning})`);
  await agent.save();
}

/**
 * Write to shared learning pool.
 * Cross-agent patterns that affect all agents.
 */
async function updateSharedPool(patternData, order, agent) {
  const { patternId, description, conditions } = patternData;

  const existing = await MarketPattern.findOne({ patternId });

  if (existing) {
    existing.occurrences += 1;
    if (!existing.agents.includes(agent.agentId)) {
      existing.agents.push(agent.agentId);
    }
    existing.winRateInPattern = (existing.winRateInPattern * (existing.occurrences - 1) + (order.pnlPct > 0 ? 1 : 0)) / existing.occurrences;
    existing.confidence = existing.occurrences >= 10 ? 0.8 : existing.occurrences >= 5 ? 0.5 : 0.2;
    await existing.save();
  } else {
    await MarketPattern.create({
      patternId,
      pattern: patternData.description,
      conditions,
      outcome: order.pnlPct < 0 ? 'LOSS' : 'WIN',
      occurrences: 1,
      agents: [agent.agentId],
      winRateInPattern: order.pnlPct > 0 ? 1 : 0,
      confidence: 0.2,
      learningSummary: description,
    });
  }

  console.log(`[SharedPool] Updated pattern: ${patternId}`);
}

/**
 * Check if an agent should be placed on probation or eliminated.
 * Called during weekly review.
 */
async function checkAgentStatus(agent) {
  const perf = agent.performance;

  if (agent.status === 'ELIMINATED') return { action: 'NONE' };

  // Not enough trades to evaluate
  if (perf.totalTrades < 25) {
    return { action: 'NONE', reason: `Only ${perf.totalTrades} trades — need 25 for evaluation` };
  }

  // Check for probation
  if (perf.totalTrades >= 40 && perf.profitFactor < 1.0 && agent.status === 'ACTIVE') {
    return {
      action: 'PROBATION',
      reason: `Profit factor ${perf.profitFactor.toFixed(2)} < 1.0 after ${perf.totalTrades} trades`,
    };
  }

  // Check for elimination (must have been on probation first)
  if (perf.totalTrades >= 60 && perf.profitFactor < 0.9 && agent.status === 'PROBATION') {
    return {
      action: 'ELIMINATE',
      reason: `Profit factor ${perf.profitFactor.toFixed(2)} < 0.9 after ${perf.totalTrades} trades on probation`,
    };
  }

  // Check for reactivation from probation
  if (agent.status === 'PROBATION' && perf.profitFactor >= 1.2) {
    return {
      action: 'REACTIVATE',
      reason: `Profit factor recovered to ${perf.profitFactor.toFixed(2)}`,
    };
  }

  return { action: 'NONE' };
}

module.exports = { addLearningNote, applyParamSuggestion, updateSharedPool, checkAgentStatus };
```

---

## Step 4.4 — Weekly Synthesis Review

**File: `src/agents/prompts/weeklyReviewPrompt.js`**

```javascript
function buildWeeklyReviewSystemPrompt() {
  return `You are the Synthesis Agent conducting a weekly strategic review of all trading agents.

Your job:
1. Review each agent's last 20 trades for patterns
2. Identify what went wrong and why
3. Propose specific strategy updates for underperforming agents
4. Detect agent convergence (agents becoming too similar)
5. Make activation/probation/elimination decisions

HARD RULES (cannot be overridden):
- Never rewrite a strategy for an agent with fewer than 25 trades
- Never eliminate an agent with fewer than 60 trades
- Always maintain at least one specialist per market regime (BULLISH/BEARISH/VOLATILE)
- Constitutional constraints (inviolableRules) cannot be modified — ever

CONVERGENCE CHECK:
Compare learning notes across agents. If two agents' notes are >70% similar in themes,
flag this as a convergence alert and suggest how to reinforce their differences.

STRATEGY REWRITE TRIGGER:
Only propose a strategy rewrite if:
- 25+ trades AND profitFactor < 1.2 for this week AND previous 2 weeks
- Clearly identify the failure pattern first, then propose a fix

Respond ONLY with valid JSON.`;
}

function buildWeeklyReviewUserMessage({ agents, recentOrders, sharedPatterns, weekSummary }) {
  const agentProfiles = agents.map(a => ({
    agentId: a.agentId,
    name: a.name,
    status: a.status,
    totalTrades: a.performance.totalTrades,
    winRate: a.performance.winRate,
    profitFactor: a.performance.profitFactor,
    avgHoldingDays: a.performance.avgHoldingDays,
    maxConsecutiveLosses: a.performance.maxConsecutiveLosses,
    regime: a.marketRegime,
    learningNotes: a.strategy.learningNotes,
    constitution: a.constitution?.coreIdentity,
    version: a.version,
  }));

  const recentByAgent = {};
  for (const order of recentOrders) {
    if (!recentByAgent[order.agentId]) recentByAgent[order.agentId] = [];
    recentByAgent[order.agentId].push({
      symbol: order.symbol,
      setup: order.setup,
      status: order.status,
      pnlPct: order.pnlPct,
      regime: order.marketAtEntry?.niftyBias,
      fitScore: order.fitScoreAtEntry,
      postMortemLearning: order.postMortem?.strategyLearning,
    });
  }

  return `## Weekly Review — Week of ${new Date().toISOString().split('T')[0]}

## Week Summary
${JSON.stringify(weekSummary, null, 2)}

## Agent Profiles
${JSON.stringify(agentProfiles, null, 2)}

## Recent Trades by Agent (last 20 per agent)
${JSON.stringify(recentByAgent, null, 2)}

## Shared Learning Pool Patterns (cross-agent)
${JSON.stringify(sharedPatterns, null, 2)}

Conduct the weekly review. Output:
{
  "weekInsights": "Overall market and agent observations",
  "agentActions": [
    {
      "agentId": "agent_01_vcp",
      "action": "UPDATE_PARAMS",
      "reason": "7/10 losses had VIX > 17",
      "paramChanges": { "maxVix": { "from": 20, "to": 17 } },
      "strategyNoteToAdd": "Added VIX filter based on 10-trade pattern"
    },
    {
      "agentId": "agent_07_oversold",
      "action": "REWRITE_STRATEGY",
      "reason": "profitFactor 0.85 across 28 trades — bounce setups failing in current regime",
      "proposedStrategyChanges": "...",
      "performanceBefore": { "winRate": 0.39, "profitFactor": 0.85 }
    },
    {
      "agentId": "agent_12_volbreakout",
      "action": "PLACE_ON_PROBATION",
      "reason": "profitFactor 0.91 after 42 trades",
      "probationConditions": "10 more trades to demonstrate recovery"
    }
  ],
  "convergenceAlerts": [
    {
      "agents": ["agent_01_vcp", "agent_04_sector"],
      "similarity": 0.74,
      "issue": "Both now avoiding VIX > 17 — identical defensive posture",
      "suggestedFix": "Sector leader should not use VIX as primary filter — it has sector momentum as its edge"
    }
  ],
  "diversityCheck": {
    "bullishCoverage": true,
    "bearishCoverage": true,
    "volatileCoverage": true,
    "concern": "Only 1 bearish agent active — consider keeping agent_07 active despite probation"
  }
}`;
}

module.exports = { buildWeeklyReviewSystemPrompt, buildWeeklyReviewUserMessage };
```

---

## Step 4.5 — Weekly Review Runner

**File: `src/agents/weeklyReview.js`**

```javascript
const { callClaude, parseJSON, MODELS } = require('./claudeClient');
const { buildWeeklyReviewSystemPrompt, buildWeeklyReviewUserMessage } = require('./prompts/weeklyReviewPrompt');
const { checkAgentStatus } = require('./learningSystem');
const Agent = require('../models/Agent');
const Order = require('../models/Order');
const MarketPattern = require('../models/MarketPattern');
const SynthesisReview = require('../models/SynthesisReview');

async function runWeeklyReview() {
  console.log('[WeeklyReview] Starting Friday review');

  const agents = await Agent.find({ status: { $ne: 'ELIMINATED' } });

  // Last 20 trades per agent (live only)
  const recentOrders = await Order.find({
    isHistorical: false,
    status: { $ne: 'OPEN' },
    pnlPct: { $ne: null },
  }).sort({ exitDate: -1 }).limit(agents.length * 20);

  // Shared patterns
  const sharedPatterns = await MarketPattern.find({ confidence: { $gt: 0.4 } });

  // Week stats
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const thisWeekOrders = recentOrders.filter(o => o.exitDate > weekAgo);
  const weekSummary = {
    totalTradesThisWeek: thisWeekOrders.length,
    winsThisWeek: thisWeekOrders.filter(o => o.pnlPct > 0).length,
    avgPnlThisWeek: thisWeekOrders.reduce((s, o) => s + (o.pnlPct || 0), 0) / (thisWeekOrders.length || 1),
  };

  const response = await callClaude({
    model: MODELS.SYNTHESIS,
    system: buildWeeklyReviewSystemPrompt(),
    messages: [{
      role: 'user',
      content: buildWeeklyReviewUserMessage({ agents, recentOrders, sharedPatterns, weekSummary }),
    }],
    maxTokens: 4000,
  });

  const review = parseJSON(response.text);

  // Apply agent actions
  const agentUpdates = [];
  for (const action of (review.agentActions || [])) {
    const agent = await Agent.findOne({ agentId: action.agentId });
    if (!agent) continue;

    const update = await applyWeeklyAction(agent, action);
    agentUpdates.push(update);
  }

  // Save weekly review document
  await SynthesisReview.create({
    reviewDate: new Date(),
    reviewType: 'WEEKLY',
    overallInsights: review.weekInsights,
    agentUpdates,
    convergenceAlerts: review.convergenceAlerts || [],
    generatedBy: MODELS.SYNTHESIS,
    tokensUsed: response.inputTokens + response.outputTokens,
  });

  console.log(`[WeeklyReview] Complete. Actions taken: ${agentUpdates.length}`);
}

async function applyWeeklyAction(agent, action) {
  const update = { agentId: agent.agentId, action: action.action, reason: action.reason };

  switch (action.action) {
    case 'UPDATE_PARAMS':
      if (action.paramChanges) {
        for (const [param, change] of Object.entries(action.paramChanges)) {
          agent.strategy.params.set(param, change.to);
        }
      }
      if (action.strategyNoteToAdd) {
        const { addLearningNote } = require('./learningSystem');
        await addLearningNote(agent, action.strategyNoteToAdd);
      }
      break;

    case 'REWRITE_STRATEGY':
      // Hard check: minimum 25 trades
      if (agent.performance.totalTrades < 25) {
        console.warn(`[WeeklyReview] Blocked rewrite for ${agent.agentId} — only ${agent.performance.totalTrades} trades`);
        update.action = 'BLOCKED_INSUFFICIENT_TRADES';
        break;
      }
      // Save version history
      agent.strategyHistory.push({
        version: agent.version,
        updatedAt: new Date(),
        reason: action.reason,
        changesSummary: action.proposedStrategyChanges,
        performanceBefore: action.performanceBefore,
      });
      agent.version += 1;
      if (action.proposedStrategyChanges) {
        agent.strategy.description = action.proposedStrategyChanges;
      }
      break;

    case 'PLACE_ON_PROBATION':
      if (agent.performance.totalTrades < 40) {
        console.warn(`[WeeklyReview] Blocked probation for ${agent.agentId} — only ${agent.performance.totalTrades} trades`);
        update.action = 'BLOCKED_INSUFFICIENT_TRADES';
        break;
      }
      agent.status = 'PROBATION';
      agent.probationReason = action.reason;
      agent.probationStarted = new Date();
      break;

    case 'ELIMINATE':
      if (agent.performance.totalTrades < 60) {
        console.warn(`[WeeklyReview] Blocked elimination for ${agent.agentId} — only ${agent.performance.totalTrades} trades`);
        update.action = 'BLOCKED_INSUFFICIENT_TRADES';
        break;
      }
      agent.status = 'ELIMINATED';
      agent.eliminatedAt = new Date();
      agent.eliminationReason = action.reason;
      console.log(`[WeeklyReview] Agent ELIMINATED: ${agent.name} — ${action.reason}`);
      break;

    case 'REACTIVATE':
      agent.status = 'ACTIVE';
      agent.probationReason = null;
      break;
  }

  await agent.save();
  return update;
}

module.exports = { runWeeklyReview };
```

---

## Step 4.6 — Add to Cron Scheduler

**Update `src/cron/dailyRunner.js`:**

```javascript
const { runPostMortems } = require('../agents/postMortem');
const { runWeeklyReview } = require('../agents/weeklyReview');

// 17:00 IST (11:30 UTC) — Post-mortems for closed trades
cron.schedule('30 11 * * 1-5', withLock('postMortems', runPostMortems), {
  timezone: 'Asia/Kolkata',
});

// 17:30 IST (12:00 UTC) Friday — Weekly synthesis review
cron.schedule('0 12 * * 5', withLock('weeklyReview', runWeeklyReview), {
  timezone: 'Asia/Kolkata',
});
```

---

## Phase 4 Testing Checklist

```
□ Post-mortem generates for a closed trade and saves to order.postMortem
□ Learning note is added to agent.strategy.learningNotes after each trade
□ Learning notes cap at 10 — oldest drops when 11th is added
□ Duplicate notes are detected and not re-added
□ Param suggestion within ±20% is applied automatically
□ Param suggestion >20% change is blocked with a console warning
□ Shared learning pool creates a new pattern document correctly
□ Shared learning pool updates occurrence count on second similar trade
□ Weekly review runs on Friday only
□ Strategy rewrite is BLOCKED if agent has < 25 trades
□ Probation is BLOCKED if agent has < 40 trades
□ Elimination is BLOCKED if agent has < 60 trades
□ Eliminated agents are archived (status = ELIMINATED) not deleted
□ Strategy version history is saved before any rewrite
□ Convergence alert is generated when two agents have similar notes
□ Constitutional constraints are NOT modified by any weekly action

QUALITATIVE REVIEW (after 4 weeks):
□ Read 10 post-mortems — are they specific and honest?
□ Check if "whatWasLucky" is used honestly (not always empty)
□ Verify param changes are in the right direction
□ Confirm no agent was put on probation before 40 trades
```

---

## Handling Missing News Context

A known limitation: news from 2–3 months ago may not be available. The post-mortem prompt handles this explicitly:

When `newsContext` is empty or incomplete, Opus will state:
> *"News context unavailable for this period. Attribution is based on price action and market context only. Confidence: low."*

This is correct behaviour. Do not pad with fake news context. Honest uncertainty is more valuable than confident wrong attribution.

---

## The Convergence Monitor

After Phase 4 is running, add this utility to check convergence weekly:

```javascript
// src/utils/convergenceCheck.js
async function detectConvergence(agents) {
  const alerts = [];

  for (let i = 0; i < agents.length; i++) {
    for (let j = i + 1; j < agents.length; j++) {
      const a = agents[i];
      const b = agents[j];

      const notesA = (a.strategy.learningNotes || []).join(' ').toLowerCase();
      const notesB = (b.strategy.learningNotes || []).join(' ').toLowerCase();

      if (!notesA || !notesB) continue;

      const similarity = cosineSimilarity(notesA, notesB);

      if (similarity > 0.70) {
        alerts.push({
          agents: [a.agentId, b.agentId],
          similarity: Math.round(similarity * 100) / 100,
          message: `${a.name} and ${b.name} learning notes are ${(similarity * 100).toFixed(0)}% similar — potential convergence`,
        });
      }
    }
  }

  return alerts;
}

function cosineSimilarity(text1, text2) {
  const words = [...new Set([...text1.split(/\s+/), ...text2.split(/\s+/)])];
  const vec1 = words.map(w => text1.split(/\s+/).filter(t => t === w).length);
  const vec2 = words.map(w => text2.split(/\s+/).filter(t => t === w).length);

  const dot = vec1.reduce((s, v, i) => s + v * vec2[i], 0);
  const mag1 = Math.sqrt(vec1.reduce((s, v) => s + v * v, 0));
  const mag2 = Math.sqrt(vec2.reduce((s, v) => s + v * v, 0));

  return mag1 && mag2 ? dot / (mag1 * mag2) : 0;
}

module.exports = { detectConvergence };
```
