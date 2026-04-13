// ── All 5 domain agents ───────────────────────────────────────────────────────

import Anthropic from "@anthropic-ai/sdk"
import type { AgentInput, AgentOutput, Candle, NseData } from "./types.js"
import { analysePriceData, volumeAnalysis } from "./indicators.js"
import { fetchNewsForSymbol, fetchRedditPosts } from "./data.js"

const client = new Anthropic()

// ── Haiku helper ──────────────────────────────────────────────────────────────

async function callHaiku(system: string, user: string): Promise<string> {
  const res = await client.messages.create({
    model: "claude-haiku-4-5-20251001",
    max_tokens: 800,
    system,
    messages: [{ role: "user", content: user }],
  })
  return res.content[0].type === "text" ? res.content[0].text : ""
}

// ── Neutral placeholder (when agent fails) ────────────────────────────────────

function neutralOutput(agentId: string, domain: AgentOutput["domain"], reason: string): AgentOutput {
  return { agentId, domain, signal: "neutral", score: 0, confidence: 0.1, summary: `Agent unavailable: ${reason}`, evidence: [], flags: [], dataFreshness: new Date().toISOString() }
}

// ── A5: Trend Agent ───────────────────────────────────────────────────────────

export async function runTrendAgent(input: AgentInput, candles: Candle[]): Promise<AgentOutput> {
  try {
    const p = analysePriceData(candles)
    if (!p) return neutralOutput("trend-agent", "price", "insufficient candle data")

    const score = (p.trendScore * 0.5 + p.momentumScore * 0.5)

    const evidence = [
      { source: "Groww History", excerpt: `EMA20=${p.ema20.toFixed(2)}, EMA50=${p.ema50.toFixed(2)}, EMA200=${p.ema200.toFixed(2)}`, weight: 0.5 },
      { source: "Groww History", excerpt: `RSI(14)=${p.rsiVal.toFixed(1)}, MACD hist=${p.macdVal.histogram.toFixed(3)}`, weight: 0.4 },
    ]

    let signal: AgentOutput["signal"] = "neutral"
    if (score > 0.5) signal = "bullish"
    else if (score > 0.15) signal = "bullish"
    else if (score < -0.5) signal = "bearish"
    else if (score < -0.15) signal = "bearish"

    return {
      agentId: "trend-agent",
      domain: "price",
      signal,
      score: Math.max(-1, Math.min(1, score)),
      confidence: 0.8,
      summary: `${p.patternName}: ${p.patternDesc} RSI=${p.rsiVal.toFixed(0)}.`,
      evidence,
      flags: p.flags,
      dataFreshness: new Date().toISOString(),
    }
  } catch (err) {
    return neutralOutput("trend-agent", "price", String(err))
  }
}

// ── A6: Pattern Agent ─────────────────────────────────────────────────────────

export async function runPatternAgent(input: AgentInput, candles: Candle[]): Promise<AgentOutput> {
  try {
    const p = analysePriceData(candles)
    if (!p) return neutralOutput("pattern-agent", "price", "insufficient candle data")

    const atrPct = p.atrVal / p.current
    const distToSupport = (p.current - p.support) / p.current
    const distToResist = (p.resistance - p.current) / p.current

    // Score: better risk/reward → more bullish
    const rrScore = distToResist > 0 && distToSupport > 0 ? Math.min(1, (distToResist / distToSupport - 1) * 0.5) : 0
    const score = (p.patternScore * 0.6 + rrScore * 0.4)

    return {
      agentId: "pattern-agent",
      domain: "price",
      signal: score > 0.2 ? "bullish" : score < -0.2 ? "bearish" : "neutral",
      score: Math.max(-1, Math.min(1, score)),
      confidence: 0.75,
      summary: `Support ₹${p.support.toFixed(2)}, Resistance ₹${p.resistance.toFixed(2)}. ATR=${(atrPct * 100).toFixed(1)}% — ${p.patternName}.`,
      evidence: [
        { source: "Groww History", excerpt: `Support ₹${p.support.toFixed(2)} (${(distToSupport * 100).toFixed(1)}% below), Resistance ₹${p.resistance.toFixed(2)} (${(distToResist * 100).toFixed(1)}% above)`, weight: 0.6 },
        { source: "Groww History", excerpt: `BB position: ${p.bbVal ? (p.bbVal.position * 100).toFixed(0) : "N/A"}%, width: ${p.bbVal ? (p.bbVal.width * 100).toFixed(1) : "N/A"}%`, weight: 0.4 },
      ],
      flags: p.flags.filter(f => ["BB_SQUEEZE", "52W_BREAKOUT_ZONE", "VOLUME_BREAKOUT"].includes(f)),
      dataFreshness: new Date().toISOString(),
    }
  } catch (err) {
    return neutralOutput("pattern-agent", "price", String(err))
  }
}

// ── A9: Volume / Flow Agent ───────────────────────────────────────────────────

export async function runFlowAgent(input: AgentInput, candles: Candle[]): Promise<AgentOutput> {
  try {
    const vol = volumeAnalysis(candles)
    const current = candles[candles.length - 1]
    const prev = candles[candles.length - 2]
    const priceUp = current.close > prev.close

    let score = 0
    const flags: string[] = []

    if (vol.obvTrend === "rising" && vol.upDayAvg > vol.downDayAvg) { score = 0.7; flags.push("ACCUMULATION") }
    else if (vol.obvTrend === "falling" && vol.downDayAvg > vol.upDayAvg) { score = -0.7; flags.push("DISTRIBUTION") }
    else if (vol.obvTrend === "rising") { score = 0.4; flags.push("ACCUMULATION") }
    else if (vol.obvTrend === "falling") { score = -0.4; flags.push("DISTRIBUTION") }

    if (vol.ratio > 2 && priceUp) { score = Math.min(1, score + 0.3); flags.push("VOLUME_BREAKOUT") }
    else if (vol.ratio < 0.4) flags.push("LOW_VOLUME_DRIFT")

    const upDownRatio = vol.downDayAvg > 0 ? vol.upDayAvg / vol.downDayAvg : 1
    const signal: AgentOutput["signal"] = score > 0.3 ? "bullish" : score < -0.3 ? "bearish" : "neutral"

    return {
      agentId: "flow-agent",
      domain: "volume",
      signal,
      score: Math.max(-1, Math.min(1, score)),
      confidence: 0.65,
      summary: `OBV trend: ${vol.obvTrend}. Volume ratio: ${vol.ratio.toFixed(1)}x avg. Up/down day volume ratio: ${upDownRatio.toFixed(2)}.`,
      evidence: [
        { source: "Groww History", excerpt: `OBV trending ${vol.obvTrend}, current volume ${vol.ratio.toFixed(1)}x 20-day average`, weight: 0.6 },
        { source: "Groww History", excerpt: `Avg vol on up-days: ${(vol.upDayAvg / 1e5).toFixed(1)}L vs down-days: ${(vol.downDayAvg / 1e5).toFixed(1)}L`, weight: 0.4 },
      ],
      flags,
      dataFreshness: new Date().toISOString(),
    }
  } catch (err) {
    return neutralOutput("flow-agent", "volume", String(err))
  }
}

// ── A1: News Breadth Agent ────────────────────────────────────────────────────

export async function runNewsBreadthAgent(input: AgentInput): Promise<AgentOutput> {
  try {
    const articles = await fetchNewsForSymbol(input.symbol)
    if (articles.length === 0) {
      return neutralOutput("news-breadth", "news", "no recent news found")
    }

    const headlines = articles.map((a, i) => `${i + 1}. [${a.source}] ${a.title}`).join("\n")

    const prompt = `You are a stock news analyst for Indian equities. Analyse these recent news headlines about ${input.companyName} (${input.symbol}):

${headlines}

Return ONLY valid JSON (no markdown) in this exact shape:
{
  "signal": "bullish" | "bearish" | "neutral" | "conflicted",
  "score": <number from -1.0 to 1.0>,
  "confidence": <number from 0.1 to 0.9>,
  "summary": "<2-sentence summary of dominant news narrative>",
  "topThemes": ["<theme1>", "<theme2>", "<theme3>"],
  "flags": ["EARNINGS_BEAT" | "EARNINGS_MISS" | "CAPEX_ANNOUNCEMENT" | "MANAGEMENT_CHANGE" | "REGULATORY_ACTION" | "GOVT_ORDER" | "ANALYST_UPGRADE" | "ANALYST_DOWNGRADE"]
}`

    const raw = await callHaiku("You are a financial news analyst. Always respond with valid JSON only.", prompt)
    const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim()) as Record<string, unknown>

    return {
      agentId: "news-breadth",
      domain: "news",
      signal: (parsed["signal"] as AgentOutput["signal"]) ?? "neutral",
      score: Math.max(-1, Math.min(1, Number(parsed["score"] ?? 0))),
      confidence: Math.max(0.1, Math.min(0.9, Number(parsed["confidence"] ?? 0.5))),
      summary: String(parsed["summary"] ?? ""),
      evidence: articles.slice(0, 5).map(a => ({ source: a.source, excerpt: a.title.slice(0, 150), weight: 0.8 })),
      flags: (parsed["flags"] as string[]) ?? [],
      dataFreshness: new Date().toISOString(),
    }
  } catch (err) {
    return neutralOutput("news-breadth", "news", String(err))
  }
}

// ── A11: Reddit Sentiment Agent ───────────────────────────────────────────────

export async function runRedditAgent(input: AgentInput): Promise<AgentOutput> {
  try {
    const posts = await fetchRedditPosts(input.symbol)
    const altPosts = input.symbol !== input.companyName ? await fetchRedditPosts(input.companyName.split(" ")[0]) : []
    const allPosts = [...posts, ...altPosts].slice(0, 20)

    if (allPosts.length === 0) {
      return neutralOutput("reddit-agent", "sentiment", "no Reddit posts found")
    }

    const postList = allPosts.map((p, i) => `${i + 1}. [↑${p.score} 💬${p.numComments}] ${p.title}`).join("\n")

    const prompt = `You are analysing Indian stock market retail investor sentiment from Reddit posts about ${input.companyName} (${input.symbol}):

${postList}

IMPORTANT: Extreme retail euphoria = CONTRARIAN BEARISH signal. Extreme retail panic = CONTRARIAN BULLISH signal.

Return ONLY valid JSON (no markdown):
{
  "signal": "bullish" | "bearish" | "neutral" | "conflicted",
  "score": <number -1.0 to 1.0>,
  "confidence": <0.1 to 0.8>,
  "summary": "<2-sentence assessment of retail sentiment and what it signals>",
  "sentiment": "EXTREME_FOMO" | "BULLISH" | "NEUTRAL" | "BEARISH" | "EXTREME_PANIC",
  "contrarian": <true if this is a contrarian signal>,
  "flags": ["RETAIL_FOMO" | "RETAIL_PANIC" | "EARNINGS_SPECULATION" | "SPECIFIC_CONCERN_RAISED"]
}`

    const raw = await callHaiku("You are a contrarian sentiment analyst. Always respond with valid JSON only.", prompt)
    const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim()) as Record<string, unknown>

    return {
      agentId: "reddit-agent",
      domain: "sentiment",
      signal: (parsed["signal"] as AgentOutput["signal"]) ?? "neutral",
      score: Math.max(-1, Math.min(1, Number(parsed["score"] ?? 0))),
      confidence: Math.max(0.1, Math.min(0.8, Number(parsed["confidence"] ?? 0.4))),
      summary: String(parsed["summary"] ?? ""),
      evidence: allPosts.slice(0, 4).map(p => ({ source: "Reddit r/IndianStockMarket", excerpt: `[↑${p.score}] ${p.title.slice(0, 120)}`, weight: Math.min(1, p.score / 100) })),
      flags: (parsed["flags"] as string[]) ?? [],
      dataFreshness: new Date().toISOString(),
    }
  } catch (err) {
    return neutralOutput("reddit-agent", "sentiment", String(err))
  }
}

// ── A-NSE: Fundamentals from NSE data (no LLM, pure math) ────────────────────

export async function runFundamentalsAgent(input: AgentInput, nse: NseData): Promise<AgentOutput> {
  try {
    const flags: string[] = []
    let score = 0
    let confidence = 0.4  // low confidence since we only have PE/sector data

    const evidences = []

    if (nse.trailingPE !== null && nse.sectorPE !== null) {
      const peRatio = nse.trailingPE / nse.sectorPE
      if (peRatio < 0.8) {
        score += 0.4
        flags.push("UNDERVALUED_VS_SECTOR")
        evidences.push({ source: "NSE India", excerpt: `P/E ${nse.trailingPE.toFixed(1)} vs sector P/E ${nse.sectorPE.toFixed(1)} — trading at ${((1 - peRatio) * 100).toFixed(0)}% discount`, weight: 0.7 })
      } else if (peRatio > 1.5) {
        score -= 0.4
        flags.push("OVERVALUED_VS_SECTOR")
        evidences.push({ source: "NSE India", excerpt: `P/E ${nse.trailingPE.toFixed(1)} vs sector P/E ${nse.sectorPE.toFixed(1)} — trading at ${((peRatio - 1) * 100).toFixed(0)}% premium`, weight: 0.7 })
      } else {
        evidences.push({ source: "NSE India", excerpt: `P/E ${nse.trailingPE.toFixed(1)} in line with sector P/E ${nse.sectorPE.toFixed(1)}`, weight: 0.5 })
      }
      confidence = 0.6
    }

    if (nse.weekHigh52 && nse.weekLow52 && nse.vwap) {
      const range = nse.weekHigh52 - nse.weekLow52
      const vwapPos = range > 0 ? (nse.vwap - nse.weekLow52) / range : 0.5
      if (vwapPos < 0.35) {
        score += 0.2
        flags.push("NEAR_52W_LOW")
        evidences.push({ source: "NSE India", excerpt: `VWAP ₹${nse.vwap.toFixed(2)} near 52W low ₹${nse.weekLow52.toFixed(2)} — potential value zone`, weight: 0.4 })
      } else if (vwapPos > 0.75) {
        score -= 0.1
        flags.push("NEAR_52W_HIGH")
      }
    }

    const signal: AgentOutput["signal"] = score > 0.2 ? "bullish" : score < -0.2 ? "bearish" : "neutral"

    return {
      agentId: "fundamentals-nse",
      domain: "financials",
      signal,
      score: Math.max(-1, Math.min(1, score)),
      confidence,
      summary: nse.trailingPE ? `NSE data: P/E ${nse.trailingPE.toFixed(1)}, Sector P/E ${nse.sectorPE?.toFixed(1) ?? "N/A"}. ${nse.sector ?? ""}. Note: quarterly financials unavailable without yahoo-finance2.` : "Limited NSE data available — fundamental analysis incomplete.",
      evidence: evidences,
      flags,
      dataFreshness: new Date().toISOString(),
    }
  } catch (err) {
    return neutralOutput("fundamentals-nse", "financials", String(err))
  }
}
