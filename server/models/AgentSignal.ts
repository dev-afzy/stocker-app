import mongoose, { Schema, Document } from 'mongoose';

/**
 * Minimal placeholder for Phase 1.
 * Full schema with signal fields, approval status, and rejection reasons
 * will be implemented in Phase 2 when the AI pipeline is built.
 */

export interface IAgentSignal extends Document {
  agentId: string;
  todayKey: string; // YYYY-MM-DD
  symbol: string;
  direction: 'BUY' | 'SELL' | 'HOLD';
  confidence: number;
  approved: boolean;
  rejectionReason?: string;
  rawOutput?: string;
  createdAt: Date;
}

const agentSignalSchema = new Schema<IAgentSignal>({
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

export const AgentSignal = mongoose.model<IAgentSignal>('AgentSignal', agentSignalSchema);
