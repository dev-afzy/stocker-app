import mongoose, { Schema, Document, Types } from 'mongoose';

// --- Sub-schemas ---

const strategyHistorySchema = new Schema(
  {
    version: { type: Number },
    updatedAt: { type: Date },
    reason: { type: String },
    changesSummary: { type: String },
    performanceBefore: {
      winRate: { type: Number },
      profitFactor: { type: Number },
    },
  },
  { _id: false }
);

const regimeStatsSchema = new Schema(
  {
    trades: { type: Number, default: 0 },
    winRate: { type: Number, default: 0 },
    profitFactor: { type: Number, default: 0 },
  },
  { _id: false }
);

const fitScoreStatsSchema = new Schema(
  {
    trades: { type: Number, default: 0 },
    winRate: { type: Number, default: 0 },
  },
  { _id: false }
);

// --- Main Agent schema ---

export interface IAgent extends Document {
  agentId: string;
  name: string;
  version: number;
  marketRegime: 'BULLISH' | 'BEARISH' | 'VOLATILE' | 'ALL';
  holdingDays: { min: number; max: number };
  strategy: {
    description: string;
    params: Types.Map<unknown>;
    learningNotes: string[];
    avoidConditions: string[];
    activationConditions: string;
  };
  constitution: {
    coreIdentity: string;
    inviolableRules: string[];
  };
  stockRequirements: {
    minLiquidityTurnoverCr: number;
    preferredStockTypes: string[];
    avoidStockTypes: string[];
    volatilityRange: { minATRPct: number; maxATRPct: number };
    minPatternClarity: number;
    maxGapFrequency: number;
    maxPromoterPledging: number;
    requiresHighInstitutional: boolean;
    requiresCleanTrend: boolean;
  };
  scanUniverse: string[];
  performance: {
    totalTrades: number;
    wins: number;
    losses: number;
    breakevens: number;
    winRate: number;
    avgWinPct: number;
    avgLossPct: number;
    profitFactor: number;
    avgHoldingDays: number;
    maxConsecutiveLosses: number;
    maxConsecutiveWins: number;
    maxDrawdown: number;
    byRegime: {
      BULLISH: { trades: number; winRate: number; profitFactor: number };
      BEARISH: { trades: number; winRate: number; profitFactor: number };
      VOLATILE: { trades: number; winRate: number; profitFactor: number };
    };
    byFitScore: {
      high: { trades: number; winRate: number };
      medium: { trades: number; winRate: number };
      low: { trades: number; winRate: number };
    };
  };
  status: 'ACTIVE' | 'PROBATION' | 'ELIMINATED' | 'DORMANT';
  probationReason?: string;
  probationStarted?: Date;
  eliminatedAt?: Date;
  eliminationReason?: string;
  strategyHistory: Array<{
    version: number;
    updatedAt: Date;
    reason: string;
    changesSummary: string;
    performanceBefore: { winRate: number; profitFactor: number };
  }>;
  isBacktestable: boolean;
  backtestReliability: 'HIGH' | 'MEDIUM' | 'LOW';
  // AC6: lightweight pointer to the most recent BacktestRun for this agent
  latestBacktestRunId?: string;
  createdAt: Date;
  lastActiveAt?: Date;
}

const agentSchema = new Schema<IAgent>({
  agentId: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  version: { type: Number, default: 1 },
  marketRegime: {
    type: String,
    enum: ['BULLISH', 'BEARISH', 'VOLATILE', 'ALL'],
  },
  holdingDays: {
    min: { type: Number },
    max: { type: Number },
  },

  strategy: {
    description: { type: String },
    // CRITICAL: This is a Mongoose Map. Use .get() / .set() — never dot notation.
    params: { type: Map, of: Schema.Types.Mixed },
    learningNotes: { type: [String], default: [] }, // max 10 — FIFO enforced in code
    avoidConditions: { type: [String], default: [] },
    activationConditions: { type: String },
  },

  constitution: {
    coreIdentity: { type: String },
    inviolableRules: { type: [String], default: [] },
  },

  stockRequirements: {
    minLiquidityTurnoverCr: { type: Number, default: 25 },
    preferredStockTypes: { type: [String], default: [] },
    avoidStockTypes: { type: [String], default: [] },
    volatilityRange: {
      minATRPct: { type: Number },
      maxATRPct: { type: Number },
    },
    minPatternClarity: { type: Number },
    maxGapFrequency: { type: Number },
    maxPromoterPledging: { type: Number },
    requiresHighInstitutional: { type: Boolean },
    requiresCleanTrend: { type: Boolean },
  },

  scanUniverse: { type: [String], default: [] },

  performance: {
    totalTrades: { type: Number, default: 0 },
    wins: { type: Number, default: 0 },
    losses: { type: Number, default: 0 },
    breakevens: { type: Number, default: 0 },
    winRate: { type: Number, default: 0 },
    avgWinPct: { type: Number, default: 0 },
    avgLossPct: { type: Number, default: 0 },
    profitFactor: { type: Number, default: 0 },
    avgHoldingDays: { type: Number, default: 0 },
    maxConsecutiveLosses: { type: Number, default: 0 },
    maxConsecutiveWins: { type: Number, default: 0 },
    maxDrawdown: { type: Number, default: 0 },
    byRegime: {
      BULLISH: { type: regimeStatsSchema, default: () => ({}) },
      BEARISH: { type: regimeStatsSchema, default: () => ({}) },
      VOLATILE: { type: regimeStatsSchema, default: () => ({}) },
    },
    byFitScore: {
      high: { type: fitScoreStatsSchema, default: () => ({}) },
      medium: { type: fitScoreStatsSchema, default: () => ({}) },
      low: { type: fitScoreStatsSchema, default: () => ({}) },
    },
  },

  status: {
    type: String,
    enum: ['ACTIVE', 'PROBATION', 'ELIMINATED', 'DORMANT'],
    default: 'ACTIVE',
  },
  probationReason: { type: String },
  probationStarted: { type: Date },
  eliminatedAt: { type: Date },
  eliminationReason: { type: String },

  strategyHistory: { type: [strategyHistorySchema], default: [] },

  isBacktestable: { type: Boolean, default: true },
  backtestReliability: {
    type: String,
    enum: ['HIGH', 'MEDIUM', 'LOW'],
    default: 'HIGH',
  },

  // AC6: optional pointer — no embedded arrays of backtest history
  latestBacktestRunId: { type: String },

  createdAt: { type: Date, default: Date.now },
  lastActiveAt: { type: Date },
});

export const Agent = mongoose.model<IAgent>('Agent', agentSchema);
