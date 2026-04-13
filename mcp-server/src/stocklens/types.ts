// ── Core domain types for StockLens multi-agent system ───────────────────────

export type DomainName = "news" | "financials" | "price" | "volume" | "sentiment"
export type Signal = "bullish" | "bearish" | "neutral" | "conflicted"
export type Verdict = "STRONG_BUY" | "BUY" | "HOLD" | "AVOID" | "STRONG_AVOID"

export interface Candle {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface AgentInput {
  symbol: string        // "RELIANCE"
  exchange: string      // "NSE"
  companyName: string   // "Reliance Industries Limited"
  timeframe: string     // "3M"
  currentPrice: number
  runId: string
}

export interface EvidenceItem {
  source: string
  excerpt: string
  weight: number  // 0-1
}

export interface AgentOutput {
  agentId: string
  domain: DomainName
  signal: Signal
  score: number       // -1.0 to +1.0
  confidence: number  // 0.0 to 1.0
  summary: string
  evidence: EvidenceItem[]
  flags: string[]
  dataFreshness: string
}

export interface DomainScore {
  domain: DomainName
  weight: number
  agentOutputs: AgentOutput[]
  consensusSignal: Signal
  consensusScore: number
  disagreementFlag: boolean
  topEvidence: EvidenceItem[]
}

export interface FinalScore {
  symbol: string
  exchange: string
  companyName: string
  analysedAt: string
  winProbability: number
  verdict: Verdict
  confidenceBand: { low: number; high: number }
  domainScores: DomainScore[]
  keyBullishFactors: string[]
  keyBearishFactors: string[]
  criticalRisks: string[]
  entrySignals: string[]
  exitSignals: string[]
  nextCatalysts: string[]
  synthesisParagraph: string
  disclaimer: string
  domainsAnalysed: number
  domainsTotal: number
}

export interface NseData {
  companyName: string | null
  sector: string | null
  industry: string | null
  trailingPE: number | null
  sectorPE: number | null
  weekHigh52: number | null
  weekLow52: number | null
  vwap: number | null
  faceValue: number | null
  sharesOutstanding: number | null
  isin: string | null
}

export interface RedditPost {
  title: string
  score: number
  numComments: number
  url: string
  created: number
}
