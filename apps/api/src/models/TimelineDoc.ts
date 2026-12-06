import mongoose, { Schema, Types, type Model } from "mongoose";
import type { Timeline } from "@clipforge/shared";

export type TimelineDocRecord = {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  version: number;
  data: Timeline;
  createdAt?: Date;
  updatedAt?: Date;
};

const timelineDocSchema = new Schema(
  {
    projectId: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      required: true,
      unique: true
    },
    version: { type: Number, required: true, min: 1 },
    data: { type: Schema.Types.Mixed, required: true }
  },
  { timestamps: true }
);

export const TimelineDoc =
  (mongoose.models.TimelineDoc as Model<TimelineDocRecord> | undefined) ??
  mongoose.model<TimelineDocRecord>("TimelineDoc", timelineDocSchema);
