import mongoose, { Schema, Document } from 'mongoose';

/**
 * Minimal placeholder for Phase 1.
 * Full schema with regime detection, agent activation list, performance notes,
 * and strategy update decisions will be implemented in Phase 2.
 */

export interface ISynthesisReview extends Document {
  todayKey: string; // YYYY-MM-DD
  reviewType: 'DAILY' | 'WEEKLY';
  regimeDetected?: string;
  activeAgents?: string[];
  summary?: string;
  rawOutput?: string;
  tokensUsed?: number;
  createdAt: Date;
}

const synthesisReviewSchema = new Schema<ISynthesisReview>({
  todayKey: { type: String, required: true, index: true },
  reviewType: { type: String, enum: ['DAILY', 'WEEKLY'], required: true },
  regimeDetected: { type: String },
  activeAgents: { type: [String], default: [] },
  summary: { type: String },
  rawOutput: { type: String },
  tokensUsed: { type: Number },
  createdAt: { type: Date, default: Date.now },
});

synthesisReviewSchema.index({ todayKey: 1, reviewType: 1 });

export const SynthesisReview = mongoose.model<ISynthesisReview>(
  'SynthesisReview',
  synthesisReviewSchema
);
