import mongoose, { Schema, Types, type Model } from "mongoose";
import type { TimelineOperationInput } from "@clipforge/shared";

export type OpLogRecord = {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  version: number;
  ops: TimelineOperationInput[];
  inverseOps: TimelineOperationInput[];
  source: "user" | "agent";
  label: string;
  action: "apply" | "undo" | "redo";
  targetVersion?: number;
  createdAt?: Date;
  updatedAt?: Date;
};

const opLogSchema = new Schema(
  {
    projectId: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      required: true
    },
    version: { type: Number, required: true, min: 2 },
    ops: { type: [Schema.Types.Mixed], required: true },
    inverseOps: { type: [Schema.Types.Mixed], required: true },
    source: { type: String, enum: ["user", "agent"], required: true },
    label: { type: String, required: true },
    action: {
      type: String,
      enum: ["apply", "undo", "redo"],
      required: true,
      default: "apply"
    },
    targetVersion: { type: Number }
  },
  { timestamps: true }
);

opLogSchema.index({ projectId: 1, version: 1 }, { unique: true });

export const OpLog =
  (mongoose.models.OpLog as Model<OpLogRecord> | undefined) ??
  mongoose.model<OpLogRecord>("OpLog", opLogSchema);
