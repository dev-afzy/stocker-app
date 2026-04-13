# Stock Analyst — Multi-Agent System Spec

> **Purpose of this document**: Hand this to Claude Code (or any LLM coder) as the complete implementation blueprint. Everything needed to build, test, and extend the system is here.

---

## 1. Vision

Build a multi-agent stock analysis system that:
- Runs **12 specialist agents in parallel** across 6 domains
- Each agent pair independently researches one dimension of a stock
- A **synthesis agent** aggregates all signals into a **win-probability score**
- Final output: a structured report with a BUY / HOLD / AVOID verdict + confidence band

The philosophy is probabilistic, not predictive. We are not trying to predict price. We are trying to **maximise the probability of a correct directional call** by gathering as much independent evidence as possible and resolving conflicts using weighted scoring.

---

## 2. System Name

**StockLens** — Multi-Agent Probabilistic Stock Analyser

---

## 3. Architecture Overview

```
Input: { symbol: "NTPC.NS", timeframe: "3M", exchange: "NSE" }
         |
         v
  ┌─────────────────────┐
  │   Orchestrator      │  — validates input, dispatches all agent groups
  └─────────────────────┘
         |
         | Promise.all() — all groups run in parallel
         |
  ┌──────┬──────┬──────┬──────┬──────┬──────┐
  │ G1   │ G2   │ G3   │ G4   │ G5   │ G6   │
  │ News │Finan-│Price │Future│Volume│Senti-│
  │      │cials │      │Plans │      │ment  │
  └──────┴──────┴──────┴──────┴──────┴──────┘
    A1,A2  A3,A4  A5,A6  A7,A8  A9,A10 A11,A12
         |
         | Each pair produces a DomainScore (see schema §6)
         |
  ┌─────────────────────┐
  │  Synthesis Agent    │  — weighted aggregation + conflict detection
  └─────────────────────┘
         |
  ┌─────────────────────┐
  │   Output Report     │  — structured JSON + human-readable summary
  └─────────────────────┘
```

---

## 4. Tech Stack

| Layer | Choice | Notes |
|-------|--------|-------|
| Runtime | Node.js 20+ | ESM modules |
| Language | TypeScript 5.x | strict mode |
| AI SDK | `@anthropic-ai/sdk` | claude-sonnet-4-5 for agents, claude-haiku-4-5 for scorers |
| Stock data | `yahoo-finance2` | NSE/BSE via .NS / .BO suffix |
| Web search | Brave Search API or Tavily API | for news + Reddit agents |
| Reddit | Reddit JSON API (no auth needed for read) | `reddit.com/r/IndianStockMarket/search.json` |
| HTTP | `node-fetch` or native fetch (Node 20) | |
| Queue | In-process `Promise.all` for now; upgrade to BullMQ if needed | |
| Storage | Local JSON files per run; upgrade to SQLite if needed | |
| CLI | `commander` | `stocklens analyze --symbol NTPC.NS --timeframe 3M` |

---

## 5. Project Structure

```
stocklens/
├── src/
│   ├── index.ts                  # CLI entry point
│   ├── orchestrator.ts           # dispatches all groups, collects results
│   ├── synthesizer.ts            # synthesis agent, final scoring
│   ├── reporter.ts               # formats final report
│   │
│   ├── agents/
│   │   ├── base.ts               # BaseAgent class, shared LLM call logic
│   │   ├── news/
│   │   │   ├── news-breadth.ts   # A1: scans many sources fast
│   │   │   └── news-depth.ts     # A2: deep-reads top 3 articles
│   │   ├── financials/
│   │   │   ├── pl-analyzer.ts    # A3: P&L, revenue, margins
│   │   │   └── balance-sheet.ts  # A4: debt, liquidity, ratios
│   │   ├── price/
│   │   │   ├── trend-agent.ts    # A5: moving averages, trend direction
│   │   │   └── pattern-agent.ts  # A6: chart patterns, support/resistance
│   │   ├── future-plans/
│   │   │   ├── guidance-agent.ts # A7: management guidance, targets
│   │   │   └── capex-agent.ts    # A8: capex plans, expansion, pipeline
│   │   ├── volume/
│   │   │   ├── flow-agent.ts     # A9: OBV, price-volume divergence
│   │   │   └── oi-agent.ts       # A10: open interest, FII/DII data
│   │   └── sentiment/
│   │       ├── reddit-agent.ts   # A11: Reddit r/IndianStockMarket
│   │       └── social-agent.ts   # A12: X/Twitter, StockTwits
│   │
│   ├── tools/
│   │   ├── yahoo-finance.ts      # yfinance wrapper: quote, history, info
│   │   ├── web-search.ts         # Brave/Tavily search wrapper
│   │   ├── reddit-search.ts      # Reddit JSON API reader
│   │   └── bse-nse.ts            # Direct NSE/BSE scrape for FII data
│   │
│   ├── scorer/
│   │   ├── domain-scorer.ts      # turns agent outputs into DomainScore
│   │   └── weights.ts            # configurable domain weights
│   │
│   ├── types/
│   │   ├── agent.ts              # AgentInput, AgentOutput interfaces
│   │   ├── score.ts              # DomainScore, FinalScore interfaces
│   │   └── report.ts             # FinalReport interface
│   │
│   └── config.ts                 # API keys, model names, timeouts
│
├── outputs/                      # one JSON file per analysis run
├── prompts/                      # prompt templates per agent (optional)
├── .env                          # API keys (never commit)
├── package.json
├── tsconfig.json
└── README.md
```

---

## 6. Core Type Definitions

These are the contracts between every layer. Implement these first.

```typescript
// types/agent.ts

export interface AgentInput {
  symbol: string;          // "NTPC.NS"
  companyName: string;     // "NTPC Limited"
  exchange: "NSE" | "BSE";
  timeframe: "1W" | "1M" | "3M" | "6M" | "1Y";
  currentPrice: number;
  runId: string;           // unique per analysis run
}

export interface AgentOutput {
  agentId: string;         // "news-breadth", "pl-analyzer", etc.
  domain: DomainName;
  signal: "bullish" | "bearish" | "neutral" | "conflicted";
  score: number;           // -1.0 (strong bear) to +1.0 (strong bull)
  confidence: number;      // 0.0 to 1.0
  summary: string;         // 2-3 sentence human-readable finding
  evidence: EvidenceItem[];
  dataFreshness: string;   // ISO timestamp of freshest data point used
  flags: string[];         // e.g. ["EARNINGS_SOON", "HIGH_DEBT", "PROMOTER_SELLING"]
  rawData?: unknown;       // raw API response for debugging
}

export interface EvidenceItem {
  source: string;          // "Yahoo Finance", "Reddit", "Economic Times"
  url?: string;
  excerpt: string;         // max 200 chars
  weight: number;          // 0.0 to 1.0 — how much this moved the score
}

export type DomainName =
  | "news"
  | "financials"
  | "price"
  | "future-plans"
  | "volume"
  | "sentiment";
```

```typescript
// types/score.ts

export interface DomainScore {
  domain: DomainName;
  weight: number;          // see weights.ts
  agentOutputs: AgentOutput[];
  consensusSignal: "bullish" | "bearish" | "neutral" | "conflicted";
  consensusScore: number;  // average of agent scores, weighted by confidence
  disagreementFlag: boolean; // true if agents disagree by > 0.5 on score
  topEvidence: EvidenceItem[];
}

export interface FinalScore {
  symbol: string;
  analysedAt: string;      // ISO timestamp
  winProbability: number;  // 0.0 to 1.0
  verdict: "STRONG_BUY" | "BUY" | "HOLD" | "AVOID" | "STRONG_AVOID";
  confidenceBand: { low: number; high: number }; // e.g. { low: 0.58, high: 0.74 }
  domainScores: DomainScore[];
  keyBullishFactors: string[];
  keyBearishFactors: string[];
  criticalRisks: string[];  // must-read risks, even for bullish verdict
  entrySignals: string[];
  exitSignals: string[];
  nextCatalysts: string[];  // upcoming events that could move the stock
  disclaimer: string;
}
```

---

## 7. Domain Weights

Stored in `src/scorer/weights.ts`. These are defaults — make them configurable via CLI flags.

```typescript
export const DEFAULT_WEIGHTS: Record<DomainName, number> = {
  "financials":    0.25,  // most reliable, slow-moving signal
  "price":         0.20,  // technical momentum
  "news":          0.20,  // near-term catalyst signal
  "future-plans":  0.15,  // management credibility + pipeline
  "volume":        0.10,  // smart money signal
  "sentiment":     0.10,  // crowd signal, contrarian indicator at extremes
};
// Weights must sum to 1.0
```

**Win probability formula:**

```
rawScore = Σ (domainWeight × domainConsensusScore)   // range: -1 to +1
winProbability = (rawScore + 1) / 2                   // normalise to 0..1
```

Then apply confidence discount:
```
avgConfidence = Σ (domainWeight × domainConfidence)
adjustedWinProb = 0.5 + (winProbability - 0.5) × avgConfidence
```

If `adjustedWinProb > 0.65` → BUY, `> 0.72` → STRONG_BUY, `< 0.40` → AVOID, `< 0.33` → STRONG_AVOID, else HOLD.

---

## 8. Agent Specifications

### Group 1 — News Agents

**A1: news-breadth** (`agents/news/news-breadth.ts`)

- Role: Scan the latest 15–20 news headlines about the company. Find the dominant narrative (positive/negative/mixed). Fast, wide scan.
- Tools: `web-search` with queries: `"{companyName} stock news"`, `"{symbol} NSE latest"`, `"{companyName} quarterly results"`
- Data sources: Economic Times, Moneycontrol, Business Standard, LiveMint, NSE announcements
- LLM task: Given headlines + snippets, rate the overall news sentiment and identify the top 3 headline themes
- Output flags to check for: `REGULATORY_ACTION`, `MANAGEMENT_CHANGE`, `EARNINGS_MISS`, `EARNINGS_BEAT`, `GOVT_ORDER`, `CAPEX_ANNOUNCEMENT`
- Model: claude-haiku-4-5 (fast scan)

**A2: news-depth** (`agents/news/news-depth.ts`)

- Role: Deep-read the top 3 most significant articles (full text). Extract specific numbers, quotes, and analyst opinions.
- Tools: `web-search` (get URLs), then `web-fetch` each article URL
- Focus: Analyst price targets, specific guidance numbers, management quotes, order book updates
- LLM task: Extract structured data — any numbers mentioned (revenue guidance, order value, capacity), any named analyst opinions, any forward-looking statements
- Model: claude-sonnet-4-5 (needs more reasoning)
- Note: Respect copyright — extract facts and numbers, not full article text

---

### Group 2 — Financials Agents

**A3: pl-analyzer** (`agents/financials/pl-analyzer.ts`)

- Role: Analyse the last 4–8 quarters of P&L data. Identify revenue trend, margin expansion/compression, profit quality.
- Tools: `yahoo-finance.getFinancials(symbol)` — returns income statement
- Metrics to compute:
  - Revenue CAGR (4Q, 8Q)
  - EBITDA margin trend
  - Net profit margin trend
  - EPS growth rate
  - Operating leverage (revenue growth vs profit growth)
- LLM task: Given computed metrics, write a 3-sentence fundamental assessment + assign a score
- Flags: `MARGIN_EXPANSION`, `MARGIN_COMPRESSION`, `REVENUE_STAGNATION`, `EARNINGS_ACCELERATION`

**A4: balance-sheet** (`agents/financials/balance-sheet.ts`)

- Role: Analyse balance sheet health. Focus on debt levels, interest coverage, working capital, promoter pledging.
- Tools: `yahoo-finance.getBalanceSheet(symbol)`, `bse-nse.getPromoterData(symbol)` (NSE announcements)
- Metrics to compute:
  - Debt-to-equity ratio
  - Interest coverage ratio (EBIT / Interest expense)
  - Current ratio
  - Cash and equivalents vs short-term debt
  - Promoter shareholding % and pledge %
- Flags: `HIGH_DEBT`, `PROMOTER_PLEDGING`, `CASH_RICH`, `DEBT_REDUCTION`, `RIGHTS_ISSUE_RISK`

---

### Group 3 — Price / Historical Data Agents

**A5: trend-agent** (`agents/price/trend-agent.ts`)

- Role: Determine the macro price trend using moving averages and momentum indicators.
- Tools: `yahoo-finance.getHistory(symbol, { period: "1y" })`
- Compute (in code, not LLM):
  - 20, 50, 200 DMA
  - Price vs each DMA (above/below)
  - 52-week high/low proximity
  - RSI (14-day)
  - MACD signal
  - Trend direction: "uptrend" if 20 > 50 > 200, "downtrend" if 20 < 50 < 200
- LLM task: Interpret the computed indicators into a 2-sentence trend summary
- Flags: `GOLDEN_CROSS`, `DEATH_CROSS`, `OVERSOLD`, `OVERBOUGHT`, `52W_BREAKOUT`, `52W_BREAKDOWN`

**A6: pattern-agent** (`agents/price/pattern-agent.ts`)

- Role: Identify chart patterns and key support/resistance levels from last 90 days of daily OHLCV data.
- Tools: `yahoo-finance.getHistory(symbol, { period: "90d" })`
- Detect (in code):
  - Support levels (recent swing lows, round numbers)
  - Resistance levels (recent swing highs)
  - Volume-confirmed breakouts/breakdowns
  - Price range contraction (potential squeeze)
  - Distance from current price to nearest support/resistance
- LLM task: Given support/resistance levels and recent price action, write entry/exit signals
- Output: Specific price levels (not vague descriptions)

---

### Group 4 — Future Plans Agents

**A7: guidance-agent** (`agents/future-plans/guidance-agent.ts`)

- Role: Extract management guidance from earnings calls, investor presentations, and annual reports.
- Tools: `web-search` with: `"{companyName} management guidance FY26 FY27"`, `"{companyName} investor presentation 2025"`, `"{companyName} concall transcript"`
- Extract: Revenue guidance, capacity addition plans, margin targets, return ratios targets
- Compare guidance vs recent delivery (are they beating/missing their own guidance?)
- Flags: `GUIDANCE_UPGRADE`, `GUIDANCE_DOWNGRADE`, `CONSISTENT_DELIVERY`, `GUIDANCE_MISS_HISTORY`

**A8: capex-agent** (`agents/future-plans/capex-agent.ts`)

- Role: Analyse the company's capital expenditure pipeline. Is money being invested for growth?
- Tools: `web-search` with: `"{companyName} capex expansion 2025 2026"`, `"{companyName} new plant order"`, `yahoo-finance.getCashFlow(symbol)`
- Assess: Capex as % of revenue, growth vs maintenance capex, project timelines, funding source (debt vs internal accruals)
- For PSU stocks (like NTPC): government allocation, ministry targets, budget support
- Flags: `LARGE_CAPEX_CYCLE`, `GOVT_BACKED_CAPEX`, `CAPEX_FUNDED_BY_DEBT`, `ORDER_BOOK_STRONG`

---

### Group 5 — Volume Agents

**A9: flow-agent** (`agents/volume/flow-agent.ts`)

- Role: Analyse price-volume relationship to detect smart money accumulation or distribution.
- Tools: `yahoo-finance.getHistory(symbol, { period: "90d" })` for daily OHLCV
- Compute (in code):
  - On-Balance Volume (OBV) trend
  - Volume on up days vs down days (last 20 sessions)
  - Relative volume (today's volume vs 20-day avg)
  - Price-volume divergence detection (price up, volume falling = weak)
- LLM task: Interpret volume data, flag accumulation or distribution patterns
- Flags: `ACCUMULATION`, `DISTRIBUTION`, `VOLUME_BREAKOUT`, `LOW_VOLUME_DRIFT`

**A10: oi-agent** (`agents/volume/oi-agent.ts`)

- Role: Analyse FII/DII activity and, if available, F&O open interest.
- Tools:
  - `bse-nse.getFIIDIIData(symbol)` — parse NSE FII/DII activity page
  - `web-search` for `"{companyName} FII buying selling"`, `"{symbol} bulk deals block deals"`
  - `yahoo-finance.getOptions(symbol)` if available
- Metrics: FII net buying/selling trend (last 30 days), DII activity, put-call ratio if available, bulk deal history
- Flags: `FII_BUYING`, `FII_SELLING`, `DII_SUPPORT`, `BULK_DEAL_PROMOTER_SELL`, `HIGH_PCR` (bearish), `LOW_PCR` (bullish)

---

### Group 6 — Sentiment Agents

**A11: reddit-agent** (`agents/sentiment/reddit-agent.ts`)

- Role: Sample what retail investors on Indian stock forums are saying about the stock.
- Tools: `reddit-search.search(symbol)` — queries:
  - `https://www.reddit.com/r/IndianStockMarket/search.json?q={symbol}&sort=new&limit=25`
  - `https://www.reddit.com/r/IndianStreetBets/search.json?q={companyName}&sort=new&limit=25`
- Extract: Post titles, top comments. Do NOT fetch full threads (rate limit).
- LLM task: Classify the overall tone (bullish/bearish/FOMO/panic), identify specific concerns being raised by retail investors, note if sentiment is at an extreme (contrarian signal)
- Important: **Retail extremes are contrarian signals.** Extreme Reddit euphoria = caution. Extreme Reddit despair = possible opportunity.
- Flags: `RETAIL_FOMO`, `RETAIL_PANIC`, `SPECIFIC_CONCERN_RAISED`, `EARNINGS_SPECULATION`

**A12: social-agent** (`agents/sentiment/social-agent.ts`)

- Role: Broader social media scan — X/Twitter, StockTwits, financial YouTube titles.
- Tools: `web-search` with: `"{symbol} stock site:twitter.com OR site:stocktwits.com"`, `"{companyName} stock analysis site:youtube.com"`
- Extract: Analyst/influencer opinions, trending narratives, any viral news that Reddit hasn't picked up yet
- Flags: `ANALYST_UPGRADE_SOCIAL`, `ANALYST_DOWNGRADE_SOCIAL`, `VIRAL_NEGATIVE_NEWS`

---

## 9. Synthesis Agent

**File**: `src/synthesizer.ts`

This is the most important agent. It receives all 6 `DomainScore` objects and produces the `FinalScore`.

### Synthesis prompt structure

```
You are a senior equity analyst. You have received independent research from 6 specialist teams:

1. NEWS: [score, signal, evidence summary]
2. FINANCIALS: [score, signal, evidence summary]
3. PRICE: [score, signal, evidence summary]
4. FUTURE PLANS: [score, signal, evidence summary]
5. VOLUME: [score, signal, evidence summary]
6. SENTIMENT: [score, signal, evidence summary]

Weights: News 20%, Financials 25%, Price 20%, Future Plans 15%, Volume 10%, Sentiment 10%

Computed weighted score: {rawScore}
Computed win probability: {winProbability}

Your tasks:
1. Review if any domain signal conflicts with the majority — resolve or flag it
2. Check for "veto conditions" that override the score (see below)
3. Identify the top 3 bullish factors and top 3 bearish factors
4. List critical risks that a buyer MUST know, even if the verdict is BUY
5. Suggest specific entry/exit price levels based on the price agent data
6. List upcoming catalysts (earnings date, dividend date, project completion)
7. Write a 4-5 sentence synthesis paragraph
8. Confirm or adjust the verdict

Output as JSON matching the FinalScore schema.
```

### Veto conditions (override score regardless of weighted result)

Even if the weighted score is bullish, issue `STRONG_AVOID` if:
- Promoter pledging > 50% of their holding
- Debt-to-equity > 3 AND interest coverage < 1.5
- Active SEBI investigation or fraud allegation in news
- Stock price already up > 40% in 30 days (likely priced in)

Even if the weighted score is bearish, issue `HOLD` (not AVOID) if:
- Strong government backing confirmed (for PSU stocks)
- Exceptional capex pipeline with locked-in revenue (order book > 3x revenue)

---

## 10. BaseAgent Implementation

All agents extend this class:

```typescript
// agents/base.ts
import Anthropic from "@anthropic-ai/sdk";
import { AgentInput, AgentOutput, DomainName } from "../types/agent.js";

export abstract class BaseAgent {
  protected client: Anthropic;
  protected agentId: string;
  protected domain: DomainName;

  constructor(agentId: string, domain: DomainName) {
    this.client = new Anthropic();
    this.agentId = agentId;
    this.domain = domain;
  }

  abstract run(input: AgentInput): Promise<AgentOutput>;

  protected async callLLM(
    systemPrompt: string,
    userMessage: string,
    model: "claude-sonnet-4-5" | "claude-haiku-4-5" = "claude-haiku-4-5"
  ): Promise<string> {
    const response = await this.client.messages.create({
      model,
      max_tokens: 1024,
      system: systemPrompt,
      messages: [{ role: "user", content: userMessage }],
    });
    return response.content[0].type === "text" ? response.content[0].text : "";
  }

  protected buildBaseOutput(
    signal: AgentOutput["signal"],
    score: number,
    confidence: number,
    summary: string,
    evidence: AgentOutput["evidence"],
    flags: string[] = []
  ): AgentOutput {
    return {
      agentId: this.agentId,
      domain: this.domain,
      signal,
      score: Math.max(-1, Math.min(1, score)),      // clamp to -1..1
      confidence: Math.max(0, Math.min(1, confidence)), // clamp to 0..1
      summary,
      evidence,
      dataFreshness: new Date().toISOString(),
      flags,
    };
  }
}
```

---

## 11. Orchestrator

```typescript
// orchestrator.ts
import { AgentInput, AgentOutput } from "./types/agent.js";
import { DomainScore } from "./types/score.js";
import { DEFAULT_WEIGHTS } from "./scorer/weights.js";
import { computeDomainScore } from "./scorer/domain-scorer.js";

// Import all agents
import { NewsBreadthAgent } from "./agents/news/news-breadth.js";
import { NewsDepthAgent } from "./agents/news/news-depth.js";
// ... import all 12 agents

export async function runOrchestrator(input: AgentInput): Promise<DomainScore[]> {
  console.log(`[Orchestrator] Starting analysis for ${input.symbol}`);
  const start = Date.now();

  // Run all 6 groups in parallel
  const [newsResults, financialsResults, priceResults, futurePlansResults, volumeResults, sentimentResults] =
    await Promise.allSettled([
      // Group 1: News
      Promise.all([
        new NewsBreadthAgent().run(input),
        new NewsDepthAgent().run(input),
      ]),
      // Group 2: Financials
      Promise.all([
        new PLAnalyzerAgent().run(input),
        new BalanceSheetAgent().run(input),
      ]),
      // Group 3: Price
      Promise.all([
        new TrendAgent().run(input),
        new PatternAgent().run(input),
      ]),
      // Group 4: Future Plans
      Promise.all([
        new GuidanceAgent().run(input),
        new CapexAgent().run(input),
      ]),
      // Group 5: Volume
      Promise.all([
        new FlowAgent().run(input),
        new OIAgent().run(input),
      ]),
      // Group 6: Sentiment
      Promise.all([
        new RedditAgent().run(input),
        new SocialAgent().run(input),
      ]),
    ]);

  console.log(`[Orchestrator] All agents completed in ${Date.now() - start}ms`);

  // Convert settled results to domain scores
  // Handle failures gracefully — a failed agent doesn't kill the run
  const domainScores = [
    computeDomainScore("news", extractResults(newsResults), DEFAULT_WEIGHTS.news),
    computeDomainScore("financials", extractResults(financialsResults), DEFAULT_WEIGHTS.financials),
    computeDomainScore("price", extractResults(priceResults), DEFAULT_WEIGHTS.price),
    computeDomainScore("future-plans", extractResults(futurePlansResults), DEFAULT_WEIGHTS["future-plans"]),
    computeDomainScore("volume", extractResults(volumeResults), DEFAULT_WEIGHTS.volume),
    computeDomainScore("sentiment", extractResults(sentimentResults), DEFAULT_WEIGHTS.sentiment),
  ];

  return domainScores;
}

function extractResults(settled: PromiseSettledResult<AgentOutput[]>): AgentOutput[] {
  if (settled.status === "fulfilled") return settled.value;
  console.warn("[Orchestrator] Agent group failed:", settled.reason);
  return [];
}
```

---

## 12. CLI Interface

```bash
# Basic analysis
stocklens analyze --symbol NTPC.NS --timeframe 3M

# With custom weights
stocklens analyze --symbol RELIANCE.NS --timeframe 1M \
  --weight-financials 0.30 \
  --weight-sentiment 0.05

# Output options
stocklens analyze --symbol HDFCBANK.NS --format json --output ./reports/
stocklens analyze --symbol TCS.NS --format markdown

# Run only specific domains
stocklens analyze --symbol INFY.NS --domains news,price,volume

# Compare multiple stocks
stocklens compare --symbols NTPC.NS,TATAPOWER.NS,ADANIGREEN.NS
```

---

## 13. Output Report Format

```json
{
  "symbol": "NTPC.NS",
  "companyName": "NTPC Limited",
  "analysedAt": "2026-04-03T09:30:00.000Z",
  "winProbability": 0.67,
  "verdict": "BUY",
  "confidenceBand": { "low": 0.59, "high": 0.74 },
  "domainScores": [
    {
      "domain": "financials",
      "weight": 0.25,
      "consensusSignal": "bullish",
      "consensusScore": 0.72,
      "disagreementFlag": false,
      "topEvidence": [...]
    }
  ],
  "keyBullishFactors": [
    "Q3 FY26 net profit up 8.4% YoY, margins expanding",
    "87,809 MW total capacity — 8 GW renewable target by FY27",
    "Price above 200 DMA, golden cross forming"
  ],
  "keyBearishFactors": [
    "Debt/equity at 1.09 — above comfort zone",
    "FII net sellers for 3 consecutive months",
    "Revenue growth only 5% — below sector peers"
  ],
  "criticalRisks": [
    "Static IP SEBI mandate from April 2026 increases algo trading compliance cost",
    "Coal price sensitivity — 60% capacity still thermal"
  ],
  "entrySignals": [
    "Buy above ₹352 (confirmed breakout from 3-month range)",
    "Accumulate on dips to ₹330-335 (200 DMA support)"
  ],
  "exitSignals": [
    "Exit if price falls below ₹315 (52-week support breaks)",
    "Take partial profits at ₹395 (52-week high resistance)"
  ],
  "nextCatalysts": [
    "Q4 FY26 results: May 15, 2026",
    "NTPC Green Energy capacity addition announcement expected Q1 FY27",
    "Union Budget infrastructure allocation (Feb 2027)"
  ],
  "synthesisParagraph": "NTPC presents a moderately bullish risk/reward at current levels...",
  "disclaimer": "This analysis is for informational purposes only and does not constitute financial advice."
}
```

---

## 14. Error Handling Strategy

- Each agent runs inside a try-catch. A failed agent returns a neutral placeholder output with `confidence: 0.1` so it barely affects the final score.
- If all agents in a domain fail, that domain is excluded from weighting and remaining weights are normalised to sum to 1.0.
- Log all errors to `outputs/errors-{runId}.log` for debugging.
- Never throw from the orchestrator — it should always produce an output, even a low-confidence one.

---

## 15. Rate Limiting & Cost Controls

| API | Free limit | Strategy |
|-----|-----------|----------|
| Yahoo Finance | Unofficial, no hard limit | Add 500ms delay between calls, use caching |
| Brave Search | 2000/month free | Cache identical queries for 1hr |
| Anthropic API | Pay per token | Use haiku for scorers, sonnet for deep agents only |
| Reddit JSON | Public, unauthenticated | Max 25 results per query, 1 req/sec |
| NSE scrape | No official limit | Polite delay, no hammering |

Estimated token cost per full run: ~15,000–25,000 tokens (~$0.05–0.12 per analysis on claude-haiku-4-5, ~$0.30–0.60 if all agents use claude-sonnet-4-5).

Recommended: Use haiku for A1, A5, A6, A9, A11, A12 (data-heavy, less reasoning). Use sonnet for A2, A3, A4, A7, A8, A10 (needs nuanced interpretation). Use sonnet for synthesizer always.

---

## 16. Implementation Phases

### Phase 1 — Core skeleton (3-4 hours)
- [ ] Project setup: TypeScript, ESM, `@anthropic-ai/sdk`, `yahoo-finance2`
- [ ] Define all types in `src/types/`
- [ ] Implement `BaseAgent`
- [ ] Implement `yahoo-finance.ts` tool (quote + history + financials)
- [ ] Implement `orchestrator.ts` skeleton (runs 2 agents, logs output)
- [ ] Implement `domain-scorer.ts`
- [ ] CLI with `commander` — `analyze` command

### Phase 2 — Financials + Price agents (2-3 hours)
- [ ] A3: pl-analyzer (pure yfinance data)
- [ ] A4: balance-sheet (pure yfinance data)
- [ ] A5: trend-agent (compute indicators in code)
- [ ] A6: pattern-agent (support/resistance detection)
- [ ] Test with NTPC.NS end-to-end

### Phase 3 — News + Future Plans agents (2-3 hours)
- [ ] Implement `web-search.ts` tool (Brave Search or Tavily)
- [ ] A1: news-breadth
- [ ] A2: news-depth (add web-fetch)
- [ ] A7: guidance-agent
- [ ] A8: capex-agent

### Phase 4 — Volume + Sentiment agents (2 hours)
- [ ] A9: flow-agent (OBV computation)
- [ ] A10: oi-agent (NSE FII/DII scrape)
- [ ] Implement `reddit-search.ts` tool
- [ ] A11: reddit-agent
- [ ] A12: social-agent

### Phase 5 — Synthesis + Report (2 hours)
- [ ] Implement `synthesizer.ts` (synthesis agent with veto logic)
- [ ] Implement `reporter.ts` (markdown + JSON output)
- [ ] Wire full end-to-end: input → all 12 agents → synthesis → report
- [ ] Add MCP server wrapper (expose as Claude Desktop tool)

### Phase 6 — Polish (1-2 hours)
- [ ] Add `compare` command (run multiple stocks, rank by win probability)
- [ ] Add progress indicators (which agents are running)
- [ ] Cache layer for yfinance responses
- [ ] Unit tests for domain-scorer and win-probability formula

---

## 17. MCP Server Wrapper (Phase 5 addition)

After the core system works, wrap it as an MCP server so Claude Desktop can call it:

```typescript
// mcp-server.ts
server.tool(
  "analyze_stock",
  "Run full multi-agent probabilistic analysis on an Indian stock",
  {
    symbol: z.string().describe("NSE/BSE symbol e.g. NTPC.NS, RELIANCE.NS"),
    timeframe: z.enum(["1W", "1M", "3M", "6M", "1Y"]).default("3M"),
  },
  async ({ symbol, timeframe }) => {
    const report = await runFullAnalysis(symbol, timeframe);
    return { content: [{ type: "text", text: JSON.stringify(report, null, 2) }] };
  }
);

server.tool(
  "compare_stocks",
  "Compare multiple stocks by win probability",
  {
    symbols: z.array(z.string()).min(2).max(5),
    timeframe: z.enum(["1M", "3M", "6M"]).default("3M"),
  },
  async ({ symbols, timeframe }) => {
    const reports = await Promise.all(symbols.map(s => runFullAnalysis(s, timeframe)));
    const ranked = reports.sort((a, b) => b.winProbability - a.winProbability);
    return { content: [{ type: "text", text: JSON.stringify(ranked, null, 2) }] };
  }
);
```

---

## 18. Key Design Decisions & Rationale

**Why 2 agents per domain, not 1?**
Two agents with slightly different focuses create natural cross-checking. A1 (breadth) finds the dominant narrative; A2 (depth) verifies it with actual numbers. If A1 says "negative news" but A2 finds the headline was misleading, `disagreementFlag` is set and the synthesis agent gives it lower confidence. Single-agent domains have higher hallucination risk.

**Why not use LLM agents for all computation?**
Technical indicators (RSI, OBV, MACD, support/resistance) are pure math. Doing them in code is faster, cheaper, and deterministic. LLMs are only used where natural language interpretation is needed — reading articles, synthesising narratives, making final judgements.

**Why is sentiment only 10% weight?**
Retail sentiment is noisy and often wrong at extremes. It is used primarily as a contrarian signal (extreme Reddit euphoria = risk-off). Financials and price together carry 45% because they are the most auditable data sources.

**Why `Promise.allSettled` not `Promise.all`?**
A single failing agent (e.g., Reddit rate limit) should not abort the entire analysis. `allSettled` lets us capture partial results and produce a lower-confidence report rather than crashing.

---

## 19. Environment Variables

```bash
# .env (never commit this)
ANTHROPIC_API_KEY=sk-ant-...
BRAVE_SEARCH_API_KEY=...         # or TAVILY_API_KEY=...
ALPHA_VANTAGE_API_KEY=...        # optional fallback
NODE_ENV=development

# Optional tuning
DEFAULT_TIMEFRAME=3M
LOG_LEVEL=info                   # debug | info | warn | error
CACHE_TTL_MINUTES=60             # how long to cache yfinance responses
MAX_CONCURRENT_AGENTS=12         # reduce if hitting API rate limits
```

---

## 20. What "Maximising the Win" Means

This system does not predict stock prices. It cannot. What it does:

1. **Aggregates independent signals** — each domain is an independent view. When all 6 domains agree, confidence is high. When they disagree, the confidence band widens and you should think twice.

2. **Quantifies uncertainty** — the confidence band (`low: 0.58, high: 0.74`) tells you how much to trust the score. A narrow band (±0.05) means strong consensus. A wide band (±0.15) means conflicted signals.

3. **Forces discipline** — by reading critical risks even for BUY verdicts, you go in with eyes open. Most losses come from ignoring known risks.

4. **Surfaces what you might miss** — running 12 parallel agents means you're less likely to miss a bearish signal hidden in volume data while fixated on strong fundamentals.

The output is a **probability-weighted starting point** for your own judgement, not a trading signal. Combine with your own conviction, position sizing rules, and stop-loss discipline.

---

*Generated for StockLens v1.0 — share with Claude Code to implement*