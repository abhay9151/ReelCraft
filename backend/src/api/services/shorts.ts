import mongoose from "mongoose";
import {
  timelineOperationFromInput,
  validateTimeline,
  type Timeline,
  type TimelineOperationInput
} from "@clipforge/shared";
import { Asset } from "../models/Asset.js";
import { OpLog } from "../models/OpLog.js";
import { Project } from "../models/Project.js";
import { TimelineDoc } from "../models/TimelineDoc.js";
import { HttpError } from "./errors.js";
import { parseObjectId } from "./ids.js";
import { generateCaptionOperations } from "./captions.js";
import { planShortHighlights, type AgentAssetContext, type ShortHighlight } from "./agent.js";

type VideoAssetRecord = {
  _id: mongoose.Types.ObjectId;
  url: string;
  proxyUrl?: string;
  objectKey?: string;
  objectUploaded?: boolean;
  originalFileName?: string;
  contentType?: string;
  sourceType: "upload" | "stock" | "music";
  fileSize?: number;
  duration?: number;
  hasAudio?: boolean;
  transcript?: string;
  words: Array<{ start: number; end: number; word: string }>;
  silences: Array<{ start: number; end: number }>;
  segments: AgentAssetContext["segments"];
  scenes: Array<{ id: string; time: number; thumbnailUrl: string }>;
};

function agentAssets(assets: VideoAssetRecord[]): AgentAssetContext[] {
  return assets.map((asset) => ({
    assetId: asset._id.toString(),
    name: asset.originalFileName ?? "Untitled video",
    ...(asset.duration === undefined ? {} : { duration: asset.duration }),
    segments: asset.segments,
    silences: asset.silences,
    ...(asset.hasAudio === undefined ? {} : { hasAudio: asset.hasAudio }),
    words: asset.words
  }));
}

export function buildShortTimelineOperations(input: {
  projectId: string;
  assetId: string;
  sourceAsset: Pick<VideoAssetRecord, "words"> & { duration: number };
  highlight: ShortHighlight;
}): TimelineOperationInput[] {
  const { projectId, assetId, sourceAsset, highlight } = input;
  const timeline: Timeline = {
    id: projectId,
    version: 1,
    fps: 30,
    width: 1080,
    height: 1920,
    tracks: []
  };
  const clip = {
    id: "short-source",
    assetId,
    srcIn: highlight.start,
    srcOut: highlight.end,
    start: 0,
    speed: 1,
    volume: 1,
    cropX: 0.5
  };
  const inputs: TimelineOperationInput[] = [
    { type: "addTrack", track: { id: "video-1", type: "video", clips: [] } },
    { type: "addTrack", track: { id: "captions-1", type: "caption", clips: [] } },
    { type: "addTrack", track: { id: "titles-1", type: "caption", clips: [] } },
    { type: "addClip", trackId: "video-1", clip }
  ];

  let projected = timeline;
  for (const operationInput of inputs) {
    projected = timelineOperationFromInput(operationInput).apply(projected, {
      assetDurations: { [assetId]: sourceAsset.duration }
    });
  }
  const captionOperations = generateCaptionOperations(projected, [{
    assetId,
    words: sourceAsset.words
  }]);
  if (captionOperations.length === 0) {
    throw new HttpError(422, `No captions could be generated for "${highlight.title}"`);
  }
  inputs.push(...captionOperations);
  inputs.push({
    type: "addCaption",
    id: "short-title",
    trackId: "titles-1",
    start: 0,
    duration: Math.min(4, highlight.end - highlight.start),
    text: highlight.title,
    style: {
      preset: "short-title",
      fontFamily: "Arial",
      fontSize: 64,
      bold: true,
      color: "#FFFFFF",
      outlineColor: "#15131C",
      alignment: 8,
      karaoke: false
    }
  });
  return inputs;
}

export async function generateShortProjects(sourceProjectId: string) {
  const sourceId = parseObjectId(sourceProjectId);
  if (!(await Project.exists({ _id: sourceId }))) {
    throw new HttpError(404, "Project not found");
  }
  const sourceAssets = await Asset.find({
    projectId: sourceId,
    status: "ready",
    contentType: /^video\//
  })
    .select("_id url proxyUrl objectKey objectUploaded originalFileName contentType sourceType fileSize duration hasAudio transcript words silences segments scenes")
    .lean<VideoAssetRecord[]>();
  const eligible = sourceAssets.filter((asset) =>
    asset.duration !== undefined &&
    asset.objectKey !== undefined &&
    asset.objectUploaded === true &&
    asset.words.length > 0 &&
    asset.segments.length > 0
  );
  const highlights = await planShortHighlights(agentAssets(eligible));
  const assetsById = new Map(eligible.map((asset) => [asset._id.toString(), asset]));

  const session = await mongoose.startSession();
  const created: Array<{
    projectId: string;
    name: string;
    title: string;
    hook: string;
    score: number;
    reason: string;
    sourceStart: number;
    sourceEnd: number;
    previewUrl?: string;
    timelineVersion: number;
  }> = [];
  try {
    await session.withTransaction(async () => {
      created.length = 0;
      if (!(await Project.exists({ _id: sourceId }).session(session))) {
        throw new HttpError(404, "Project not found");
      }

      for (const [index, highlight] of highlights.entries()) {
        const sourceAsset = assetsById.get(highlight.assetId);
        if (!sourceAsset?.objectKey || sourceAsset.duration === undefined) {
          throw new HttpError(422, "A selected source asset is no longer available");
        }
        const sourceDuration = sourceAsset.duration;
        const [project] = await Project.create([{
          name: highlight.title,
          description: highlight.reason,
          kind: "short",
          shortSourceProjectId: sourceId,
          shortRank: index + 1,
          shortTitle: highlight.title,
          shortHook: highlight.hook,
          shortStart: highlight.start,
          shortEnd: highlight.end,
          shortScore: highlight.score,
          shortReason: `${highlight.hook} — ${highlight.reason}`.slice(0, 300)
        }], { session });
        if (!project) {
          throw new Error("Short project creation returned no project");
        }
        const [shortAsset] = await Asset.create([{
          projectId: project._id,
          url: sourceAsset.url,
          proxyUrl: sourceAsset.proxyUrl,
          objectKey: sourceAsset.objectKey,
          objectUploaded: true,
          originalFileName: sourceAsset.originalFileName,
          contentType: sourceAsset.contentType,
          sourceType: sourceAsset.sourceType,
          fileSize: sourceAsset.fileSize,
          duration: sourceAsset.duration,
          hasAudio: sourceAsset.hasAudio,
          transcript: sourceAsset.transcript,
          words: sourceAsset.words,
          silences: sourceAsset.silences,
          segments: sourceAsset.segments,
          scenes: sourceAsset.scenes,
          status: "ready",
          progress: 100
        }], { session });
        if (!shortAsset) {
          throw new Error("Short project asset creation returned no asset");
        }

        const initialTimeline: Timeline = {
          id: project._id.toString(),
          version: 1,
          fps: 30,
          width: 1080,
          height: 1920,
          tracks: []
        };
        const operationInputs = buildShortTimelineOperations({
          projectId: project._id.toString(),
          assetId: shortAsset._id.toString(),
          sourceAsset: { ...sourceAsset, duration: sourceDuration },
          highlight
        });
        const durations = { [shortAsset._id.toString()]: sourceAsset.duration };
        let updatedTimeline = initialTimeline;
        const inverseOps: TimelineOperationInput[] = [];
        for (const operationInput of operationInputs) {
          const operation = timelineOperationFromInput(operationInput);
          inverseOps.unshift(...operation.inverse(updatedTimeline).toInputs());
          updatedTimeline = operation.apply(updatedTimeline, {
            assetDurations: durations
          });
        }
        const version = initialTimeline.version + 1;
        updatedTimeline = validateTimeline({
          ...updatedTimeline,
          version
        }, { assetDurations: durations });
        await TimelineDoc.create([{
          projectId: project._id,
          version,
          data: updatedTimeline
        }], { session });
        await OpLog.create([{
          projectId: project._id,
          version,
          ops: operationInputs,
          inverseOps,
          source: "agent",
          label: `Generate Short: ${highlight.title}`,
          action: "apply"
        }], { session });
        created.push({
          projectId: project._id.toString(),
          name: project.name,
          title: highlight.title,
          hook: highlight.hook,
          score: highlight.score,
          reason: `${highlight.hook} — ${highlight.reason}`.slice(0, 300),
          sourceStart: highlight.start,
          sourceEnd: highlight.end,
          ...(shortAsset.proxyUrl ? { previewUrl: shortAsset.proxyUrl } : {}),
          timelineVersion: version
        });
      }
    });
  } finally {
    await session.endSession();
  }
  return created;
}

export async function listShortProjects(sourceProjectId: string) {
  const sourceId = parseObjectId(sourceProjectId);
  if (!(await Project.exists({ _id: sourceId }))) {
    throw new HttpError(404, "Project not found");
  }
  const projects = await Project.find({
    kind: "short",
    shortSourceProjectId: sourceId
  }).sort({ createdAt: -1, shortRank: 1 }).limit(3).lean();
  const projectIds = projects.map((project) => project._id);
  const [assets, timelines] = await Promise.all([
    Asset.find({ projectId: { $in: projectIds } })
      .select("projectId proxyUrl")
      .lean(),
    TimelineDoc.find({ projectId: { $in: projectIds } })
      .select("projectId version")
      .lean()
  ]);
  const assetByProject = new Map(assets.map((asset) => [asset.projectId.toString(), asset]));
  const versionByProject = new Map(timelines.map((timeline) => [
    timeline.projectId.toString(),
    timeline.version
  ]));
  return projects.map((project) => {
    const projectId = project._id.toString();
    const asset = assetByProject.get(projectId);
    return {
      projectId,
      name: project.name,
      title: project.shortTitle ?? project.name,
      hook: project.shortHook ?? "",
      score: project.shortScore ?? 0,
      reason: project.shortReason ?? project.description ?? "",
      sourceStart: project.shortStart ?? 0,
      sourceEnd: project.shortEnd ?? 0,
      timelineVersion: versionByProject.get(projectId) ?? 1,
      ...(asset?.proxyUrl ? { previewUrl: asset.proxyUrl } : {})
    };
  });
}
