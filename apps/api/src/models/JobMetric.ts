import mongoose, { Schema, type Model } from "mongoose";

export type JobMetricRecord = {
  queueType: "ingest" | "render";
  jobId: string;
  status: "waiting" | "active" | "completed" | "failed";
  queuedAt: Date;
  startedAt?: Date;
  attemptStartedAt?: Date;
  finishedAt?: Date;
  queueLatencyMs?: number;
  processingTimeMs?: number;
  attemptsMade: number;
  createdAt?: Date;
  updatedAt?: Date;
};

const jobMetricSchema = new Schema<JobMetricRecord>(
  {
    queueType: { type: String, enum: ["ingest", "render"], required: true },
    jobId: { type: String, required: true },
    status: {
      type: String,
      enum: ["waiting", "active", "completed", "failed"],
      required: true
    },
    queuedAt: { type: Date, required: true },
    startedAt: { type: Date },
    attemptStartedAt: { type: Date },
    finishedAt: { type: Date },
    queueLatencyMs: { type: Number, min: 0 },
    processingTimeMs: { type: Number, min: 0 },
    attemptsMade: { type: Number, min: 0, required: true, default: 0 }
  },
  { timestamps: true }
);

jobMetricSchema.index({ queueType: 1, jobId: 1 }, { unique: true });
jobMetricSchema.index(
  { queuedAt: 1 },
  { expireAfterSeconds: 90 * 24 * 60 * 60 }
);

export const JobMetric =
  (mongoose.models.JobMetric as Model<JobMetricRecord> | undefined) ??
  mongoose.model<JobMetricRecord>("JobMetric", jobMetricSchema);
