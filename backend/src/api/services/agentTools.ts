import {
  SchemaType,
  type FunctionDeclaration
} from "@google/generative-ai";
import {
  timelineOperationFromInput,
  timelineOperationInputSchema,
  type Timeline,
  type TimelineClip,
  type TimelineOperationInput
} from "@clipforge/shared";
import { z } from "zod";

export type HelperAsset = {
  assetId: string;
  name: string;
  duration?: number;
  segments: Array<{ start: number; end: number; text: string }>;
  silences: Array<{ start: number; end: number }>;
  hasAudio?: boolean;
  words: Array<{ start: number; end: number; word: string }>;
};

export type ImportedBroll = {
  assetId: string;
  duration: number;
};

export type HelperContext = {
  timeline: Timeline;
  assets: HelperAsset[];
  assetDurations: Readonly<Record<string, number>>;
  embedTexts?: (texts: string[]) => Promise<number[][]>;
  importBroll?: (keyword: string) => Promise<ImportedBroll>;
};

export type HelperResult = {
  operations: TimelineOperationInput[];
  message: string;
  assets?: ImportedBroll[];
};

export const helperNameByFunction = new Map([
  ["helper_removeSilences", "removeSilences"],
  ["helper_detectRepeatedTakes", "detectRepeatedTakes"],
  ["helper_tightenIntro", "tightenIntro"],
  ["helper_fitToDuration", "fitToDuration"],
  ["helper_addBroll", "addBroll"]
]);

const helperSchemas = {
  removeSilences: z.object({
    minSilenceMs: z.number().int().min(100).max(10_000)
  }),
  detectRepeatedTakes: z.object({}),
  tightenIntro: z.object({
    seconds: z.number().positive().max(120)
  }),
  fitToDuration: z.object({
    targetSeconds: z.number().positive().max(86_400)
  }),
  addBroll: z.object({
    segmentId: z.string().min(1).max(200),
    keyword: z.string().trim().min(2).max(80)
  })
} as const;

export const helperFunctionDeclarations: FunctionDeclaration[] = [
  {
    name: "helper_removeSilences",
    description: "Remove detected silent ranges from timeline clips and close the resulting gaps.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        minSilenceMs: { type: SchemaType.INTEGER }
      },
      required: ["minSilenceMs"]
    }
  },
  {
    name: "helper_detectRepeatedTakes",
    description: "Find transcript segments with cosine similarity above 0.85 and keep the most fluent take.",
    parameters: { type: SchemaType.OBJECT, properties: {} }
  },
  {
    name: "helper_tightenIntro",
    description: "Keep the highest-scored narrated video clip in the first N seconds and move it to the start.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: { seconds: { type: SchemaType.NUMBER } },
      required: ["seconds"]
    }
  },
  {
    name: "helper_fitToDuration",
    description: "Drop the lowest-scored video clips until the timeline is within five percent of the target duration.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: { targetSeconds: { type: SchemaType.NUMBER } },
      required: ["targetSeconds"]
    }
  },
  {
    name: "helper_addBroll",
    description: "Add a stock visual matching a narration segment keyword as a short faded overlay clip.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        segmentId: { type: SchemaType.STRING },
        keyword: { type: SchemaType.STRING }
      },
      required: ["segmentId", "keyword"]
    }
  }
];

export function getAvailableHelperDeclarations(canImportBroll: boolean): FunctionDeclaration[] {
  return helperFunctionDeclarations.filter(
    ({ name }) => canImportBroll || name !== "helper_addBroll"
  );
}

export function scoreTranscript(text: string, durationSeconds: number): number {
  const words = text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
  const fillerWords = words.filter((word) =>
    ["um", "uh", "erm", "er", "like", "you", "know"].includes(word)
  ).length;
  let falseStarts = (text.match(/\.{2,}|--+|—/g) ?? []).length;
  for (let index = 1; index < words.length; index += 1) {
    if (words[index] === words[index - 1]) falseStarts += 1;
  }
  if (/\b(?:and|but|because|so|to|the|a|an|i|we|you|it|they)\s*$/i.test(text.trim())) {
    falseStarts += 1;
  }
  const sentenceBonus = /[.!?]["'’”)\]]*$/.test(text.trim()) ? 1.5 : 0;
  return Math.log1p(words.length) * 2 +
    Math.min(Math.max(durationSeconds, 0), 30) * 0.08 +
    sentenceBonus -
    fillerWords * 2.5 -
    falseStarts * 1.8;
}

export function cosineSimilarity(left: number[], right: number[]): number {
  if (left.length === 0 || left.length !== right.length) return 0;
  let dot = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;
  for (let index = 0; index < left.length; index += 1) {
    const leftValue = left[index]!;
    const rightValue = right[index]!;
    dot += leftValue * rightValue;
    leftMagnitude += leftValue ** 2;
    rightMagnitude += rightValue ** 2;
  }
  if (leftMagnitude === 0 || rightMagnitude === 0) return 0;
  return dot / (Math.sqrt(leftMagnitude) * Math.sqrt(rightMagnitude));
}

export function clusterSimilarItems(
  embeddings: number[][],
  threshold = 0.85
): number[][] {
  const parents = embeddings.map((_embedding, index) => index);
  const find = (index: number): number => {
    if (parents[index] !== index) parents[index] = find(parents[index]!);
    return parents[index]!;
  };
  const union = (left: number, right: number) => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) parents[rightRoot] = leftRoot;
  };

  for (let left = 0; left < embeddings.length; left += 1) {
    for (let right = left + 1; right < embeddings.length; right += 1) {
      if (cosineSimilarity(embeddings[left]!, embeddings[right]!) > threshold) {
        union(left, right);
      }
    }
  }

  const clusters = new Map<number, number[]>();
  embeddings.forEach((_embedding, index) => {
    const root = find(index);
    const cluster = clusters.get(root) ?? [];
    cluster.push(index);
    clusters.set(root, cluster);
  });
  return [...clusters.values()].filter((cluster) => cluster.length > 1);
}

export async function executeHelperTool(
  functionName: string,
  rawArgs: Record<string, unknown>,
  context: HelperContext
): Promise<HelperResult> {
  if (functionName === "helper_removeSilences") {
    const args = helperSchemas.removeSilences.parse(rawArgs);
    return removeSilences(context, args.minSilenceMs);
  }
  if (functionName === "helper_detectRepeatedTakes") {
    helperSchemas.detectRepeatedTakes.parse(rawArgs);
    return detectRepeatedTakes(context);
  }
  if (functionName === "helper_tightenIntro") {
    const args = helperSchemas.tightenIntro.parse(rawArgs);
    return tightenIntro(context, args.seconds);
  }
  if (functionName === "helper_fitToDuration") {
    const args = helperSchemas.fitToDuration.parse(rawArgs);
    return fitToDuration(context, args.targetSeconds);
  }
  if (functionName === "helper_addBroll") {
    const args = helperSchemas.addBroll.parse(rawArgs);
    return addBroll(context, args.segmentId, args.keyword);
  }
  throw new Error(`Unknown deterministic helper: ${functionName}`);
}

function operation(input: TimelineOperationInput): TimelineOperationInput {
  return timelineOperationInputSchema.parse(input);
}

function clipDuration(clip: TimelineClip): number {
  return (clip.srcOut - clip.srcIn) / clip.speed;
}

function clipEnd(clip: TimelineClip): number {
  return clip.start + clipDuration(clip);
}

function applyInput(
  timeline: Timeline,
  input: TimelineOperationInput,
  context: HelperContext
): Timeline {
  return timelineOperationFromInput(input).apply(timeline, {
    assetDurations: context.assetDurations
  });
}

function uniqueClipId(timeline: Timeline, base: string): string {
  const existing = new Set(
    timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.id))
  );
  let suffix = 1;
  let candidate = `${base}-part`;
  while (existing.has(candidate)) {
    suffix += 1;
    candidate = `${base}-part-${suffix}`;
  }
  return candidate;
}

function removeSilences(context: HelperContext, minSilenceMs: number): HelperResult {
  let timeline = context.timeline;
  const operations: TimelineOperationInput[] = [];
  const threshold = minSilenceMs / 1000;

  for (const track of context.timeline.tracks) {
    if (track.type === "caption" || track.type === "music") continue;
    const ordered = [...track.clips].sort((left, right) => left.start - right.start);
    let removedBefore = 0;
    for (const originalClip of ordered) {
      const current = timeline.tracks
        .find((candidate) => candidate.id === track.id)
        ?.clips.find((clip) => clip.id === originalClip.id);
      if (!current) continue;

      const asset = context.assets.find((candidate) =>
        candidate.assetId === current.assetId
      );
      const silenceIntervals = mergeIntervals(
        (asset?.hasAudio === false || current.style?.stockProvider === "openverse"
          ? []
          : asset?.silences ?? [])
          .map((silence) => ({
            start: Math.max(silence.start, current.srcIn),
            end: Math.min(silence.end, current.srcOut)
          }))
          .filter((silence) => silence.end - silence.start >= threshold)
      );
      const retained = subtractIntervals(current.srcIn, current.srcOut, silenceIntervals);
      const removedDuration = silenceIntervals.reduce(
        (total, silence) => total + (silence.end - silence.start) / current.speed,
        0
      );
      const nextStart = Math.max(0, current.start - removedBefore);
      const hasSilence = removedDuration > 0.000001;

      if (hasSilence) {
        const deletion = operation({ type: "deleteClip", clipId: current.id });
        timeline = applyInput(timeline, deletion, context);
        operations.push(deletion);

        let nextId = current.id;
        let offset = 0;
        for (const [index, span] of retained.entries()) {
          const id = index === 0
            ? nextId
            : uniqueClipId(timeline, `${current.id}-${index + 1}`);
          nextId = id;
          const addition = operation({
            type: "addClip",
            trackId: track.id,
            clip: {
              ...current,
              id,
              srcIn: span.start,
              srcOut: span.end,
              start: nextStart + offset
            }
          });
          timeline = applyInput(timeline, addition, context);
          operations.push(addition);
          offset += (span.end - span.start) / current.speed;
        }
      } else if (Math.abs(current.start - nextStart) > 0.000001) {
        const move = operation({
          type: "moveClip",
          clipId: current.id,
          start: nextStart
        });
        timeline = applyInput(timeline, move, context);
        operations.push(move);
      }
      removedBefore += removedDuration;
    }
  }

  return {
    operations,
    message: operations.length
      ? `Removed detected silences using a ${minSilenceMs} ms minimum.`
      : "No detected silences met the requested minimum."
  };
}

function mergeIntervals(
  intervals: Array<{ start: number; end: number }>
): Array<{ start: number; end: number }> {
  const merged: Array<{ start: number; end: number }> = [];
  for (const interval of intervals.sort((left, right) => left.start - right.start)) {
    const previous = merged.at(-1);
    if (previous && interval.start <= previous.end) {
      previous.end = Math.max(previous.end, interval.end);
    } else if (interval.end > interval.start) {
      merged.push({ ...interval });
    }
  }
  return merged;
}

function subtractIntervals(
  start: number,
  end: number,
  removed: Array<{ start: number; end: number }>
): Array<{ start: number; end: number }> {
  const retained: Array<{ start: number; end: number }> = [];
  let cursor = start;
  for (const interval of removed) {
    if (interval.start > cursor) retained.push({ start: cursor, end: interval.start });
    cursor = Math.max(cursor, interval.end);
  }
  if (cursor < end) retained.push({ start: cursor, end });
  return retained;
}

type TranscriptRef = {
  assetId: string;
  start: number;
  end: number;
  text: string;
};

function getTranscriptRefs(assets: HelperAsset[]): TranscriptRef[] {
  return assets.flatMap((asset) =>
    asset.segments
      .filter((segment) => segment.text.trim())
      .map((segment) => ({ assetId: asset.assetId, ...segment }))
  );
}

function matchingClips(
  timeline: Timeline,
  segment: TranscriptRef
): TimelineClip[] {
  return timeline.tracks
    .filter((track) => track.type === "video" || track.type === "audio")
    .flatMap((track) => track.clips)
    .filter((clip) => {
      if (clip.assetId !== segment.assetId) return false;
      const overlap = Math.max(
        0,
        Math.min(clip.srcOut, segment.end) - Math.max(clip.srcIn, segment.start)
      );
      return overlap / Math.max(clip.srcOut - clip.srcIn, 0.001) >= 0.65;
    });
}

async function detectRepeatedTakes(context: HelperContext): Promise<HelperResult> {
  const segments = getTranscriptRefs(context.assets);
  if (segments.length < 2) {
    return { operations: [], message: "Not enough transcript segments to compare takes." };
  }
  if (!context.embedTexts) {
    throw new Error("Gemini embeddings are required for repeated-take detection");
  }
  const embeddings = await context.embedTexts(segments.map((segment) => segment.text));
  if (embeddings.length !== segments.length) {
    throw new Error("Gemini returned an incomplete embedding batch");
  }
  const duplicateClusters = clusterSimilarItems(embeddings, 0.85);
  const clipsToDelete = new Set<string>();

  for (const cluster of duplicateClusters) {
    const choices = cluster
      .map((index) => {
        const segment = segments[index]!;
        return {
          segment,
          score: scoreTranscript(segment.text, segment.end - segment.start),
          clips: matchingClips(context.timeline, segment)
        };
      })
      .filter((choice) => choice.clips.length > 0)
      .sort((left, right) => right.score - left.score);
    const best = choices[0];
    if (!best) continue;
    const bestClipIds = new Set(best.clips.map((clip) => clip.id));
    for (const choice of choices.slice(1)) {
      for (const clip of choice.clips) {
        if (!bestClipIds.has(clip.id)) clipsToDelete.add(clip.id);
      }
    }
  }

  const operations = [...clipsToDelete].map((clipId) =>
    operation({ type: "deleteClip", clipId })
  );
  return {
    operations,
    message: operations.length
      ? `Removed ${operations.length} lower-scored repeated take${operations.length === 1 ? "" : "s"}.`
      : "No repeated takes above the 0.85 similarity threshold were in the timeline."
  };
}

function clipTranscriptScore(clip: TimelineClip, assets: HelperAsset[]): number {
  const matches = assets.flatMap((asset) =>
    asset.assetId === clip.assetId
      ? asset.segments.filter((segment) =>
          Math.min(clip.srcOut, segment.end) > Math.max(clip.srcIn, segment.start)
        )
      : []
  );
  if (matches.length === 0) return 0;
  return Math.max(...matches.map((segment) =>
    scoreTranscript(segment.text, segment.end - segment.start)
  ));
}

function tightenIntro(context: HelperContext, seconds: number): HelperResult {
  const primaryTrack = context.timeline.tracks.find((track) => track.type === "video");
  if (!primaryTrack) {
    return { operations: [], message: "The timeline has no video track to tighten." };
  }
  const candidates = primaryTrack.clips
    .filter((clip) => clip.start < seconds && clipEnd(clip) <= seconds)
    .sort((left, right) => left.start - right.start);
  if (candidates.length < 2) {
    return { operations: [], message: "The intro contains fewer than two complete clips to compare." };
  }
  const ranked = candidates
    .map((clip) => ({
      clip,
      score: clipTranscriptScore(clip, context.assets)
    }))
    .sort((left, right) => right.score - left.score || left.clip.start - right.clip.start);
  const best = ranked[0]!.clip;
  const operations: TimelineOperationInput[] = ranked
    .slice(1)
    .map(({ clip }) => operation({ type: "deleteClip", clipId: clip.id }));
  if (best.start > 0) {
    operations.push(operation({ type: "moveClip", clipId: best.id, start: 0 }));
  }
  return {
    operations,
    message: `Kept the strongest-scored clip from the first ${seconds} seconds.`
  };
}

function fitToDuration(context: HelperContext, targetSeconds: number): HelperResult {
  const track = context.timeline.tracks.find((candidate) => candidate.type === "video");
  if (!track || track.clips.length === 0) {
    return { operations: [], message: "The timeline has no video clips to fit." };
  }
  const clips = [...track.clips].sort((left, right) => left.start - right.start);
  const totalDuration = Math.max(...clips.map(clipEnd));
  const lower = targetSeconds * 0.95;
  const upper = targetSeconds * 1.05;
  if (totalDuration >= lower && totalDuration <= upper) {
    return { operations: [], message: "The video duration is already within five percent of the target." };
  }
  if (totalDuration < lower) {
    return { operations: [], message: "The timeline is shorter than the target and cannot be extended by dropping clips." };
  }

  const ranked = clips
    .map((clip) => ({
      clip,
      score: clipTranscriptScore(clip, context.assets)
    }))
    .sort((left, right) => left.score - right.score || left.clip.start - right.clip.start);
  const dropped = new Set<string>();
  let projectedDuration = totalDuration;
  for (const { clip } of ranked) {
    if (projectedDuration <= upper) break;
    const nextDropped = new Set(dropped).add(clip.id);
    const nextDuration = getRemainingEnd(clips, nextDropped);
    if (nextDuration < lower) continue;
    dropped.add(clip.id);
    projectedDuration = nextDuration;
  }
  if (projectedDuration < lower || projectedDuration > upper) {
    return {
      operations: [],
      message: "No combination of whole clips fits the requested duration within five percent."
    };
  }

  const operations: TimelineOperationInput[] = [];
  for (const clip of clips.filter((candidate) => dropped.has(candidate.id))) {
    operations.push(operation({ type: "deleteClip", clipId: clip.id }));
  }
  let removedBefore = 0;
  for (const clip of clips) {
    if (dropped.has(clip.id)) {
      removedBefore += clipDuration(clip);
      continue;
    }
    const nextStart = Math.max(0, clip.start - removedBefore);
    if (Math.abs(nextStart - clip.start) > 0.000001) {
      operations.push(operation({
        type: "moveClip",
        clipId: clip.id,
        start: nextStart
      }));
    }
  }
  return {
    operations,
    message: `Dropped the lowest-scored clips to fit approximately ${Math.round(projectedDuration)} seconds.`
  };
}

function getRemainingEnd(clips: TimelineClip[], dropped: Set<string>): number {
  let removedBefore = 0;
  let end = 0;
  for (const clip of clips) {
    if (dropped.has(clip.id)) {
      removedBefore += clipDuration(clip);
    } else {
      end = Math.max(end, clipEnd(clip) - removedBefore);
    }
  }
  return end;
}

async function addBroll(
  context: HelperContext,
  segmentId: string,
  keyword: string
): Promise<HelperResult> {
  if (!context.importBroll) {
    throw new Error("Stock image import is not available in the AI B-roll tool");
  }
  const reference = context.assets.flatMap((asset) =>
    asset.segments.map((segment, index) => ({
      assetId: asset.assetId,
      id: `${asset.assetId}:s${index + 1}`,
      start: segment.start,
      end: segment.end
    }))
  ).find((segment) => segment.id === segmentId);
  if (!reference) {
    throw new Error(`Transcript segment not found: ${segmentId}`);
  }

  const sourceClip = context.timeline.tracks
    .filter((track) => track.type === "video")
    .flatMap((track) => track.clips)
    .filter((clip) =>
      clip.assetId === reference.assetId &&
      Math.min(clip.srcOut, reference.end) > Math.max(clip.srcIn, reference.start)
    )
    .sort((left, right) => left.start - right.start)[0];
  if (!sourceClip) {
    throw new Error(`No video clip in the timeline contains segment ${segmentId}`);
  }
  const sourceStart = Math.max(sourceClip.srcIn, reference.start);
  const sourceEnd = Math.min(sourceClip.srcOut, reference.end);
  const start = sourceClip.start + (sourceStart - sourceClip.srcIn) / sourceClip.speed;
  const availableDuration = (sourceEnd - sourceStart) / sourceClip.speed;
  const stock = await context.importBroll(keyword);
  const duration = Math.min(5, stock.duration, availableDuration);
  if (duration < 0.5) {
    throw new Error("The narration moment is too short for a B-roll overlay");
  }

  let overlayTrack = context.timeline.tracks
    .filter((track) => track.type === "video")
    .slice(1)
    .find((track) => track.clips.every((clip) =>
      start + duration <= clip.start || start >= clipEnd(clip)
    ));
  const operations: TimelineOperationInput[] = [];
  if (!overlayTrack) {
    const trackId = uniqueTrackId(context.timeline, "video-overlay");
    const trackInput = operation({
      type: "addTrack",
      track: { id: trackId, type: "video", clips: [] }
    });
    operations.push(trackInput);
    overlayTrack = { id: trackId, type: "video", clips: [] };
  }

  const fade = Math.min(0.35, duration / 3);
  operations.push(operation({
    type: "addClip",
    trackId: overlayTrack.id,
    clip: {
      id: uniqueClipId(context.timeline, `broll-${stock.assetId}`),
      assetId: stock.assetId,
      srcIn: 0,
      srcOut: duration,
      start,
      speed: 1,
      volume: 0,
      fadeIn: fade,
      fadeOut: fade,
      style: { stockProvider: "openverse", keyword }
    }
  }));
  return {
    operations,
    message: `Added a ${duration.toFixed(1)} second stock overlay for "${keyword}".`,
    assets: [stock]
  };
}

function uniqueTrackId(timeline: Timeline, base: string): string {
  const ids = new Set(timeline.tracks.map((track) => track.id));
  let suffix = 1;
  while (ids.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}
