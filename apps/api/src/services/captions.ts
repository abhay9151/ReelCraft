import {
  groupCaptionWords,
  type Timeline,
  type TimelineOperationInput
} from "@clipforge/shared";
import { HttpError } from "./errors.js";

type CaptionAsset = {
  assetId: string;
  words: Array<{ start: number; end: number; word: string }>;
};

export function generateCaptionOperations(
  timeline: Timeline,
  assets: CaptionAsset[]
): TimelineOperationInput[] {
  const assetById = new Map(assets.map((asset) => [asset.assetId, asset]));
  const sourceTrack = timeline.tracks.find(
    (track) => track.type === "video" && track.clips.length > 0
  ) ?? timeline.tracks.find(
    (track) => track.type === "audio" && track.clips.length > 0
  );
  if (!sourceTrack) {
    throw new HttpError(422, "Add video or narration clips before generating captions");
  }

  const groups = sourceTrack.clips.flatMap((clip) => {
    const asset = assetById.get(clip.assetId);
    if (!asset) return [];
    const mappedWords = asset.words.flatMap((word) => {
      const start = Math.max(word.start, clip.srcIn);
      const end = Math.min(word.end, clip.srcOut);
      if (end <= start) return [];
      return [{
        start: clip.start + (start - clip.srcIn) / clip.speed,
        end: clip.start + (end - clip.srcIn) / clip.speed,
        word: word.word
      }];
    });
    return groupCaptionWords(mappedWords);
  }).sort((left, right) => left.start - right.start);

  if (groups.length === 0) {
    throw new HttpError(422, "No word-level transcript timestamps are available for the timeline");
  }

  const captionTrack = timeline.tracks.find((track) => track.type === "caption");
  const captionTrackId = captionTrack?.id ?? uniqueTrackId(timeline);
  const operations: TimelineOperationInput[] = [];
  if (!captionTrack) {
    operations.push({
      type: "addTrack",
      track: { id: captionTrackId, type: "caption", clips: [] }
    });
  } else {
    for (const clip of captionTrack.clips) {
      operations.push({ type: "deleteClip", clipId: clip.id });
    }
  }

  const occupiedIds = new Set(
    timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.id))
  );
  let previousEnd = 0;
  groups.forEach((group, index) => {
    const start = Math.max(group.start, previousEnd);
    const end = group.end;
    if (end <= start) return;
    const id = uniqueClipId(occupiedIds, `caption-${index + 1}`);
    const relativeShift = start - group.start;
    const captionWords = group.words
      .filter((word) => word.end > relativeShift)
      .map((word) => ({
        start: Math.max(0, word.start - relativeShift),
        end: word.end - relativeShift,
        text: word.text
      }));
    operations.push({
      type: "addCaption",
      id,
      trackId: captionTrackId,
      start,
      duration: end - start,
      text: group.text,
      style: { preset: "default", karaoke: false },
      captionWords
    });
    previousEnd = end;
  });
  return operations;
}

function uniqueTrackId(timeline: Timeline): string {
  const ids = new Set(timeline.tracks.map((track) => track.id));
  let suffix = 1;
  while (ids.has(`captions-${suffix}`)) suffix += 1;
  return `captions-${suffix}`;
}

function uniqueClipId(occupied: Set<string>, base: string): string {
  let id = base;
  let suffix = 1;
  while (occupied.has(id)) {
    id = `${base}-${suffix++}`;
  }
  occupied.add(id);
  return id;
}
