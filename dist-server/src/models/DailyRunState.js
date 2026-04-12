import mongoose, { Schema } from 'mongoose';
const dailyRunStateSchema = new Schema({
    todayKey: { type: String, required: true, unique: true },
    regimeDetected: { type: String },
    activeAgents: { type: [String], default: [] },
    signalsCollected: { type: Number, default: 0 },
    ordersCreated: { type: Number, default: 0 },
    eodCheckDone: { type: Boolean, default: false },
    postMortemsDone: { type: Boolean, default: false },
    approvalCriteria: { type: String },
    marketContextDone: { type: Boolean },
    marketContextId: { type: Schema.Types.ObjectId },
    earningsGuardDone: { type: Boolean },
    earningsRefreshedCount: { type: Number },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now },
});
dailyRunStateSchema.pre('save', function () {
    this.updatedAt = new Date();
});
export const DailyRunState = mongoose.model('DailyRunState', dailyRunStateSchema);
