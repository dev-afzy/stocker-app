import mongoose, { Schema, Document, Types } from 'mongoose';

// --- Sub-schemas ---

const rawMetricsSchema = new Schema(
  {
    totalTrades: { type: Number },
    wins: { type: Number },
    losses: { type: Number },
    winRate: { type: Number },
    profitFactor: { type: Number },
    maxDrawdown: { type: Number },
    sharpeRatio: { type: Number },
    avgHoldDays: { type: Number },
    avgRR: { type: Number },
    avgWinPct: { type: Number },
    avgLossPct: { type: Number },
    maxConsecutiveLosses: { type: Number },
  },
  { _id: false }
);

const adjustedMetricsSchema = new Schema(
  {
    winRate: { type: Number },
    profitFactor: { type: Number },
    maxDrawdown: { type: Number },
    sharpeRatio: { type: Number },
    avgHoldDays: { type: Number },
    avgRR: { type: Number },
  },
  { _id: false }
);

const equityCurvePointSchema = new Schema(
  {
    date: { type: Date },
    cumulativePnlPct: { type: Number },
  },
  { _id: false }
);

const compoundedCurvePointSchema = new Schema(
  {
    date: { type: Date },
    portfolioValue: { type: Number },
  },
  { _id: false }
);

// --- Interface ---

export interface IBacktestRun extends Document {
  runId: string;
  agentId: string;
  agentName?: string;
  agentVersion?: number;
  // Mongoose Map — use .get() / .set()
  agentParamsSnapshot?: Types.Map<unknown>;
  strategyDescriptionSnapshot?: string;

  dateRange: {
    start: Date;
    end: Date;
  };
  description?: string;

  status: 'RUNNING' | 'COMPLETED' | 'FAILED';

  metrics: {
    raw?: {
      totalTrades?: number;
      wins?: number;
      losses?: number;
      winRate?: number;
      profitFactor?: number;
      maxDrawdown?: number;
      sharpeRatio?: number;
      avgHoldDays?: number;
      avgRR?: number;
      avgWinPct?: number;
      avgLossPct?: number;
      maxConsecutiveLosses?: number;
    };
    adjusted?: {
      winRate?: number;
      profitFactor?: number;
      maxDrawdown?: number;
      sharpeRatio?: number;
      avgHoldDays?: number;
      avgRR?: number;
    };
    haircutPct: number;
  };

  equityCurve: Array<{ date: Date; cumulativePnlPct: number }>;
  // AC36/42: real-world compounded projection (starts at ₹10,00,000)
  compoundedEquityCurve: Array<{ date: Date; portfolioValue: number }>;
  totalOrdersCreated?: number;

  survivorshipNote: string;
  backtestReliability?: 'HIGH' | 'MEDIUM' | 'LOW';
  // AC16: which symbol universe was used — informational for reproducibility
  universe?: 'NIFTY100' | 'NIFTY500';

  startedAt: Date;
  completedAt?: Date;
  durationMs?: number;

  createdAt: Date;
  updatedAt: Date;
}

// --- Schema ---

const backtestRunSchema = new Schema<IBacktestRun>({
  runId: { type: String, required: true, unique: true },

  agentId: { type: String, required: true, index: true },
  agentName: { type: String },
  agentVersion: { type: Number },
  // CRITICAL: Mongoose Map — use .get() / .set(), never dot notation
  agentParamsSnapshot: { type: Map, of: Schema.Types.Mixed },
  strategyDescriptionSnapshot: { type: String },

  dateRange: {
    start: { type: Date, required: true },
    end: { type: Date, required: true },
  },
  description: { type: String },

  status: {
    type: String,
    enum: ['RUNNING', 'COMPLETED', 'FAILED'],
    default: 'RUNNING',
    index: true,
  },

  metrics: {
    raw: { type: rawMetricsSchema },
    adjusted: { type: adjustedMetricsSchema },
    haircutPct: { type: Number, default: 40 },
  },

  equityCurve: { type: [equityCurvePointSchema], default: [] },
  // AC36/42: compounded equity curve — starts at ₹10,00,000, reinvests all P&L
  compoundedEquityCurve: { type: [compoundedCurvePointSchema], default: [] },
  totalOrdersCreated: { type: Number },

  // Required field — minlength enforces non-empty survivorship disclosure.
  // AC2: a document saved with empty string or missing survivorshipNote throws
  // a Mongoose validation error.
  survivorshipNote: { type: String, required: true, minlength: 10 },
  backtestReliability: {
    type: String,
    enum: ['HIGH', 'MEDIUM', 'LOW'],
  },
  // AC16: which symbol universe was used — informational for reproducibility
  universe: {
    type: String,
    enum: ['NIFTY100', 'NIFTY500'],
    default: 'NIFTY100',
  },

  startedAt: { type: Date, default: Date.now },
  completedAt: { type: Date },
  durationMs: { type: Number },

  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

// Indexes
backtestRunSchema.index({ agentId: 1, completedAt: -1 });

// Pre-save hook — LEARNINGS.md: synchronous hooks must NOT declare next parameter
backtestRunSchema.pre('save', function () {
  this.updatedAt = new Date();
});

export const BacktestRun = mongoose.model<IBacktestRun>('BacktestRun', backtestRunSchema);
