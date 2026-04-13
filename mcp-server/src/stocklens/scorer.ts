// ── Domain scorer + win probability ──────────────────────────────────────────

import type { AgentOutput, DomainName, DomainScore, FinalScore } from "./types.js"

export const DEFAULT_WEIGHTS: Record<DomainName, number> = {
  financials:  0.25,
  price:       0.30,  // increased since we have 2 price agents
  news:        0.20,
  volume:      0.15,
  sentiment:   0.10,
}

export function computeDomainScore(domain: DomainName, outputs: AgentOutput[], weight: number): DomainScore {
  if (outputs.length === 0) {
    return { domain, weight, agentOutputs: [], consensusSignal: "neutral", consensusScore: 0, disagreementFlag: false, topEvidence: [] }
  }

  const totalConf = outputs.reduce((a, o) => a + o.confidence, 0)
  const consensusScore = totalConf > 0
    ? outputs.reduce((a, o) => a + o.score * o.confidence, 0) / totalConf
    : outputs.reduce((a, o) => a + o.score, 0) / outputs.length

  const maxScore = Math.max(...outputs.map(o => o.score))
  const minScore = Math.min(...outputs.map(o => o.score))
  const disagreementFlag = outputs.length > 1 && (maxScore - minScore) > 0.5

  let consensusSignal: DomainScore["consensusSignal"] = "neutral"
  if (disagreementFlag) consensusSignal = "conflicted"
  else if (consensusScore > 0.2) consensusSignal = "bullish"
  else if (consensusScore < -0.2) consensusSignal = "bearish"

  const topEvidence = outputs.flatMap(o => o.evidence).sort((a, b) => b.weight - a.weight).slice(0, 4)

  return { domain, weight, agentOutputs: outputs, consensusSignal, consensusScore, disagreementFlag, topEvidence }
}

export function computeWinProbability(domainScores: DomainScore[]): { winProbability: number; adjustedWinProb: number; rawScore: number } {
  // Only include domains that have data
  const activeDomains = domainScores.filter(d => d.agentOutputs.length > 0)
  if (activeDomains.length === 0) return { winProbability: 0.5, adjustedWinProb: 0.5, rawScore: 0 }

  // Renormalise weights for active domains
  const totalWeight = activeDomains.reduce((a, d) => a + d.weight, 0)
  const rawScore = activeDomains.reduce((a, d) => a + (d.weight / totalWeight) * d.consensusScore, 0)
  const winProbability = (rawScore + 1) / 2

  // Confidence-adjust: pull towards 0.5 by (1 - avgConfidence)
  const avgConf = activeDomains.reduce((a, d) => {
    const domainConf = d.agentOutputs.length > 0
      ? d.agentOutputs.reduce((s, o) => s + o.confidence, 0) / d.agentOutputs.length
      : 0
    return a + (d.weight / totalWeight) * domainConf
  }, 0)

  const adjustedWinProb = 0.5 + (winProbability - 0.5) * avgConf
  return { winProbability, adjustedWinProb, rawScore }
}

export function verdictFromProbability(p: number): FinalScore["verdict"] {
  if (p > 0.72) return "STRONG_BUY"
  if (p > 0.62) return "BUY"
  if (p < 0.33) return "STRONG_AVOID"
  if (p < 0.42) return "AVOID"
  return "HOLD"
}
