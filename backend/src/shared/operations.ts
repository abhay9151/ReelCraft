import { z } from "zod";
import { TimelineOperationError } from "./errors.js";
import {
  timelineClipSchema,
  timelineTrackSchema,
  validateTimeline,
  type Timeline,
  type TimelineClip,
  type TimelineTrack,
  type TimelineValidationContext
} from "./timeline.js";

export const timelineOperationInputSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("addClip"),
    trackId: z.string().min(1),
    clip: timelineClipSchema
  }),
  z.object({ type: z.literal("deleteClip"), clipId: z.string().min(1) }),
  z.object({
    type: z.literal("trimClip"),
    clipId: z.string().min(1),
    srcIn: z.number().finite().nonnegative().optional(),
    srcOut: z.number().finite().positive().optional()
  }).refine((operation) =>
    operation.srcIn !== undefined || operation.srcOut !== undefined
  ),
  z.object({
    type: z.literal("splitClip"),
    clipId: z.string().min(1),
    at: z.number().finite().nonnegative(),
    newClipId: z.string().min(1)
  }),
  z.object({
    type: z.literal("moveClip"),
    clipId: z.string().min(1),
    start: z.number().finite().nonnegative(),
    trackId: z.string().min(1).optional()
  }),
  z.object({
    type: z.literal("setSpeed"),
    clipId: z.string().min(1),
    speed: z.number().finite().positive()
  }),
  z.object({
    type: z.literal("setVolume"),
    clipId: z.string().min(1),
    volume: z.number().finite().nonnegative()
  }),
  z.object({
    type: z.literal("setCropX"),
    clipId: z.string().min(1),
    cropX: z.number().finite().min(0).max(1).nullable()
  }),
  z.object({ type: z.literal("addTrack"), track: timelineTrackSchema }),
  z.object({
    type: z.literal("deleteTrack"),
    trackId: z.string().min(1)
  }),
  z.object({
    type: z.literal("addCaption"),
    id: z.string().min(1),
    trackId: z.string().min(1),
    start: z.number().finite().nonnegative(),
    duration: z.number().finite().positive(),
    text: z.string(),
    style: z.record(z.string(), z.unknown()).optional(),
    captionWords: z.array(z.object({
      start: z.number().finite().nonnegative(),
      end: z.number().finite().positive(),
      text: z.string().min(1)
    })).optional()
  }),
  z.object({
    type: z.literal("updateCaption"),
    clipId: z.string().min(1),
    text: z.string(),
    style: z.record(z.string(), z.unknown()).nullable().optional()
  }),
  z.object({
    type: z.literal("setAutoDuck"),
    clipId: z.string().min(1),
    enabled: z.boolean().nullable(),
    duckVolume: z.number().finite().nonnegative().max(1).nullable().optional()
  })
]);

export type TimelineOperationInput = z.infer<
  typeof timelineOperationInputSchema
>;

export interface TimelineOperation {
  readonly type: string;
  apply(timeline: Timeline, context?: TimelineValidationContext): Timeline;
  inverse(timeline: Timeline): TimelineOperation;
  toInputs(): TimelineOperationInput[];
}

type TimelineTransform = (timeline: Timeline) => Timeline;
type InverseFactory = (timeline: Timeline) => TimelineOperation;

function command(
  type: string,
  input: TimelineOperationInput,
  transform: TimelineTransform,
  inverseFactory: InverseFactory
): TimelineOperation {
  return {
    type,
    apply(timeline, context = {}) {
      return validateTimeline(transform(timeline), context);
    },
    inverse: inverseFactory,
    toInputs: () => [input]
  };
}

function findClip(
  timeline: Timeline,
  clipId: string
): { track: TimelineTrack; clip: TimelineClip } {
  for (const track of timeline.tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip) {
      return { track, clip };
    }
  }
  throw new TimelineOperationError(`Clip not found: ${clipId}`);
}

function editClip(
  timeline: Timeline,
  clipId: string,
  update: (clip: TimelineClip) => TimelineClip,
  trackId?: string
): Timeline {
  const { track: sourceTrack } = findClip(timeline, clipId);
  const destinationTrackId = trackId ?? sourceTrack.id;
  const destinationTrack = timeline.tracks.find(
    (track) => track.id === destinationTrackId
  );
  if (!destinationTrack) {
    throw new TimelineOperationError(`Track not found: ${destinationTrackId}`);
  }

  const clip = sourceTrack.clips.find((candidate) => candidate.id === clipId)!;
  const updatedClip = update(clip);
  return {
    ...timeline,
    tracks: timeline.tracks.map((track) => {
      if (track.id === sourceTrack.id && track.id === destinationTrackId) {
        return {
          ...track,
          clips: track.clips.map((candidate) =>
            candidate.id === clipId ? updatedClip : candidate
          )
        };
      }
      if (track.id === sourceTrack.id) {
        return {
          ...track,
          clips: track.clips.filter((candidate) => candidate.id !== clipId)
        };
      }
      if (track.id === destinationTrackId) {
        return { ...track, clips: [...track.clips, updatedClip] };
      }
      return track;
    })
  };
}

function composite(operations: TimelineOperation[]): TimelineOperation {
  return {
    type: "composite",
    apply(timeline, context = {}) {
      return operations.reduce(
        (current, operation) => operation.apply(current, context),
        timeline
      );
    },
    toInputs: () => operations.flatMap((operation) => operation.toInputs()),
    inverse(timeline) {
      let current = timeline;
      const inverses: TimelineOperation[] = [];
      for (const operation of [...operations].reverse()) {
        inverses.push(operation.inverse(current));
        current = operation.apply(current);
      }
      return composite(inverses);
    }
  };
}

export function addClip(input: {
  trackId: string;
  clip: TimelineClip;
}): TimelineOperation {
  return command(
    "addClip",
    { type: "addClip", ...input },
    (timeline) => {
      const track = timeline.tracks.find(
        (candidate) => candidate.id === input.trackId
      );
      if (!track) {
        throw new TimelineOperationError(`Track not found: ${input.trackId}`);
      }
      if (timeline.tracks.some((candidate) =>
        candidate.clips.some((clip) => clip.id === input.clip.id)
      )) {
        throw new TimelineOperationError(
          `Clip already exists: ${input.clip.id}`
        );
      }
      return {
        ...timeline,
        tracks: timeline.tracks.map((candidate) =>
          candidate.id === track.id
            ? { ...candidate, clips: [...candidate.clips, input.clip] }
            : candidate
        )
      };
    },
    () => deleteClip(input.clip.id)
  );
}

export function deleteClip(clipId: string): TimelineOperation {
  return command(
    "deleteClip",
    { type: "deleteClip", clipId },
    (timeline) => {
      const { track } = findClip(timeline, clipId);
      return {
        ...timeline,
        tracks: timeline.tracks.map((candidate) =>
          candidate.id === track.id
            ? {
                ...candidate,
                clips: candidate.clips.filter((clip) => clip.id !== clipId)
              }
            : candidate
        )
      };
    },
    (timeline) => {
      const { track, clip } = findClip(timeline, clipId);
      return addClip({ trackId: track.id, clip });
    }
  );
}

export function trimClip(
  clipId: string,
  trim: { srcIn?: number; srcOut?: number }
): TimelineOperation {
  if (trim.srcIn === undefined && trim.srcOut === undefined) {
    throw new TimelineOperationError("trimClip requires srcIn, srcOut, or both");
  }
  return command(
    "trimClip",
    { type: "trimClip", clipId, ...trim },
    (timeline) =>
      editClip(timeline, clipId, (clip) => ({ ...clip, ...trim })),
    (timeline) => {
      const { clip } = findClip(timeline, clipId);
      return trimClip(clipId, { srcIn: clip.srcIn, srcOut: clip.srcOut });
    }
  );
}

export function splitClip(
  clipId: string,
  at: number,
  newClipId: string
): TimelineOperation {
  return command(
    "splitClip",
    { type: "splitClip", clipId, at, newClipId },
    (timeline) => {
      const { track, clip } = findClip(timeline, clipId);
      const splitSourceTime = clip.srcIn + (at - clip.start) * clip.speed;
      const clipEnd = clip.start + (clip.srcOut - clip.srcIn) / clip.speed;
      if (!Number.isFinite(at) || at <= clip.start || at >= clipEnd) {
        throw new TimelineOperationError(`Split point must be inside clip ${clipId}`);
      }
      if (timeline.tracks.some((candidate) =>
        candidate.clips.some((candidateClip) => candidateClip.id === newClipId)
      )) {
        throw new TimelineOperationError(`Clip already exists: ${newClipId}`);
      }
      const firstClip = { ...clip, srcOut: splitSourceTime };
      const secondClip = {
        ...clip,
        id: newClipId,
        srcIn: splitSourceTime,
        start: at
      };
      return {
        ...timeline,
        tracks: timeline.tracks.map((candidate) =>
          candidate.id === track.id
            ? {
                ...candidate,
                clips: candidate.clips.flatMap((candidateClip) =>
                  candidateClip.id === clipId
                    ? [firstClip, secondClip]
                    : [candidateClip]
                )
              }
            : candidate
        )
      };
    },
    (timeline) => {
      const { clip } = findClip(timeline, clipId);
      return composite([
        deleteClip(newClipId),
        trimClip(clipId, { srcOut: clip.srcOut })
      ]);
    }
  );
}

export function moveClip(
  clipId: string,
  position: { start: number; trackId?: string }
): TimelineOperation {
  return command(
    "moveClip",
    { type: "moveClip", clipId, ...position },
    (timeline) =>
      editClip(
        timeline,
        clipId,
        (clip) => ({ ...clip, start: position.start }),
        position.trackId
      ),
    (timeline) => {
      const { track, clip } = findClip(timeline, clipId);
      return moveClip(clipId, { start: clip.start, trackId: track.id });
    }
  );
}

export function setSpeed(clipId: string, speed: number): TimelineOperation {
  return command(
    "setSpeed",
    { type: "setSpeed", clipId, speed },
    (timeline) => editClip(timeline, clipId, (clip) => ({ ...clip, speed })),
    (timeline) => {
      const { clip } = findClip(timeline, clipId);
      return setSpeed(clipId, clip.speed);
    }
  );
}

export function setVolume(clipId: string, volume: number): TimelineOperation {
  return command(
    "setVolume",
    { type: "setVolume", clipId, volume },
    (timeline) => editClip(timeline, clipId, (clip) => ({ ...clip, volume })),
    (timeline) => {
      const { clip } = findClip(timeline, clipId);
      return setVolume(clipId, clip.volume);
    }
  );
}

export function setCropX(
  clipId: string,
  cropX: number | null
): TimelineOperation {
  return command(
    "setCropX",
    { type: "setCropX", clipId, cropX },
    (timeline) => {
      const { track } = findClip(timeline, clipId);
      if (track.type !== "video") {
        throw new TimelineOperationError(`Clip ${clipId} is not on a video track`);
      }
      return editClip(timeline, clipId, (clip) => {
        const updated = { ...clip };
        if (cropX === null) {
          delete updated.cropX;
        } else {
          updated.cropX = cropX;
        }
        return updated;
      });
    },
    (timeline) => {
      const { clip } = findClip(timeline, clipId);
      return setCropX(clipId, clip.cropX ?? null);
    }
  );
}

export function addTrack(track: TimelineTrack): TimelineOperation {
  const validatedTrack = timelineTrackSchema.parse(track);
  return command(
    "addTrack",
    { type: "addTrack", track: validatedTrack },
    (timeline) => {
      if (timeline.tracks.some((candidate) => candidate.id === validatedTrack.id)) {
        throw new TimelineOperationError(
          `Track already exists: ${validatedTrack.id}`
        );
      }
      return { ...timeline, tracks: [...timeline.tracks, validatedTrack] };
    },
    () => deleteTrack(validatedTrack.id)
  );
}

function deleteTrack(trackId: string): TimelineOperation {
  return command(
    "deleteTrack",
    { type: "deleteTrack", trackId },
    (timeline) => {
      const track = timeline.tracks.find((candidate) => candidate.id === trackId);
      if (!track) {
        throw new TimelineOperationError(`Track not found: ${trackId}`);
      }
      return {
        ...timeline,
        tracks: timeline.tracks.filter((candidate) => candidate.id !== trackId)
      };
    },
    (timeline) => {
      const track = timeline.tracks.find((candidate) => candidate.id === trackId);
      if (!track) {
        throw new TimelineOperationError(`Track not found: ${trackId}`);
      }
      return addTrack(track);
    }
  );
}

export function addCaption(input: {
  id: string;
  trackId: string;
  start: number;
  duration: number;
  text: string;
  style?: Record<string, unknown>;
  captionWords?: Array<{ start: number; end: number; text: string }>;
}): TimelineOperation {
  return command(
    "addCaption",
    { type: "addCaption", ...input },
    (timeline) => {
      const track = timeline.tracks.find(
        (candidate) => candidate.id === input.trackId
      );
      if (!track || track.type !== "caption") {
        throw new TimelineOperationError(
          `Caption track not found: ${input.trackId}`
        );
      }
      const clip: TimelineClip = {
        id: input.id,
        assetId: `caption:${input.id}`,
        srcIn: 0,
        srcOut: input.duration,
        start: input.start,
        speed: 1,
        volume: 0,
        text: input.text,
        ...(input.style === undefined ? {} : { style: input.style }),
        ...(input.captionWords === undefined ? {} : { captionWords: input.captionWords })
      };
      if (timeline.tracks.some((candidate) =>
        candidate.clips.some((candidateClip) => candidateClip.id === clip.id)
      )) {
        throw new TimelineOperationError(`Clip already exists: ${clip.id}`);
      }
      return {
        ...timeline,
        tracks: timeline.tracks.map((candidate) =>
          candidate.id === input.trackId
            ? { ...candidate, clips: [...candidate.clips, clip] }
            : candidate
        )
      };
    },
    () => deleteClip(input.id)
  );
}

export function updateCaption(input: {
  clipId: string;
  text: string;
  style?: Record<string, unknown> | null;
}): TimelineOperation {
  return command(
    "updateCaption",
    { type: "updateCaption", ...input },
    (timeline) => {
      const { track } = findClip(timeline, input.clipId);
      if (track.type !== "caption") {
        throw new TimelineOperationError(`Clip ${input.clipId} is not a caption`);
      }
      return editClip(timeline, input.clipId, (clip) => {
        const updated = { ...clip, text: input.text };
        if (input.style === null) {
          delete updated.style;
        } else if (input.style !== undefined) {
          updated.style = input.style;
        }
        return updated;
      });
    },
    (timeline) => {
      const { clip } = findClip(timeline, input.clipId);
      return updateCaption({
        clipId: input.clipId,
        text: clip.text ?? "",
        style: clip.style ?? null
      });
    }
  );
}

export function setAutoDuck(input: {
  clipId: string;
  enabled: boolean | null;
  duckVolume?: number | null;
}): TimelineOperation {
  return command(
    "setAutoDuck",
    { type: "setAutoDuck", ...input },
    (timeline) => {
      const { track } = findClip(timeline, input.clipId);
      if (track.type !== "music") {
        throw new TimelineOperationError(`Clip ${input.clipId} is not on a music track`);
      }
      return editClip(timeline, input.clipId, (clip) => {
        const updated = { ...clip };
        if (input.enabled === null) {
          delete updated.autoDuckEnabled;
        } else {
          updated.autoDuckEnabled = input.enabled;
        }
        if (input.duckVolume === null) {
          delete updated.duckVolume;
        } else if (input.duckVolume !== undefined) {
          updated.duckVolume = input.duckVolume;
        }
        return updated;
      });
    },
    (timeline) => {
      const { clip } = findClip(timeline, input.clipId);
      return setAutoDuck({
        clipId: input.clipId,
        enabled: clip.autoDuckEnabled ?? null,
        duckVolume: clip.duckVolume ?? null
      });
    }
  );
}

export function timelineOperationFromInput(
  input: TimelineOperationInput
): TimelineOperation {
  switch (input.type) {
    case "addClip":
      return addClip({ trackId: input.trackId, clip: input.clip });
    case "deleteClip":
      return deleteClip(input.clipId);
    case "trimClip":
      return trimClip(input.clipId, {
        ...(input.srcIn === undefined ? {} : { srcIn: input.srcIn }),
        ...(input.srcOut === undefined ? {} : { srcOut: input.srcOut })
      });
    case "splitClip":
      return splitClip(input.clipId, input.at, input.newClipId);
    case "moveClip":
      return moveClip(input.clipId, {
        start: input.start,
        ...(input.trackId === undefined ? {} : { trackId: input.trackId })
      });
    case "setSpeed":
      return setSpeed(input.clipId, input.speed);
    case "setVolume":
      return setVolume(input.clipId, input.volume);
    case "setCropX":
      return setCropX(input.clipId, input.cropX);
    case "addTrack":
      return addTrack(input.track);
    case "deleteTrack":
      return deleteTrack(input.trackId);
    case "addCaption":
      return addCaption({
        id: input.id,
        trackId: input.trackId,
        start: input.start,
        duration: input.duration,
        text: input.text,
        ...(input.style === undefined ? {} : { style: input.style }),
        ...(input.captionWords === undefined ? {} : { captionWords: input.captionWords })
      });
    case "updateCaption":
      return updateCaption({
        clipId: input.clipId,
        text: input.text,
        ...(input.style === undefined ? {} : { style: input.style })
      });
    case "setAutoDuck":
      return setAutoDuck({
        clipId: input.clipId,
        enabled: input.enabled,
        ...(input.duckVolume === undefined ? {} : { duckVolume: input.duckVolume })
      });
  }
}
