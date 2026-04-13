# Phase 3 — Agent Intelligence
## Claude API Integration, Synthesis Agent, Sub-Agents, Fit Score, Signal Pipeline

> **Prerequisite:** Phase 2 complete. Data pipeline verified manually for 1 week.  
> **Estimated time:** 2–3 weeks  
> **Goal:** 5 agents generating real signals daily, synthesis agent approving/rejecting them

---

## File Structure

```
stocker-app/
├── src/
│   ├── agents/
│   │   ├── claudeClient.js          ← Anthropic API wrapper with caching + batch
│   │   ├── fitScore.js              ← Stock-strategy fit algorithm
│   │   ├── subAgent.js              ← Individual agent runner
│   │   ├── synthesisAgent.js        ← Opus orchestrator
│   │   └── prompts/
│   │       ├── synthesisRegime.js   ← Morning regime prompt
│   │       ├── subAgentScan.js      ← Sub-agent scan prompt
│   │       └── synthesisReview.js   ← Signal review prompt
│   ├── cron/
│   │   ├── agentRunner.js           ← 09:30 + 09:45 + 10:15 jobs
│   │   └── dailyRunner.js           ← Updated with new cron times
│   └── models/
│       └── AgentSignal.js           ← Signal output model
```

---

## Step 3.1 — Claude API Client

**File: `src/agents/claudeClient.js`**

```javascript
const Anthropic = require('@anthropic-ai/sdk');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const MODELS = {
  SYNTHESIS: 'claude-opus-4-6',      // Regime detection, signal review, post-mortems
  SUB_AGENT: 'claude-sonnet-4-6',    // Individual agent signal generation
};

/**
 * Standard Claude call with error handling and token logging.
 */
async function callClaude({ model, system, messages, maxTokens = 2000, temperature = 0 }) {
  const start = Date.now();

  try {
    const response = await client.messages.create({
      model,
      max_tokens: maxTokens,
      temperature,
      system,
      messages,
    });

    const usage = response.usage;
    const durationMs = Date.now() - start;

    console.log(`[Claude] ${model} | in:${usage.input_tokens} out:${usage.output_tokens} | ${durationMs}ms`);

    return {
      text: response.content[0].text,
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      model,
    };
  } catch (err) {
    console.error(`[Claude] API error (${model}):`, err.message);
    throw err;
  }
}

/**
 * Parse JSON from Claude response safely.
 * Claude sometimes wraps JSON in markdown code fences.
 */
function parseJSON(text) {
  const clean = text
    .replace(/```json\n?/g, '')
    .replace(/```\n?/g, '')
    .trim();
  return JSON.parse(clean);
}

module.exports = { callClaude, parseJSON, MODELS };
```

---

## Step 3.2 — Fit Score Algorithm

**File: `src/agents/fitScore.js`**

```javascript
/**
 * Compute stock-strategy compatibility score (0–100).
 *
 * Three outcomes:
 * - score = 0 + disqualified = true → SKIP (hard filter failed)
 * - score < 50                      → SKIP (poor fit)
 * - score 50–69                     → Marginal (reduce position size 40%)
 * - score 70–100                    → Full analysis + full position
 */
function computeFitScore(agent, instrument) {
  const req = agent.stockRequirements;
  const per = instrument.personality;

  if (!per || !per.stockType) {
    return { score: 50, disqualified: false, flags: ['Personality data not computed yet'], recommendation: 'MARGINAL' };
  }

  let score = 100;
  const flags = [];

  // === HARD DISQUALIFIERS (score → 0) ===

  if (per.avgDailyTurnoverCr < req.minLiquidityTurnoverCr) {
    return { score: 0, disqualified: true, reason: `Liquidity insufficient: ₹${per.avgDailyTurnoverCr}Cr < ₹${req.minLiquidityTurnoverCr}Cr required` };
  }

  if (per.promoterPledgingPct > req.maxPromoterPledging) {
    return { score: 0, disqualified: true, reason: `Promoter pledging too high: ${(per.promoterPledgingPct * 100).toFixed(1)}%` };
  }

  if (req.avoidStockTypes && req.avoidStockTypes.includes(per.stockType)) {
    return { score: 0, disqualified: true, reason: `Stock type ${per.stockType} incompatible with this strategy` };
  }

  if (per.stockType === 'ILLIQUID') {
    return { score: 0, disqualified: true, reason: 'Stock classified as ILLIQUID' };
  }

  // === SOFT PENALTIES ===

  // Pattern clarity
  if (per.patternClarity < req.minPatternClarity) {
    const penalty = (req.minPatternClarity - per.patternClarity) * 80;
    score -= penalty;
    flags.push(`Low pattern clarity: ${per.patternClarity} < ${req.minPatternClarity}`);
  }

  // ATR range
  if (req.volatilityRange) {
    if (per.avgATRPct > req.volatilityRange.maxATRPct) {
      score -= 25;
      flags.push(`Too volatile: ${per.avgATRPct}% ATR > max ${req.volatilityRange.maxATRPct}%`);
    }
    if (per.avgATRPct < req.volatilityRange.minATRPct) {
      score -= 15;
      flags.push(`Too slow: ${per.avgATRPct}% ATR < min ${req.volatilityRange.minATRPct}%`);
    }
  }

  // Gap frequency
  if (per.gapFrequency > req.maxGapFrequency) {
    const penalty = (per.gapFrequency - req.maxGapFrequency) * 120;
    score -= penalty;
    flags.push(`High gap frequency: ${(per.gapFrequency * 100).toFixed(1)}%`);
  }

  // Institutional footprint
  if (req.requiresHighInstitutional && per.institutionalFootprint < 0.6) {
    score -= 20;
    flags.push(`Low institutional footprint: ${per.institutionalFootprint}`);
  }

  // Trend requirement
  if (req.requiresCleanTrend && per.trendStrength < 0.5) {
    score -= 15;
    flags.push(`Weak trend: trendStrength = ${per.trendStrength}`);
  }

  // === BONUSES ===

  if (req.preferredStockTypes && req.preferredStockTypes.includes(per.stockType)) {
    score += 15;
  }

  if (per.trendConsistency > 0.7 && req.requiresCleanTrend) {
    score += 10;
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(score)));

  return {
    score: finalScore,
    disqualified: false,
    flags,
    recommendation: finalScore >= 70 ? 'GOOD_FIT' : finalScore >= 50 ? 'MARGINAL' : 'POOR_FIT',
    positionSizeMultiplier: finalScore >= 70 ? 1.0 : finalScore >= 50 ? 0.6 : 0,
  };
}

module.exports = { computeFitScore };
```

---

## Step 3.3 — Sub-Agent Scan Prompt

**File: `src/agents/prompts/subAgentScan.js`**

```javascript
/**
 * Build the system prompt for a sub-agent.
 * This is cached by the Claude API (prefix caching) since it doesn't change daily.
 */
function buildSubAgentSystemPrompt(agent) {
  return `You are ${agent.name}, an AI trading agent specialising in paper trading on Indian equities (NSE).

## Your Identity
${agent.constitution?.coreIdentity || agent.name}

## Your Strategy
${agent.strategy.description}

## Your Parameters
${JSON.stringify(agent.strategy.params, null, 2)}

## Inviolable Rules (Cannot Be Overridden)
${(agent.constitution?.inviolableRules || []).map((r, i) => `${i+1}. ${r}`).join('\n')}

## What to Avoid
${(agent.strategy.avoidConditions || []).map((r, i) => `${i+1}. ${r}`).join('\n')}

## Learning Notes From Past Trades
${agent.strategy.learningNotes.length > 0
  ? agent.strategy.learningNotes.map((n, i) => `${i+1}. ${n}`).join('\n')
  : 'No learning notes yet — this is your early trading phase.'}

## Output Format
Respond ONLY with a valid JSON object — no preamble, no markdown fences. Schema:
{
  "signals": [
    {
      "symbol": "RELIANCE",
      "action": "ENTER",
      "setup": "VCP",
      "confidence": 0.78,
      "entryPrice": 1265.50,
      "stopLoss": 1198.00,
      "target1": 1380.00,
      "target2": 1450.00,
      "riskReward": 2.41,
      "reasoning": "3 VCP contractions, volume dried to 0.3x average, pivoting above prior high...",
      "earningsRisk": false,
      "fitScore": 82,
      "fitFlags": []
    }
  ],
  "skipped": [
    { "symbol": "HDFCBANK", "reason": "Pattern not clean enough — fitScore 45" }
  ],
  "agentNotes": "Market looks bullish overall — VIX low, FII buying..."
}

Rules:
- Only include signals where your confidence exceeds ${agent.strategy.params?.get?.('minConfidence') || 0.65}
- Only include signals where R:R exceeds ${agent.strategy.params?.get?.('minRR') || 1.8}
- Never include a signal for a stock with earningsRisk = true unless explicitly part of your strategy
- List every stock you considered in either signals or skipped
- Be honest about low-confidence situations — fewer good signals is better than many bad ones`;
}

/**
 * Build the user message with today's market data.
 */
function buildSubAgentUserMessage({ agent, marketContext, candidateStocks, newsData, fitScores }) {
  const candidatesText = candidateStocks.map(stock => {
    const fit = fitScores[stock.symbol] || {};
    const news = (newsData[stock.symbol] || []).slice(0, 3);
    const candles = stock.candles ? formatCandles(stock.candles.slice(-30)) : 'No candle data';

    return `
### ${stock.symbol} — ${stock.companyName}
Fit Score: ${fit.score || 'N/A'} (${fit.recommendation || 'UNKNOWN'})
${fit.flags?.length ? `Fit Flags: ${fit.flags.join(', ')}` : ''}
Personality: ${stock.personality?.stockType || 'Unknown'} | ATR: ${stock.personality?.avgATRPct || '?'}%
Earnings Risk: ${stock.earningsRisk?.hasRisk ? `⚠️ YES — ${stock.earningsRisk.detail}` : 'None'}

Recent news:
${news.length > 0 ? news.map(n => `- ${n.title} (${n.source})`).join('\n') : '- No recent news'}

Last 30 daily candles (Date, O, H, L, C, Volume):
${candles}
`;
  }).join('\n---\n');

  return `## Today's Date: ${new Date().toISOString().split('T')[0]}

## Market Context
- Nifty 50: ₹${marketContext.niftyPrice} (${marketContext.niftyChange1D > 0 ? '+' : ''}${marketContext.niftyChange1D}%)
- Nifty vs 20 DMA: ${marketContext.niftyVs20DMA > 0 ? `+${marketContext.niftyVs20DMA}%` : `${marketContext.niftyVs20DMA}%`}
- Nifty vs 200 DMA: ${marketContext.niftyVs200DMA > 0 ? `+${marketContext.niftyVs200DMA}%` : `${marketContext.niftyVs200DMA}%`}
- VIX: ${marketContext.vix}
- FII: ${marketContext.fiiActivity} (₹${marketContext.fiiNetCr} Cr)
- DII: ${marketContext.diiActivity} (₹${marketContext.diiNetCr} Cr)
- Leading Sector: ${marketContext.leadingSector || 'None clear'}
- Today's Regime (from Synthesis): ${marketContext.regime || 'UNKNOWN'}

## Candidate Stocks to Analyse (${candidateStocks.length} stocks)
${candidatesText}

Analyse each stock above. Apply your strategy parameters and inviolable rules.
Return only your JSON response.`;
}

function formatCandles(candles) {
  return candles.map(c =>
    `${c.date?.toISOString?.()?.split('T')[0] || c.date}, ${c.open}, ${c.high}, ${c.low}, ${c.close}, ${c.volume}`
  ).join('\n');
}

module.exports = { buildSubAgentSystemPrompt, buildSubAgentUserMessage };
```

---

## Step 3.4 — Synthesis Agent Prompts

**File: `src/agents/prompts/synthesisRegime.js`**

```javascript
function buildRegimeSystemPrompt() {
  return `You are the Synthesis Agent — the chief strategist for a multi-agent paper trading system on Indian equities.

Your morning job is to:
1. Assess the current market regime
2. Decide which agents to activate today
3. Set risk parameters for the day
4. Write today's signal approval criteria — the "sprint contract"

The sprint contract is critical: you write the approval rules NOW at 09:30, before seeing
any signals. At 10:15 you review signals against these pre-written rules — not with
fresh in-context judgment each time. This removes inconsistency between morning optimism
and signal-review second-guessing. Write criteria you would be comfortable defending in hindsight.

Regime definitions:
- BULLISH: Nifty above 20 DMA AND 200 DMA, VIX < 18, trend intact
- BEARISH: Nifty below 200 DMA, or in confirmed downtrend
- VOLATILE: VIX > 18, or Nifty oscillating widely, or major uncertainty
- TRANSITIONING: Clear shift happening — use highest caution

DIVERSITY MANDATE: You MUST ensure at least one agent is active for each regime type.
Do NOT deactivate all defensive agents just because the market is bullish today.
Agents that look weak in the current regime are your insurance for regime changes.

Respond ONLY with valid JSON — no preamble, no markdown.`;
}

function buildRegimeUserMessage({ marketContext, agents, openOrdersCount }) {
  const agentSummary = agents.map(a => ({
    agentId: a.agentId,
    name: a.name,
    regime: a.marketRegime,
    status: a.status,
    totalTrades: a.performance.totalTrades,
    profitFactor: a.performance.profitFactor,
    winRate: a.performance.winRate,
    activationConditions: a.strategy.activationConditions,
  }));

  return `## Market Data — ${new Date().toISOString().split('T')[0]}
- Nifty 50: ₹${marketContext.niftyPrice} (${marketContext.niftyChange1D}% today)
- Nifty vs 20 DMA: ${marketContext.niftyVs20DMA}%
- Nifty vs 200 DMA: ${marketContext.niftyVs200DMA}%  
- VIX: ${marketContext.vix}
- FII Activity: ${marketContext.fiiActivity} (₹${marketContext.fiiNetCr} Cr)
- DII Activity: ${marketContext.diiActivity}
- Leading Sector: ${marketContext.leadingSector}
- Open Positions Currently: ${openOrdersCount}

## Agent Roster
${JSON.stringify(agentSummary, null, 2)}

Determine today's regime and activation plan. Output:
{
  "regime": "BULLISH",
  "regimeConfidence": 0.82,
  "reasoning": "...",
  "maxOpenPositions": 8,
  "activeAgents": ["agent_01_vcp", "agent_02_breakout"],
  "dormantAgents": ["agent_07_oversold"],
  "riskNotes": "FII buying confirms bullish — can use full position sizes",
  "sectorRestrictions": ["Avoid METAL sector — lagging significantly"],
  "diversityNote": "agent_07_oversold kept on standby for defensive coverage",
  "approvalCriteria": {
    "minConfidence": 0.72,
    "minRR": 2.0,
    "mustAvoid": [
      "Stocks with earnings in next 7 days",
      "METAL sector — underperforming Nifty by 3%+"
    ],
    "mustHave": "At least one signal from a non-BULLISH regime agent if available",
    "positionSizeOverride": "Full size — market conditions clean"
  }
}`;
}

module.exports = { buildRegimeSystemPrompt, buildRegimeUserMessage };
```

---

**File: `src/agents/prompts/synthesisReview.js`**

```javascript
function buildReviewSystemPrompt() {
  return `You are the Synthesis Agent reviewing signals from sub-agents.

Your job:
1. Review each signal against the SPRINT CONTRACT written at 09:30 this morning
2. Check portfolio-level diversity before approving
3. Approve or reject each signal with a clear reason
4. Never approve more than the maxOpenPositions limit

SPRINT CONTRACT RULE (most important):
The approval criteria were written this morning before any signals were seen.
You MUST apply those criteria as written. Do not override them with fresh reasoning —
that would defeat the purpose of writing them in advance.
If a signal passes the sprint contract, approve it unless there is a new fact
(e.g., a news event that happened AFTER 09:30) that wasn't knowable this morning.

DIVERSITY RULES (enforce these):
- No more than 2 open trades in the same sector
- No more than 3 trades with the same holding period type (short/medium)
- At least one approved trade should be from a non-BULLISH regime agent if available
- Reject duplicate setups (same stock, different agent — pick the better reasoning)

FALLBACK QUALITY RULES (used only if sprint contract is missing):
- Minimum confidence: 0.65
- Minimum R:R: 1.8
- Reject any signal with earningsRisk = true (unless the agent explicitly trades earnings)
- Reject signals with fitScore < 60

Respond ONLY with valid JSON.\`;
}

function buildReviewUserMessage({ allSignals, currentOpenOrders, maxOpenPositions, marketContext, approvalCriteria }) {
  const currentOpenCount = currentOpenOrders.length;
  const slotsAvailable = maxOpenPositions - currentOpenCount;

  const contractSection = approvalCriteria
    ? `## Today's Sprint Contract (written at 09:30 — apply as-is)
- Min Confidence: ${approvalCriteria.minConfidence}
- Min R:R: ${approvalCriteria.minRR}
- Must Avoid: ${(approvalCriteria.mustAvoid || []).join('; ')}
- Must Have: ${approvalCriteria.mustHave || 'None specified'}
- Position Size: ${approvalCriteria.positionSizeOverride || 'Default'}`
    : '## Sprint Contract: Not available — use fallback quality rules';

  return `## Signal Review — ${new Date().toISOString().split('T')[0]}
Available slots: ${slotsAvailable} (${currentOpenCount} open, max ${maxOpenPositions})

## Today's Regime: ${marketContext.regime} (${(marketContext.regimeConfidence * 100).toFixed(0)}% confidence)

${contractSection}

## All Signals Received
${JSON.stringify(allSignals, null, 2)}

## Currently Open Positions (for diversity check)
${JSON.stringify(currentOpenOrders.map(o => ({ symbol: o.symbol, agentId: o.agentId, setup: o.setup, sector: o.sector })), null, 2)}

Review each signal. Output:
{
  "approved": [
    {
      "agentId": "agent_01_vcp",
      "symbol": "RELIANCE",
      "approvalReason": "Clean VCP, good R:R, adds sector diversity",
      "positionSizeMultiplier": 1.0
    }
  ],
  "rejected": [
    {
      "agentId": "agent_02_breakout",
      "symbol": "HDFCBANK",
      "rejectionReason": "Portfolio already has 2 BANK sector positions"
    }
  ],
  "portfolioNote": "Approved 3 trades — good regime+diversity balance"
}`;
}

module.exports = { buildReviewSystemPrompt, buildReviewUserMessage };
```

---

## Step 3.5 — Sub-Agent Runner

**File: `src/agents/subAgent.js`**

```javascript
const { callClaude, parseJSON, MODELS } = require('./claudeClient');
const { buildSubAgentSystemPrompt, buildSubAgentUserMessage } = require('./prompts/subAgentScan');
const { computeFitScore } = require('./fitScore');
const { hasEarningsRisk } = require('../utils/earningsGuardUtil');
const Instrument = require('../models/Instrument');
const CandleCache = require('../models/CandleCache');
const AgentSignal = require('../models/AgentSignal');

/**
 * Run a single sub-agent's daily scan.
 */
async function runSubAgent(agent, marketContext) {
  console.log(`[SubAgent] Starting: ${agent.name}`);
  const start = Date.now();

  try {
    // 1. Get candidate stocks from agent's universe
    const candidates = await getCandidateStocks(agent);

    if (candidates.length === 0) {
      console.log(`[SubAgent] ${agent.name}: No candidates in universe`);
      return null;
    }

    // 2. Compute fit scores and filter
    const fitScores = {};
    const qualifiedCandidates = [];

    for (const stock of candidates) {
      const fit = computeFitScore(agent, stock);
      fitScores[stock.symbol] = fit;

      if (fit.disqualified || fit.score < 50) continue;

      // 3. Check earnings risk
      const earningsRisk = await hasEarningsRisk(stock.symbol);
      stock.earningsRisk = earningsRisk;

      // 4. Fetch candles
      stock.candles = await CandleCache.find({ symbol: stock.symbol, timeframe: 'DAILY' })
        .sort({ date: -1 }).limit(60).then(c => c.reverse());

      qualifiedCandidates.push(stock);
    }

    console.log(`[SubAgent] ${agent.name}: ${qualifiedCandidates.length}/${candidates.length} passed fit filter`);

    if (qualifiedCandidates.length === 0) {
      return null;
    }

    // 5. Build prompts
    const systemPrompt = buildSubAgentSystemPrompt(agent);
    const userMessage = buildSubAgentUserMessage({
      agent,
      marketContext,
      candidateStocks: qualifiedCandidates,
      newsData: marketContext.newsSnapshot || {},
      fitScores,
    });

    // 6. Call Claude (Sonnet)
    const response = await callClaude({
      model: MODELS.SUB_AGENT,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
      maxTokens: 3000,
    });

    const parsed = parseJSON(response.text);

    // 7. Save signal record
    const signalDoc = await AgentSignal.create({
      date: new Date(),
      agentId: agent.agentId,
      symbolsScanned: candidates.length,
      symbolsQualified: qualifiedCandidates.length,
      signals: parsed.signals || [],
      agentNotes: parsed.agentNotes,
      tokensUsed: response.inputTokens + response.outputTokens,
      runDurationMs: Date.now() - start,
    });

    console.log(`[SubAgent] ${agent.name}: ${(parsed.signals || []).length} signals generated`);
    return { agentId: agent.agentId, agentName: agent.name, signals: parsed.signals || [], signalDocId: signalDoc._id };

  } catch (err) {
    console.error(`[SubAgent] ${agent.name} error:`, err.message);
    return null;
  }
}

async function getCandidateStocks(agent) {
  const universePriority = {
    'NIFTY50_CORE': { 'universeFlags.isNifty50Core': true },
    'NIFTY_MIDCAP150': { 'universeFlags.isNiftyMidcap150': true },
    'SECTOR_LEADERS': { 'universeFlags.isSectorLeader': true },
    'HIGH_MOMENTUM': { 'universeFlags.isHighMomentum': true },
    'OVERSOLD_WATCHLIST': { 'universeFlags.isOversold': true },
  };

  const orConditions = (agent.scanUniverse || ['NIFTY50_CORE'])
    .map(u => universePriority[u])
    .filter(Boolean);

  if (orConditions.length === 0) return [];

  return await Instrument.find({ $or: orConditions });
}

module.exports = { runSubAgent };
```

---

## Step 3.6 — Synthesis Agent

**File: `src/agents/synthesisAgent.js`**

```javascript
const { callClaude, parseJSON, MODELS } = require('./claudeClient');
const { buildRegimeSystemPrompt, buildRegimeUserMessage } = require('./prompts/synthesisRegime');
const { buildReviewSystemPrompt, buildReviewUserMessage } = require('./prompts/synthesisReview');
const { generateOrderId } = require('../utils/orderId');
const { applySlippage } = require('../utils/slippage');
const Agent = require('../models/Agent');
const Order = require('../models/Order');
const SynthesisReview = require('../models/SynthesisReview');
const Instrument = require('../models/Instrument');

/**
 * Morning regime detection — runs at 09:30 IST
 */
async function runMorningRegime(marketContext) {
  console.log('[Synthesis] Running morning regime detection');

  const agents = await Agent.find({ status: { $in: ['ACTIVE', 'PROBATION'] } });
  const openOrders = await Order.countDocuments({ status: 'OPEN', isHistorical: false });

  const response = await callClaude({
    model: MODELS.SYNTHESIS,
    system: buildRegimeSystemPrompt(),
    messages: [{
      role: 'user',
      content: buildRegimeUserMessage({ marketContext, agents, openOrdersCount: openOrders }),
    }],
    maxTokens: 1500,
  });

  const decision = parseJSON(response.text);

  // Store regime in market context
  await require('../models/MarketContextHistory').findOneAndUpdate(
    { date: { $gte: startOfToday() } },
    { regime: decision.regime, regimeConfidence: decision.regimeConfidence },
    { sort: { date: -1 } }
  );

  console.log(`[Synthesis] Regime: ${decision.regime} (${(decision.regimeConfidence * 100).toFixed(0)}%) | Active: ${decision.activeAgents.length} agents`);

  return decision;
}

/**
 * Signal review and order creation — runs at 10:15 IST
 */
async function runSignalReview(allAgentSignals, marketContext, regimeDecision) {
  console.log('[Synthesis] Running signal review');

  const openOrders = await Order.find({ status: 'OPEN', isHistorical: false })
    .populate('instrument');

  const response = await callClaude({
    model: MODELS.SYNTHESIS,
    system: buildReviewSystemPrompt(),
    messages: [{
      role: 'user',
      content: buildReviewUserMessage({
        allSignals: allAgentSignals,
        currentOpenOrders: openOrders,
        maxOpenPositions: regimeDecision.maxOpenPositions,
        marketContext: { ...marketContext, regime: regimeDecision.regime, regimeConfidence: regimeDecision.regimeConfidence },
        approvalCriteria: regimeDecision.approvalCriteria,  // sprint contract from 09:30
      }),
    }],
    maxTokens: 2000,
  });

  const review = parseJSON(response.text);

  // Create orders for approved signals
  const createdOrders = [];
  for (const approval of (review.approved || [])) {
    try {
      const order = await createOrderFromSignal(approval, allAgentSignals, marketContext, regimeDecision);
      createdOrders.push(order);
    } catch (err) {
      console.error(`[Synthesis] Order creation failed for ${approval.symbol}:`, err.message);
    }
  }

  // Save synthesis review document
  await SynthesisReview.create({
    reviewDate: new Date(),
    reviewType: 'DAILY',
    marketRegime: {
      current: regimeDecision.regime,
      confidence: regimeDecision.regimeConfidence,
      activeAgents: regimeDecision.activeAgents,
      dormantAgents: regimeDecision.dormantAgents,
      reasoning: regimeDecision.reasoning,
    },
    tradesApproved: createdOrders.map(o => o.orderId),
    tradesRejected: (review.rejected || []).map(r => ({
      agentId: r.agentId,
      symbol: r.symbol,
      reason: r.rejectionReason,
    })),
    overallInsights: review.portfolioNote,
    generatedBy: MODELS.SYNTHESIS,
    tokensUsed: response.inputTokens + response.outputTokens,
  });

  console.log(`[Synthesis] Approved: ${createdOrders.length} | Rejected: ${(review.rejected || []).length}`);
  return { approved: createdOrders, review };
}

async function createOrderFromSignal(approval, allSignals, marketContext, regimeDecision) {
  // Find the original signal
  const agentSignals = allSignals.find(a => a.agentId === approval.agentId);
  const signal = agentSignals?.signals?.find(s => s.symbol === approval.symbol);

  if (!signal) throw new Error(`Signal not found for ${approval.agentId}/${approval.symbol}`);

  const agent = await Agent.findOne({ agentId: approval.agentId });
  const instrument = await Instrument.findOne({ symbol: approval.symbol });

  const marketCap = instrument?.marketCap || 'LARGE';
  const portfolioSize = parseInt(process.env.PORTFOLIO_SIZE_INR) || 1000000;
  const maxPositionPct = parseFloat(process.env.MAX_POSITION_PCT) || 0.05;
  const positionMultiplier = approval.positionSizeMultiplier || 1.0;
  const capitalForTrade = portfolioSize * maxPositionPct * positionMultiplier;

  const { effectiveEntryPrice, slippageApplied } = applySlippage({
    entryPrice: signal.entryPrice,
    stopLoss: signal.stopLoss,
    marketCap,
  });

  const positionSizeShares = Math.floor(capitalForTrade / effectiveEntryPrice);

  const order = await Order.create({
    orderId: generateOrderId(approval.agentId),
    agentId: approval.agentId,
    agentName: agent?.name,
    agentVersion: agent?.version,
    symbol: approval.symbol,
    companyName: instrument?.companyName,
    stockType: instrument?.personality?.stockType,
    setup: signal.setup,
    entryDate: new Date(),
    entryPrice: signal.entryPrice,
    stopLoss: signal.stopLoss,
    target1: signal.target1,
    target2: signal.target2,
    riskReward: signal.riskReward,
    fitScoreAtEntry: signal.fitScore,
    fitFlags: signal.fitFlags || [],
    theoreticalEntryPrice: signal.entryPrice,
    effectiveEntryPrice,
    slippageApplied,
    positionSizePct: maxPositionPct * positionMultiplier * 100,
    positionSizeShares,
    capitalAtRisk: positionSizeShares * (signal.entryPrice - signal.stopLoss),
    entryReasoning: signal.reasoning,
    marketAtEntry: {
      niftyPrice: marketContext.niftyPrice,
      niftyBias: regimeDecision.regime,
      vix: marketContext.vix,
      fiiActivity: marketContext.fiiActivity,
      diiActivity: marketContext.diiActivity,
      sectorBias: marketContext.leadingSector,
      newsHeadlines: (marketContext.newsSnapshot?.[approval.symbol] || []).map(n => n.title).slice(0, 3),
      hasEarningsRisk: signal.earningsRisk,
    },
    synthesisApproved: true,
    synthesisNotes: approval.approvalReason,
  });

  console.log(`[Order] Created: ${order.orderId} — ${order.symbol} (${order.setup})`);
  return order;
}

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

module.exports = { runMorningRegime, runSignalReview };
```

---

## Step 3.7 — Daily Run State Model

**Why globals are wrong:** If the server restarts between 09:30 and 10:15 (deploy, crash, OOM), the globals are wiped and the 10:15 job runs blind. Each cron job should write a handoff document to MongoDB and the next job reads it. This is the "context reset + summary note" pattern from multi-agent research — a clean slate with a written brief, not an in-memory whisper.

**File: `src/models/DailyRunState.js`**

```javascript
const mongoose = require('mongoose');

// One document per trading day. Each cron job writes its output here.
// The next job reads from here instead of from memory.
const schema = new mongoose.Schema({
  date: { type: String, required: true, unique: true }, // "2026-04-04"

  // Written by 09:30 job (runSynthesisMorning)
  regime: String,
  regimeConfidence: Number,
  regimeReasoning: String,
  activeAgents: [String],
  dormantAgents: [String],
  maxOpenPositions: Number,
  riskNotes: String,
  sectorRestrictions: [String],

  // Sprint contract — pre-agreed approval criteria for today's signal review
  // Written by 09:30, enforced at 10:15 (see Sprint Contract section below)
  approvalCriteria: {
    minConfidence: Number,
    minRR: Number,
    mustAvoid: [String],
    mustHave: String,
    positionSizeOverride: String,
  },

  marketContextId: mongoose.Schema.Types.ObjectId, // ref to MarketContextHistory

  // Written by 09:45 job (runSubAgents)
  agentSignalIds: [mongoose.Schema.Types.ObjectId],
  signalsByAgent: mongoose.Schema.Types.Mixed,      // { agentId: [signals] }

  // Written by 10:15 job (runSynthesisReview)
  ordersCreated: [String],                          // orderId[]
  reviewComplete: { type: Boolean, default: false },

  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('DailyRunState', schema);
```

---

## Step 3.8 — Agent Runner Cron

**File: `src/cron/agentRunner.js`**

```javascript
const { runMorningRegime, runSignalReview } = require('../agents/synthesisAgent');
const { runSubAgent } = require('../agents/subAgent');
const Agent = require('../models/Agent');
const MarketContextHistory = require('../models/MarketContextHistory');
const DailyRunState = require('../models/DailyRunState');
const dayjs = require('dayjs');

function todayKey() {
  return dayjs().format('YYYY-MM-DD');
}

/**
 * 09:30 IST — Synthesis agent detects regime, writes handoff to MongoDB.
 * No globals. If this job never ran, 09:45 will detect it cleanly.
 */
async function runSynthesisMorning() {
  const today = todayKey();

  // Idempotent: if already ran today, skip
  const existing = await DailyRunState.findOne({ date: today });
  if (existing?.regime) {
    console.log(`[AgentRunner] Morning regime already run for ${today} — skipping`);
    return;
  }

  const marketContext = await MarketContextHistory.findOne().sort({ date: -1 });
  if (!marketContext) {
    console.error('[AgentRunner] No market context available — skipping');
    return;
  }

  const regimeDecision = await runMorningRegime(marketContext);

  // Write handoff document — 09:45 will read this
  await DailyRunState.findOneAndUpdate(
    { date: today },
    {
      $set: {
        date: today,
        regime: regimeDecision.regime,
        regimeConfidence: regimeDecision.regimeConfidence,
        regimeReasoning: regimeDecision.reasoning,
        activeAgents: regimeDecision.activeAgents,
        dormantAgents: regimeDecision.dormantAgents,
        maxOpenPositions: regimeDecision.maxOpenPositions,
        riskNotes: regimeDecision.riskNotes,
        sectorRestrictions: regimeDecision.sectorRestrictions || [],
        approvalCriteria: regimeDecision.approvalCriteria,  // sprint contract
        marketContextId: marketContext._id,
      },
    },
    { upsert: true, new: true }
  );

  console.log(`[AgentRunner] Regime written: ${regimeDecision.regime} | Active: ${regimeDecision.activeAgents.length} agents`);
}

/**
 * 09:45 IST — Active sub-agents scan. Reads handoff from MongoDB, not globals.
 */
async function runSubAgents() {
  const today = todayKey();
  const state = await DailyRunState.findOne({ date: today });

  if (!state?.regime) {
    console.error('[AgentRunner] No regime decision in DB for today — did 09:30 job run?');
    return;
  }

  if (state.signalsByAgent && Object.keys(state.signalsByAgent).length > 0) {
    console.log(`[AgentRunner] Sub-agents already ran today — skipping`);
    return;
  }

  const marketContext = await MarketContextHistory.findById(state.marketContextId);

  const agents = await Agent.find({
    agentId: { $in: state.activeAgents },
    status: 'ACTIVE',
  });

  console.log(`[AgentRunner] Running ${agents.length} active agents in parallel`);

  const allResults = await Promise.all(
    agents.map(agent =>
      runSubAgent(agent, { ...marketContext.toObject(), regime: state.regime })
    )
  );

  const validResults = allResults.filter(Boolean);

  // Collapse results into a by-agent map and save
  const signalsByAgent = {};
  for (const result of validResults) {
    signalsByAgent[result.agentId] = result.signals;
  }

  await DailyRunState.findOneAndUpdate(
    { date: today },
    { $set: { signalsByAgent, agentSignalIds: validResults.map(r => r.signalDocId) } }
  );

  console.log(`[AgentRunner] ${validResults.length} agents produced signals — written to DB`);
}

/**
 * 10:15 IST — Synthesis reviews signals. Reads everything from MongoDB.
 */
async function runSynthesisReview() {
  const today = todayKey();
  const state = await DailyRunState.findOne({ date: today });

  if (!state?.signalsByAgent || Object.keys(state.signalsByAgent).length === 0) {
    console.log('[AgentRunner] No signals in DB for today — skipping review');
    return;
  }

  if (state.reviewComplete) {
    console.log('[AgentRunner] Review already complete for today — skipping');
    return;
  }

  const marketContext = await MarketContextHistory.findById(state.marketContextId);

  // Reconstruct the signal list format that runSignalReview expects
  const allSignals = Object.entries(state.signalsByAgent).map(([agentId, signals]) => ({
    agentId,
    signals,
  }));

  const regimeDecision = {
    regime: state.regime,
    regimeConfidence: state.regimeConfidence,
    activeAgents: state.activeAgents,
    dormantAgents: state.dormantAgents,
    maxOpenPositions: state.maxOpenPositions,
    approvalCriteria: state.approvalCriteria,   // sprint contract passed in here
  };

  const { approved } = await runSignalReview(allSignals, marketContext, regimeDecision);

  await DailyRunState.findOneAndUpdate(
    { date: today },
    {
      $set: {
        ordersCreated: approved.map(o => o.orderId),
        reviewComplete: true,
      },
    }
  );

  console.log(`[AgentRunner] Review complete. ${approved.length} orders created.`);
}

module.exports = { runSynthesisMorning, runSubAgents, runSynthesisReview };
```

**Update `src/cron/dailyRunner.js` to add Phase 3 crons:**

```javascript
const { runSynthesisMorning, runSubAgents, runSynthesisReview } = require('./agentRunner');

// Add to startCrons():
cron.schedule('0 4 * * 1-5', withLock('synthesisMorning', runSynthesisMorning), { timezone: 'Asia/Kolkata' });  // 09:30
cron.schedule('15 4 * * 1-5', withLock('subAgents', runSubAgents), { timezone: 'Asia/Kolkata' });              // 09:45
cron.schedule('45 4 * * 1-5', withLock('synthesisReview', runSynthesisReview), { timezone: 'Asia/Kolkata' }); // 10:15
```

---

## Step 3.8 — AgentSignal Model

**File: `src/models/AgentSignal.js`**

```javascript
const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  date: { type: Date, default: Date.now, index: true },
  agentId: { type: String, index: true },
  symbolsScanned: Number,
  symbolsQualified: Number,
  signals: [{
    symbol: String,
    action: String,
    setup: String,
    confidence: Number,
    entryPrice: Number,
    stopLoss: Number,
    target1: Number,
    target2: Number,
    riskReward: Number,
    reasoning: String,
    earningsRisk: Boolean,
    fitScore: Number,
    fitFlags: [String],
  }],
  agentNotes: String,
  synthesisApproved: { type: Number, default: 0 },
  synthesisRejected: { type: Number, default: 0 },
  tokensUsed: Number,
  runDurationMs: Number,
});

module.exports = mongoose.model('AgentSignal', schema);
```

---

## Phase 3 Testing Checklist

```
□ Claude API key works — test with a simple message call
□ Sub-agent runs and returns valid JSON for at least one stock
□ Fit score returns 0 for ILLIQUID stocks
□ Fit score applies position size multiplier correctly for marginal stocks
□ Earnings risk flag propagates correctly into signal output
□ Synthesis morning call returns valid regime + active agent list
□ Synthesis respects diversity mandate (no 3 IT stocks approved)
□ Orders are created with slippage applied to entry price
□ Duplicate order prevention works (same agent + symbol = 409)
□ AgentSignal document saved after each agent run
□ SynthesisReview document saved after each review
□ Agent performance stats update when order is closed (from Phase 2 EOD cron)
□ parseJSON handles Claude responses with and without markdown fences
□ Graceful error handling: if one sub-agent fails, others continue
□ Token usage is logged for every Claude call
□ Cron jobs run in correct IST time sequence (09:30 before 09:45 before 10:15)

FIRST WEEK MANUAL REVIEW:
□ Read every signal generated — does the reasoning make sense?
□ Check if synthesis correctly rejects low-confidence signals
□ Verify earnings guard is blocking signals for upcoming-results stocks
□ Compare agent notes to actual market conditions
```

---

## Cost Management for Phase 3

```javascript
// Add to claudeClient.js — daily token budget tracker
const dailyTokens = { input: 0, output: 0, date: null };

function trackTokens(inputTokens, outputTokens) {
  const today = new Date().toISOString().split('T')[0];
  if (dailyTokens.date !== today) {
    dailyTokens.input = 0;
    dailyTokens.output = 0;
    dailyTokens.date = today;
  }
  dailyTokens.input += inputTokens;
  dailyTokens.output += outputTokens;

  const sonnetCost = (dailyTokens.input * 3 + dailyTokens.output * 15) / 1_000_000;
  const opusCost   = (dailyTokens.input * 5 + dailyTokens.output * 25) / 1_000_000;

  if (sonnetCost + opusCost > 2.0) { // $2 daily hard cap
    console.warn(`[Claude] Daily spend approaching $2.00 — check for runaway calls`);
  }
}
```
