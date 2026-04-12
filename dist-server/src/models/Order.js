import mongoose, { Schema } from 'mongoose';
import dayjs from 'dayjs';
const priceSnapshotSchema = new Schema({
    date: { type: Date },
    price: { type: Number },
    dayChange: { type: Number },
    niftyChange: { type: Number },
}, { _id: false });
const partialExitSchema = new Schema({
    date: { type: Date },
    price: { type: Number },
    pctOfPosition: { type: Number },
    reason: { type: String },
}, { _id: false });
const orderSchema = new Schema({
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
        enum: ['OPEN', 'TARGET1_HIT', 'TARGET2_HIT', 'STOPPED_OUT', 'EXPIRED', 'MANUAL_EXIT'],
        default: 'OPEN',
        index: true,
    },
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
    dataSource: { type: String, enum: ['LIVE', 'BACKTEST'], default: 'LIVE' },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now },
});
// Compound index prevents duplicate OPEN orders for same agent+symbol on same calendar day.
// Uses todayKey (YYYY-MM-DD string) rather than the full entryDate timestamp so that
// two requests milliseconds apart still trigger the 11000 duplicate-key error.
orderSchema.index({ agentId: 1, symbol: 1, status: 1, todayKey: 1 }, {
    unique: true,
    partialFilterExpression: { status: 'OPEN' },
    name: 'unique_open_order_per_agent_symbol_day',
});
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
export const Order = mongoose.model('Order', orderSchema);
