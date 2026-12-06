import { z } from "zod";
import { TimelineValidationError } from "./errors.js";

const nonNegativeTime = z.number().finite().nonnegative();
const captionWordSchema = z.object({
  start: nonNegativeTime,
  end: z.number().finite().positive(),
  text: z.string().min(1)
}).refine((word) => word.end >= word.start, {
  message: "Caption word end must not be before its start",
  path: ["end"]
});

export const timelineClipSchema = z.object({
  id: z.string().min(1),
  assetId: z.string().min(1),
  srcIn: nonNegativeTime,
  srcOut: z.number().finite().positive(),
  start: nonNegativeTime,
  speed: z.number().finite().positive(),
  volume: z.number().finite().nonnegative(),
  cropX: z.number().finite().min(0).max(1).optional(),
  text: z.string().optional(),
  style: z.record(z.string(), z.unknown()).optional(),
  captionWords: z.array(captionWordSchema).optional(),
  fadeIn: nonNegativeTime.optional(),
  fadeOut: nonNegativeTime.optional(),
  autoDuckEnabled: z.boolean().optional(),
  duckVolume: z.number().finite().nonnegative().max(1).optional()
}).refine((clip) => clip.srcOut > clip.srcIn, {
  message: "srcOut must be greater than srcIn",
  path: ["srcOut"]
});

export const timelineTrackSchema = z.object({
  id: z.string().min(1),
  type: z.enum(["video", "audio", "caption", "music"]),
  clips: z.array(timelineClipSchema)
});

export const timelineSchema = z.object({
  id: z.string().min(1),
  version: z.number().int().positive(),
  fps: z.number().finite().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  tracks: z.array(timelineTrackSchema)
}).superRefine((timeline, context) => {
  const trackIds = new Set<string>();
  const clipIds = new Set<string>();

  for (const [trackIndex, track] of timeline.tracks.entries()) {
    if (trackIds.has(track.id)) {
      context.addIssue({
        code: "custom",
        message: `Duplicate track id: ${track.id}`,
        path: ["tracks", trackIndex, "id"]
      });
    }
    trackIds.add(track.id);

    const clips = track.clips
      .map((clip, clipIndex) => ({
        clip,
        clipIndex,
        end: clip.start + (clip.srcOut - clip.srcIn) / clip.speed
      }))
      .sort((left, right) => left.clip.start - right.clip.start);

    for (const { clip, clipIndex } of clips) {
      if (clipIds.has(clip.id)) {
        context.addIssue({
          code: "custom",
          message: `Duplicate clip id: ${clip.id}`,
          path: ["tracks", trackIndex, "clips", clipIndex, "id"]
        });
      }
      clipIds.add(clip.id);
    }

    let furthestEnd = -Infinity;
    let furthestClipId = "";
    for (const current of clips) {
      if (current.clip.start < furthestEnd) {
        context.addIssue({
          code: "custom",
          message: `Clip ${current.clip.id} overlaps clip ${furthestClipId} on track ${track.id}`,
          path: ["tracks", trackIndex, "clips", current.clipIndex, "start"]
        });
      }
      if (current.end > furthestEnd) {
        furthestEnd = current.end;
        furthestClipId = current.clip.id;
      }
    }
  }
});

export type TimelineClip = z.infer<typeof timelineClipSchema>;
export type TimelineTrack = z.infer<typeof timelineTrackSchema>;
export type Timeline = z.infer<typeof timelineSchema>;

export type TimelineValidationContext = {
  assetDurations?: Readonly<Record<string, number>>;
};

export function validateTimeline(
  input: unknown,
  validationContext: TimelineValidationContext = {}
): Timeline {
  const timeline = timelineSchema.parse(input);
  const { assetDurations } = validationContext;

  if (assetDurations) {
    for (const track of timeline.tracks) {
      for (const clip of track.clips) {
        if (track.type === "caption") {
          continue;
        }

        const duration = assetDurations[clip.assetId];
        if (duration === undefined) {
          throw new TimelineValidationError(
            `Missing duration for asset ${clip.assetId}`
          );
        }
        if (!Number.isFinite(duration) || duration <= 0) {
          throw new TimelineValidationError(
            `Invalid duration for asset ${clip.assetId}`
          );
        }
        if (clip.srcOut > duration) {
          throw new TimelineValidationError(
            `Clip ${clip.id} ends at ${clip.srcOut}s beyond asset ${clip.assetId} duration ${duration}s`
          );
        }
      }
    }
  }

  return timeline;
}
