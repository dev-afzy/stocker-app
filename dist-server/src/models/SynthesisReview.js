import mongoose, { Schema } from 'mongoose';
const synthesisReviewSchema = new Schema({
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
export const SynthesisReview = mongoose.model('SynthesisReview', synthesisReviewSchema);
