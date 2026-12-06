import { z } from "zod";
import { timelineOperationInputSchema } from "./operations.js";

export const realtimeChannel = "clipforge:realtime";

const assetSegmentSchema = z.object({
  start: z.number().min(0),
  end: z.number().min(0),
  text: z.string(),
  silenceRatio: z.number().min(0).max(1),
  sceneId: z.string().min(1),
  visualCaption: z.string().trim().min(1).max(500).optional(),
  visualTags: z.array(z.enum(["face", "blurry", "outdoor", "screen-recording"])).max(4).optional()
});

const assetSceneSchema = z.object({
  id: z.string().min(1),
  time: z.number().min(0),
  thumbnailUrl: z.string().url()
});

const transcriptWordSchema = z.object({
  start: z.number().min(0),
  end: z.number().min(0),
  word: z.string()
}).refine((word) => word.end >= word.start, {
  message: "Word end must not be before its start",
  path: ["end"]
});

const silenceIntervalSchema = z.object({
  start: z.number().min(0),
  end: z.number().min(0)
}).refine((silence) => silence.end >= silence.start, {
  message: "Silence end must not be before its start",
  path: ["end"]
});

export const realtimeEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("timeline:updated"),
    projectId: z.string().min(1),
    version: z.number().int().positive(),
    ops: z.array(timelineOperationInputSchema),
    source: z.enum(["user", "agent"]),
    label: z.string().min(1)
  }),
  z.object({
    type: z.literal("asset:progress"),
    projectId: z.string().min(1),
    assetId: z.string().min(1),
    progress: z.number().int().min(0).max(100),
    status: z.enum(["uploading", "queued", "processing", "ready", "failed"]),
    error: z.string().optional()
  }),
  z.object({
    type: z.literal("asset:processed"),
    projectId: z.string().min(1),
    assetId: z.string().min(1),
    duration: z.number().positive(),
    hasAudio: z.boolean(),
    proxyUrl: z.string().url(),
    transcript: z.string(),
    words: z.array(transcriptWordSchema),
    silences: z.array(silenceIntervalSchema),
    segments: z.array(assetSegmentSchema),
    scenes: z.array(assetSceneSchema)
  }),
  z.object({
    type: z.literal("render:progress"),
    projectId: z.string().min(1),
    renderJobId: z.string().min(1),
    progress: z.number().int().min(0).max(100),
    status: z.enum(["queued", "processing", "completed", "failed"]),
    error: z.string().optional(),
    downloadUrl: z.string().url().optional()
  }),
  z.object({
    type: z.literal("agent:progress"),
    projectId: z.string().min(1),
    requestId: z.string().uuid(),
    step: z.enum(["analyzing", "planning", "editing"])
  })
]);

export type RealtimeEvent = z.infer<typeof realtimeEventSchema>;
