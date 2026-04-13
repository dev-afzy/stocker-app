// ── Orchestrator — runs all agents in parallel ────────────────────────────────

import { randomUUID } from "crypto"
import type { AgentInput, FinalScore } from "./types.js"
import { fetchGrowwHistory, fetchNseData } from "./data.js"
import { runTrendAgent, runPatternAgent, runFlowAgent, runNewsBreadthAgent, runRedditAgent, runFundamentalsAgent } from "./agents.js"
import { computeDomainScore, DEFAULT_WEIGHTS } from "./scorer.js"
import { synthesize } from "./synthesizer.js"

// Convert "RELIANCE.NS" → { symbol: "RELIANCE", exchange: "NSE" }
function parseSymbol(s: string): { symbol: string; exchange: string } {
  if (s.endsWith(".NS")) return { symbol: s.slice(0, -3).toUpperCase(), exchange: "NSE" }
  if (s.endsWith(".BO")) return { symbol: s.slice(0, -3).toUpperCase(), exchange: "BSE" }
  return { symbol: s.toUpperCase(), exchange: "NSE" }
}

export interface AnalysisOptions {
  timeframe?: string
  verbose?: boolean
}

export async function runAnalysis(rawSymbol: string, options: AnalysisOptions = {}): Promise<FinalScore> {
  const { symbol, exchange } = parseSymbol(rawSymbol)
  const timeframe = options.timeframe ?? "3M"
  const runId = randomUUID().slice(0, 8)

  if (options.verbose) console.error(`[StockLens ${runId}] Starting analysis: ${symbol} on ${exchange}`)

  // ── Fetch data concurrently ────────────────────────────────────────────────
  const daysMap: Record<string, number> = { "1W": 60, "1M": 90, "3M": 180, "6M": 270, "1Y": 400 }
  const days = daysMap[timeframe] ?? 400

  const [candles, nseData] = await Promise.all([
    fetchGrowwHistory(symbol, exchange, days),
    fetchNseData(symbol),
  ])

  if (candles.length === 0) throw new Error(`No price data available for ${symbol} on ${exchange}`)

  const currentPrice = candles[candles.length - 1].close
  const companyName = nseData.companyName ?? symbol

  const agentInput: AgentInput = { symbol, exchange, companyName, timeframe, currentPrice, runId }

  if (options.verbose) console.error(`[StockLens ${runId}] Got ${candles.length} candles, price ₹${currentPrice}. Running agents...`)

  // ── Run all agents in parallel ─────────────────────────────────────────────
  const [trendResult, patternResult, flowResult, newsResult, redditResult, fundamentalsResult] = await Promise.allSettled([
    runTrendAgent(agentInput, candles),
    runPatternAgent(agentInput, candles),
    runFlowAgent(agentInput, candles),
    runNewsBreadthAgent(agentInput),
    runRedditAgent(agentInput),
    runFundamentalsAgent(agentInput, nseData),
  ])

  const settled = (r: PromiseSettledResult<Awaited<ReturnType<typeof runTrendAgent>>>) =>
    r.status === "fulfilled" ? r.value : null

  const trendOutput = settled(trendResult)
  const patternOutput = settled(patternResult)
  const flowOutput = settled(flowResult)
  const newsOutput = settled(newsResult)
  const redditOutput = settled(redditResult)
  const fundamentalsOutput = settled(fundamentalsResult)

  if (options.verbose) {
    console.error(`[StockLens ${runId}] Agents complete. Building domain scores...`)
  }

  // ── Build domain scores ────────────────────────────────────────────────────
  const priceDomain = computeDomainScore(
    "price",
    [trendOutput, patternOutput].filter(Boolean) as Awaited<ReturnType<typeof runTrendAgent>>[],
    DEFAULT_WEIGHTS.price
  )
  const volumeDomain = computeDomainScore(
    "volume",
    [flowOutput].filter(Boolean) as Awaited<ReturnType<typeof runTrendAgent>>[],
    DEFAULT_WEIGHTS.volume
  )
  const newsDomain = computeDomainScore(
    "news",
    [newsOutput].filter(Boolean) as Awaited<ReturnType<typeof runTrendAgent>>[],
    DEFAULT_WEIGHTS.news
  )
  const sentimentDomain = computeDomainScore(
    "sentiment",
    [redditOutput].filter(Boolean) as Awaited<ReturnType<typeof runTrendAgent>>[],
    DEFAULT_WEIGHTS.sentiment
  )
  const financialsDomain = computeDomainScore(
    "financials",
    [fundamentalsOutput].filter(Boolean) as Awaited<ReturnType<typeof runTrendAgent>>[],
    DEFAULT_WEIGHTS.financials
  )

  const domainScores = [financialsDomain, priceDomain, newsDomain, volumeDomain, sentimentDomain]

  if (options.verbose) console.error(`[StockLens ${runId}] Running synthesis...`)

  // ── Synthesize ─────────────────────────────────────────────────────────────
  return synthesize(agentInput, domainScores)
}
