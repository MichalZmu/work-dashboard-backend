import { Schema, model, type Types } from 'mongoose';

export interface DailyGoalRecord {
    owner: Types.ObjectId;
    habiticaUserId: string;
    taskId: string;
    minimum: number;
}

const dailyGoalSchema = new Schema<DailyGoalRecord>({
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    habiticaUserId: { type: String, required: true },
    taskId: { type: String, required: true },
    minimum: { type: Number, required: true, min: 1, max: 7 },
}, { timestamps: true });

dailyGoalSchema.index({ owner: 1, habiticaUserId: 1, taskId: 1 }, { unique: true });

export const DailyGoal = model<DailyGoalRecord>('DailyGoal', dailyGoalSchema);
