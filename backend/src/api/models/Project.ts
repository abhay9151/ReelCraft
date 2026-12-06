import mongoose, { Schema, Types, type Model } from "mongoose";

export type ProjectRecord = {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  name: string;
  description?: string;
  kind: "standard" | "short" | "demo";
  shortSourceProjectId?: Types.ObjectId;
  shortRank?: number;
  shortTitle?: string;
  shortHook?: string;
  shortStart?: number;
  shortEnd?: number;
  shortScore?: number;
  shortReason?: string;
  createdAt?: Date;
  updatedAt?: Date;
};

const projectSchema = new Schema(
  {
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },
    name: { type: String, required: true, trim: true, minlength: 1 },
    description: { type: String, trim: true },
    kind: {
      type: String,
      enum: ["standard", "short", "demo"],
      default: "standard"
    },
    shortSourceProjectId: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      index: true
    },
    shortRank: { type: Number, min: 1, max: 3 },
    shortTitle: { type: String, trim: true, maxlength: 80 },
    shortHook: { type: String, trim: true, maxlength: 160 },
    shortStart: { type: Number, min: 0 },
    shortEnd: { type: Number, min: 0 },
    shortScore: { type: Number, min: 0, max: 100 },
    shortReason: { type: String, trim: true, maxlength: 300 }
  },
  { timestamps: true }
);

export const Project =
  (mongoose.models.Project as Model<ProjectRecord> | undefined) ??
  mongoose.model<ProjectRecord>("Project", projectSchema);
