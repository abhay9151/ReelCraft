import { z } from "zod";
import { timelineSchema } from "./timeline.js";

export {
  timelineClipSchema,
  timelineSchema,
  timelineTrackSchema,
  validateTimeline,
  type Timeline,
  type TimelineClip,
  type TimelineTrack,
  type TimelineValidationContext
} from "./timeline.js";
export {
  addCaption,
  addClip,
  addTrack,
  deleteClip,
  moveClip,
  setCropX,
  setAutoDuck,
  setSpeed,
  setVolume,
  splitClip,
  timelineOperationFromInput,
  trimClip,
  updateCaption,
  timelineOperationInputSchema,
  type TimelineOperation,
  type TimelineOperationInput
} from "./operations.js";
export {
  groupCaptionWords,
  type CaptionGroup,
  type TimedWord
} from "./captions.js";
export { History, type HistoryEntry, type HistoryOptions } from "./history.js";
export {
  realtimeChannel,
  realtimeEventSchema,
  type RealtimeEvent
} from "./events.js";
export {
  TimelineOperationError,
  TimelineValidationError
} from "./errors.js";

export const ingestJobDataSchema = z.object({
  projectId: z.string().min(1),
  sourceUrl: z.string().url(),
  assetId: z.string().min(1).optional(),
  bucket: z.string().min(1).optional(),
  key: z.string().min(1).optional()
}).superRefine((job, context) => {
  if ((job.bucket === undefined) !== (job.key === undefined)) {
    context.addIssue({
      code: "custom",
      message: "bucket and key must be provided together"
    });
  }
});

export const renderResolutionSchema = z.enum(["720p", "1080p", "1440p"]);
export const renderFormatSchema = z.enum(["mp4", "mov"]);

export const renderJobDataSchema = z.object({
  projectId: z.string().min(1),
  version: z.number().int().positive(),
  timeline: timelineSchema,
  assetSources: z.array(z.object({
    assetId: z.string().min(1),
    key: z.string().min(1)
  })),
  speechIntervals: z.array(z.object({
    start: z.number().finite().nonnegative(),
    end: z.number().finite().nonnegative()
  }).refine((interval) => interval.end > interval.start, {
    message: "Speech interval end must be after its start",
    path: ["end"]
  })).optional(),
  renderJobId: z.string().min(1).optional(),
  resolution: renderResolutionSchema,
  format: renderFormatSchema
});

export type IngestJobData = z.infer<typeof ingestJobDataSchema>;
export type RenderJobData = z.infer<typeof renderJobDataSchema>;
export type RenderResolution = RenderJobData["resolution"];
export type RenderFormat = RenderJobData["format"];
