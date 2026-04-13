import mongoose, { Schema, Document } from 'mongoose';
import dayjs from 'dayjs';

const priceSnapshotSchema = new Schema(
  {
    date: { type: Date },
    price: { type: Number },
    dayChange: { type: Number },
    niftyChange: { type: Number },
  },
  { _id: false }
);

const partialExitSchema = new Schema(
  {
    date: { type: Date },
    price: { type: Number },
    pctOfPosition: { type: Number },
    reason: { type: String },
  },
  { _id: false }
);

export interface IOrder extends Document {
  orderId: string;
  agentId: string;
  agentName?: string;
  agentVersion?: number;
  symbol: string;
  exchange: string;
  companyName?: string;
  stockType?: string;
  setup?: string;
  entryDate: Date;
  todayKey: string;
  entryPrice?: number;
  stopLoss?: number;
  target1?: number;
  target2?: number;
  riskReward?: number;
  fitScoreAtEntry?: number;
  fitFlags?: string[];
  positionSizePct?: number;
  positionSizeShares?: number;
  capitalAtRisk?: number;
  theoreticalEntryPrice?: number;
  effectiveEntryPrice?: number;
  slippageApplied?: number;
  entryReasoning?: string;
  marketAtEntry?: {
    niftyPrice?: number;
    niftyBias?: string;
    niftyVs20DMA?: number;
    niftyVs200DMA?: number;
    vix?: number;
    fiiActivity?: string;
    diiActivity?: string;
    sectorBias?: string;
    isFnoExpiryWeek?: boolean;
    hasEarningsRisk?: boolean;
    earningsRiskDetail?: string;
    newsHeadlines?: string[];
    nseAnnouncements?: string[];
  };
  status: 'PENDING' | 'OPEN' | 'TARGET1_HIT' | 'TARGET2_HIT' | 'STOPPED_OUT' | 'EXPIRED' | 'MANUAL_EXIT';
  // Fill tracking — populated by POST /api/orders/:orderId/fill (Item 9)
  actualEntryPrice?: number;
  actualQuantity?: number;
  slippageBps?: number;
  filledAt?: Date;
  fillNotes?: string;
  patternValid?: boolean;
  patternInvalidatedAt?: Date;
  priceSnapshots?: Array<{ date: Date; price: number; dayChange: number; niftyChange: number }>;
  partialExits?: Array<{ date: Date; price: number; pctOfPosition: number; reason: string }>;
  exitDate?: Date;
  exitPrice?: number;
  exitReason?: string;
  pnlPct?: number;
  pnlAbsolute?: number;
  holdingDays?: number;
  maxAdverseExcursion?: number;
  maxFavorableExcursion?: number;
  // EOD exit evaluator fields (Wave 3)
  highestHighSinceEntry?: number;  // persisted ATR trail state across days
  maxRMultiple?: number;           // highest R-multiple ever reached (Rule C)
  partialExitDone?: boolean;       // true after the first partial exit fires — prevents double partial
  postMortem?: {
    verdict?: string;
    reasons?: string[];
    whatWentRight?: string;
    whatWentWrong?: string;
    whatWasLucky?: string;
    strategyLearning?: string;
    paramSuggestion?: {
      param?: string;
      currentValue?: number;
      suggestedValue?: number;
      reasoning?: string;
    };
    fitScoreRelevance?: string;
    generatedBy?: string;
    generatedAt?: Date;
    tokensUsed?: number;
  };
  synthesisApproved?: boolean;
  synthesisNotes?: string;
  conflictingSignals?: string[];
  isHistorical: boolean;
  dataSource: 'LIVE' | 'BACKTEST' | 'VARIANT';
  // Optional link to parent BacktestRun. Set when isHistorical:true and dataSource:'BACKTEST'.
  backtestRunId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const orderSchema = new Schema<IOrder>({
  orderId: { type: String, required: true, unique: true },

  // Agent
  agentId: { type: String, required: true, index: true },
  agentName: { type: String },
  agentVersion: { type: Number },

  // Symbol
  symbol: { type: String, required: true, index: true },
  exchange: { type: String, default: 'NSE' },
  companyName: { type: String },
  stockType: { type: String },

  // Setup
  setup: { type: String },
  entryDate: { type: Date, required: true },
  // todayKey is derived from entryDate in the pre-save hook (YYYY-MM-DD).
  // Used in the unique index instead of the full timestamp so deduplication
  // works across the entire calendar day regardless of milliseconds.
  todayKey: { type: String, index: true },
  entryPrice: { type: Number },
  stopLoss: { type: Number },
  target1: { type: Number },
  target2: { type: Number },
  riskReward: { type: Number },
  fitScoreAtEntry: { type: Number },
  fitFlags: { type: [String], default: [] },

  // Position sizing
  positionSizePct: { type: Number },
  positionSizeShares: { type: Number },
  capitalAtRisk: { type: Number },

  // Slippage
  theoreticalEntryPrice: { type: Number },
  effectiveEntryPrice: { type: Number },
  slippageApplied: { type: Number },

  // Entry reasoning
  entryReasoning: { type: String },

  // Market context at entry
  marketAtEntry: {
    niftyPrice: { type: Number },
    niftyBias: { type: String },
    niftyVs20DMA: { type: Number },
    niftyVs200DMA: { type: Number },
    vix: { type: Number },
    fiiActivity: { type: String },
    diiActivity: { type: String },
    sectorBias: { type: String },
    isFnoExpiryWeek: { type: Boolean },
    hasEarningsRisk: { type: Boolean },
    earningsRiskDetail: { type: String },
    newsHeadlines: { type: [String], default: [] },
    nseAnnouncements: { type: [String], default: [] },
  },

  // Live tracking
  status: {
    type: String,
    enum: ['PENDING', 'OPEN', 'TARGET1_HIT', 'TARGET2_HIT', 'STOPPED_OUT', 'EXPIRED', 'MANUAL_EXIT'],
    default: 'OPEN',
    index: true,
  },

  // Fill tracking — populated by POST /api/orders/:orderId/fill (Item 9)
  // Not required — backtest orders never use these fields.
  actualEntryPrice: { type: Number },
  actualQuantity: { type: Number },
  slippageBps: { type: Number },
  filledAt: { type: Date },
  fillNotes: { type: String },
  patternValid: { type: Boolean, default: true },
  patternInvalidatedAt: { type: Date },

  priceSnapshots: { type: [priceSnapshotSchema], default: [] },
  partialExits: { type: [partialExitSchema], default: [] },

  // Exit
  exitDate: { type: Date },
  exitPrice: { type: Number },
  exitReason: { type: String },

  // Performance (computed on close)
  pnlPct: { type: Number },
  pnlAbsolute: { type: Number },
  holdingDays: { type: Number },
  maxAdverseExcursion: { type: Number },
  maxFavorableExcursion: { type: Number },
  // EOD exit evaluator fields (Wave 3)
  highestHighSinceEntry: { type: Number },
  maxRMultiple: { type: Number, default: 0 },
  partialExitDone: { type: Boolean, default: false },

  // Post-mortem
  postMortem: {
    verdict: { type: String },
    reasons: { type: [String], default: [] },
    whatWentRight: { type: String },
    whatWentWrong: { type: String },
    whatWasLucky: { type: String },
    strategyLearning: { type: String },
    paramSuggestion: {
      param: { type: String },
      currentValue: { type: Number },
      suggestedValue: { type: Number },
      reasoning: { type: String },
    },
    fitScoreRelevance: { type: String },
    generatedBy: { type: String },
    generatedAt: { type: Date },
    tokensUsed: { type: Number },
  },

  // Synthesis metadata
  synthesisApproved: { type: Boolean, default: false },
  synthesisNotes: { type: String },
  conflictingSignals: { type: [String], default: [] },

  // Flags — CRITICAL: always filter on isHistorical. Never mix live and backtest.
  isHistorical: { type: Boolean, default: false },
  // AC5: extended to include VARIANT for future Phase 6 A/B testing
  dataSource: { type: String, enum: ['LIVE', 'BACKTEST', 'VARIANT'], default: 'LIVE' },
  // AC4: optional link to parent BacktestRun document (isHistorical:true, dataSource:'BACKTEST' orders)
  backtestRunId: { type: String, index: true },

  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

// Compound index prevents duplicate OPEN orders for same agent+symbol on same calendar day.
// Uses todayKey (YYYY-MM-DD string) rather than the full entryDate timestamp so that
// two requests milliseconds apart still trigger the 11000 duplicate-key error.
orderSchema.index(
  { agentId: 1, symbol: 1, status: 1, todayKey: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'OPEN' },
    name: 'unique_open_order_per_agent_symbol_day',
  }
);

// Performance queries
orderSchema.index({ status: 1, exitDate: -1 });
orderSchema.index({ agentId: 1, status: 1 });
orderSchema.index({ isHistorical: 1, dataSource: 1 });

orderSchema.pre('save', function () {
  this.updatedAt = new Date();
  // Derive todayKey from entryDate so the per-day deduplication index works
  // regardless of the millisecond component on entryDate.
  // LEARNINGS.md: synchronous pre-hooks must NOT declare next — omit it entirely.
  if (this.entryDate) {
    this.todayKey = dayjs(this.entryDate).format('YYYY-MM-DD');
  }
});

export const Order = mongoose.model<IOrder>('Order', orderSchema);
