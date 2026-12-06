import mongoose, { Schema, Types, type Model } from "mongoose";

export type AssetRecord = {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  url: string;
  proxyUrl?: string;
  objectKey?: string;
  uploadId?: string;
  completedUploadId?: string;
  objectUploaded?: boolean;
  ingestionQueued?: boolean;
  originalFileName?: string;
  contentType?: string;
  sourceType: "upload" | "stock" | "music";
  fileSize?: number;
  duration?: number;
  hasAudio?: boolean;
  status: "uploading" | "queued" | "processing" | "ready" | "failed";
  progress: number;
  transcript?: string;
  words: Array<{ start: number; end: number; word: string }>;
  silences: Array<{ start: number; end: number }>;
  segments: Array<{
    start: number;
    end: number;
    text: string;
    silenceRatio: number;
    sceneId: string;
    visualCaption?: string;
    visualTags?: Array<"face" | "blurry" | "outdoor" | "screen-recording">;
  }>;
  scenes: Array<{ id: string; time: number; thumbnailUrl: string }>;
  error?: string;
  createdAt?: Date;
  updatedAt?: Date;
};

const segmentSchema = new Schema(
  {
    start: { type: Number, required: true, min: 0 },
    end: { type: Number, required: true, min: 0 },
    text: { type: String, required: true },
    silenceRatio: { type: Number, required: true, min: 0, max: 1 },
    sceneId: { type: String, required: true },
    visualCaption: { type: String, maxlength: 500 },
    visualTags: {
      type: [{ type: String, enum: ["face", "blurry", "outdoor", "screen-recording"] }],
      default: []
    }
  },
  { _id: false }
);

const sceneSchema = new Schema(
  {
    id: { type: String, required: true },
    time: { type: Number, required: true, min: 0 },
    thumbnailUrl: { type: String, required: true }
  },
  { _id: false }
);

const wordSchema = new Schema(
  {
    start: { type: Number, required: true, min: 0 },
    end: { type: Number, required: true, min: 0 },
    word: { type: String, required: true }
  },
  { _id: false }
);

const silenceSchema = new Schema(
  {
    start: { type: Number, required: true, min: 0 },
    end: { type: Number, required: true, min: 0 }
  },
  { _id: false }
);

const assetSchema = new Schema(
  {
    projectId: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      required: true,
      index: true
    },
    url: { type: String, required: true },
    proxyUrl: { type: String },
    objectKey: { type: String },
    uploadId: { type: String },
    completedUploadId: { type: String },
    objectUploaded: { type: Boolean, default: false },
    ingestionQueued: { type: Boolean, default: false },
    originalFileName: { type: String },
    contentType: { type: String },
    sourceType: {
      type: String,
      enum: ["upload", "stock", "music"],
      default: "upload"
    },
    fileSize: { type: Number, min: 1 },
    duration: { type: Number, min: 0 },
    hasAudio: { type: Boolean },
    status: {
      type: String,
      enum: ["uploading", "queued", "processing", "ready", "failed"],
      required: true,
      default: "queued"
    },
    progress: { type: Number, min: 0, max: 100, default: 0 },
    transcript: { type: String },
    words: { type: [wordSchema], default: [] },
    silences: { type: [silenceSchema], default: [] },
    segments: { type: [segmentSchema], default: [] },
    scenes: { type: [sceneSchema], default: [] },
    error: { type: String }
  },
  { timestamps: true }
);

assetSchema.set("toJSON", {
  transform: (_document, value: Record<string, unknown>) => {
    delete value.objectKey;
    delete value.uploadId;
    delete value.completedUploadId;
    delete value.objectUploaded;
    delete value.ingestionQueued;
    return value;
  }
});

export const Asset =
  (mongoose.models.Asset as Model<AssetRecord> | undefined) ??
  mongoose.model<AssetRecord>("Asset", assetSchema);
