import mongoose, { Schema, Types, type Model } from "mongoose";

export type RenderJobRecord = {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  version: number;
  status: "queued" | "processing" | "completed" | "failed";
  progress: number;
  outputUrl?: string;
  error?: string;
  bullJobId?: string;
  createdAt?: Date;
  updatedAt?: Date;
};

const renderJobSchema = new Schema(
  {
    projectId: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      required: true,
      index: true
    },
    version: { type: Number, required: true, min: 1 },
    status: {
      type: String,
      enum: ["queued", "processing", "completed", "failed"],
      required: true,
      default: "queued"
    },
    progress: { type: Number, min: 0, max: 100, default: 0 },
    outputUrl: { type: String },
    error: { type: String },
    bullJobId: { type: String }
  },
  { timestamps: true }
);

export const RenderJob =
  (mongoose.models.RenderJob as Model<RenderJobRecord> | undefined) ??
  mongoose.model<RenderJobRecord>("RenderJob", renderJobSchema);
