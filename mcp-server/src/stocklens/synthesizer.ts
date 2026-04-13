// ── Synthesis agent — Claude Sonnet aggregates all domain scores ──────────────

import Anthropic from "@anthropic-ai/sdk"
import type { DomainScore, FinalScore, AgentInput } from "./types.js"
import { computeWinProbability, verdictFromProbability } from "./scorer.js"

const client = new Anthropic()

export async function synthesize(input: AgentInput, domainScores: DomainScore[]): Promise<FinalScore> {
  const { adjustedWinProb, rawScore } = computeWinProbability(domainScores)
  const verdict = verdictFromProbability(adjustedWinProb)

  // Check veto conditions
  const allFlags = domainScores.flatMap(d => d.agentOutputs.flatMap(o => o.flags))
  let vetoVerdict: FinalScore["verdict"] | null = null
  if (allFlags.includes("OVERVALUED_VS_SECTOR") && allFlags.includes("STRONG_DOWNTREND")) vetoVerdict = "AVOID"

  const activeDomains = domainScores.filter(d => d.agentOutputs.length > 0)

  // Build domain summary for the synthesis prompt
  const domainSummaries = activeDomains.map(d => {
    const summaries = d.agentOutputs.map(o => o.summary).join(" | ")
    const flags = d.agentOutputs.flatMap(o => o.flags).join(", ")
    return `${d.domain.toUpperCase()} (weight ${(d.weight * 100).toFixed(0)}%, score ${d.consensusScore.toFixed(2)}, signal: ${d.consensusSignal}):
  ${summaries}
  Flags: ${flags || "none"}`
  }).join("\n\n")

  const priceAgent = activeDomains.find(d => d.domain === "price")
  const support = priceAgent?.agentOutputs[1]?.summary?.match(/Support ₹([\d.]+)/)
  const resistance = priceAgent?.agentOutputs[1]?.summary?.match(/Resistance ₹([\d.]+)/)

  const prompt = `You are a senior Indian equity analyst. Analyse this multi-domain research for ${input.companyName} (${input.exchange}:${input.symbol}) at ₹${input.currentPrice.toFixed(2)}:

${domainSummaries}

COMPUTED METRICS:
- Raw weighted score: ${rawScore.toFixed(3)} (range -1 to +1)
- Win probability: ${(adjustedWinProb * 100).toFixed(1)}%
- Computed verdict: ${vetoVerdict ?? verdict}
- Active domains: ${activeDomains.length}/${domainScores.length}

${support ? `Price support: ₹${support[1]}, Resistance: ₹${resistance?.[1] ?? "N/A"}` : ""}

Your task: Produce a structured analysis. Return ONLY valid JSON (no markdown, no explanation):
{
  "verdict": "${vetoVerdict ?? verdict}",
  "keyBullishFactors": ["<factor1>", "<factor2>", "<factor3>"],
  "keyBearishFactors": ["<factor1>", "<factor2>", "<factor3>"],
  "criticalRisks": ["<risk1>", "<risk2>"],
  "entrySignals": ["<signal with price level>", "<signal>"],
  "exitSignals": ["<signal with price level>", "<signal>"],
  "nextCatalysts": ["<catalyst>", "<catalyst>"],
  "synthesisParagraph": "<4-5 sentence overall assessment>"
}`

  let parsed: Record<string, unknown> = {}
  try {
    const res = await client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 1200,
      system: "You are a senior equity analyst specialising in Indian markets. Respond with valid JSON only.",
      messages: [{ role: "user", content: prompt }],
    })
    const text = res.content[0].type === "text" ? res.content[0].text : "{}"
    parsed = JSON.parse(text.replace(/```json|```/g, "").trim()) as Record<string, unknown>
  } catch {
    // If synthesis LLM fails, return a basic structured output
    parsed = {
      verdict: vetoVerdict ?? verdict,
      keyBullishFactors: activeDomains.filter(d => d.consensusScore > 0.2).map(d => `${d.domain}: ${d.consensusSignal} signal (score ${d.consensusScore.toFixed(2)})`),
      keyBearishFactors: activeDomains.filter(d => d.consensusScore < -0.2).map(d => `${d.domain}: ${d.consensusSignal} signal (score ${d.consensusScore.toFixed(2)})`),
      criticalRisks: ["Synthesis agent unavailable — review individual domain scores"],
      entrySignals: [],
      exitSignals: [],
      nextCatalysts: [],
      synthesisParagraph: `Analysis based on ${activeDomains.length} domains. Win probability: ${(adjustedWinProb * 100).toFixed(1)}%. Verdict: ${vetoVerdict ?? verdict}.`,
    }
  }

  const finalVerdict = ((parsed["verdict"] as string) ?? vetoVerdict ?? verdict) as FinalScore["verdict"]
  const confBand = { low: Math.max(0, adjustedWinProb - 0.08), high: Math.min(1, adjustedWinProb + 0.08) }

  return {
    symbol: input.symbol,
    exchange: input.exchange,
    companyName: input.companyName,
    analysedAt: new Date().toISOString(),
    winProbability: parseFloat(adjustedWinProb.toFixed(3)),
    verdict: finalVerdict,
    confidenceBand: { low: parseFloat(confBand.low.toFixed(3)), high: parseFloat(confBand.high.toFixed(3)) },
    domainScores,
    keyBullishFactors: (parsed["keyBullishFactors"] as string[]) ?? [],
    keyBearishFactors: (parsed["keyBearishFactors"] as string[]) ?? [],
    criticalRisks: (parsed["criticalRisks"] as string[]) ?? [],
    entrySignals: (parsed["entrySignals"] as string[]) ?? [],
    exitSignals: (parsed["exitSignals"] as string[]) ?? [],
    nextCatalysts: (parsed["nextCatalysts"] as string[]) ?? [],
    synthesisParagraph: String(parsed["synthesisParagraph"] ?? ""),
    disclaimer: "This analysis is generated by an AI system using public data sources. It is for informational purposes only and does not constitute financial advice. Always consult a SEBI-registered financial advisor before investing.",
    domainsAnalysed: activeDomains.length,
    domainsTotal: domainScores.length,
  }
}
