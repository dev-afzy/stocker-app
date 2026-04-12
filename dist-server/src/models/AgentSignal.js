import mongoose, { Schema } from 'mongoose';
const agentSignalSchema = new Schema({
    agentId: { type: String, required: true, index: true },
    todayKey: { type: String, required: true, index: true },
    symbol: { type: String, required: true },
    direction: { type: String, enum: ['BUY', 'SELL', 'HOLD'], required: true },
    confidence: { type: Number, required: true },
    approved: { type: Boolean, default: false },
    rejectionReason: { type: String },
    rawOutput: { type: String },
    createdAt: { type: Date, default: Date.now },
});
agentSignalSchema.index({ todayKey: 1, agentId: 1 });
export const AgentSignal = mongoose.model('AgentSignal', agentSignalSchema);
