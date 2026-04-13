// ── SwingLens type definitions ────────────────────────────────────────────────

export type SetupType = "BREAKOUT" | "PULLBACK_TO_EMA" | "BULL_FLAG" | "VCP" | "NONE"
export type MarketBias = "BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN"
export type MarketRecommendation = "TAKE_LONGS" | "BE_SELECTIVE" | "STAY_IN_CASH"

export interface MarketContext {
  indexProxy: string            // instrument used for market trend (NIFTYBEES)
  niftyBias: MarketBias
  niftyAbove20DMA: boolean
  niftyAbove200DMA: boolean
  isFnoExpiryWeek: boolean      // monthly F&O expiry week — reduce size
  isWeeklyExpiryDay: boolean    // Thursday — weekly expiry day
  recommendation: MarketRecommendation
  contextNote: string
}

export interface SwingSetup {
  type: SetupType
  entryPrice: number            // suggested entry level
  stopLoss: number              // structure-based stop (not arbitrary %)
  target1: number               // first target (measured move / resistance)
  target2: number               // extended target
  riskReward: number            // (target1 − entry) / (entry − stop)
  confidence: number            // 0–1 composite setup confidence
  volumeConfirmation: boolean   // does volume support the setup?
  notes: string                 // human-readable setup rationale
}

export interface SwingCandidate {
  symbol: string
  exchange: string
  companyName: string
  currentPrice: number
  avgDailyTurnoverCr: number    // crores — must be ≥ 5 to pass liquidity filter
  setup: SwingSetup
  rank: number
  rankScore: number
}

export interface SwingScanResult {
  scannedAt: string
  marketContext: MarketContext
  watchlistSize: number
  passedLiquidityFilter: number
  setupsFound: number
  candidates: SwingCandidate[]
  disclaimer: string
}
