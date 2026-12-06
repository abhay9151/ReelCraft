import { Router } from "express";
import { z } from "zod";
import type { Queue } from "bullmq";
import {
  ingestJobDataSchema,
  renderFormatSchema,
  renderResolutionSchema,
  validateTimeline,
  type RealtimeEvent
} from "@clipforge/shared";
import { Asset } from "../models/Asset.js";
import { Project } from "../models/Project.js";
import { RenderJob } from "../models/RenderJob.js";
import { TimelineDoc } from "../models/TimelineDoc.js";
import { asyncHandler } from "./asyncHandler.js";
import { HttpError } from "../services/errors.js";
import { parseObjectId } from "../services/ids.js";
import { getTimelineSpeechIntervals } from "../services/speech.js";

const renderRequestSchema = z.object({
  projectId: z.string().min(1),
  version: z.number().int().positive(),
  resolution: renderResolutionSchema.default("1080p"),
  format: renderFormatSchema.default("mp4")
});

export function createJobsRouter(
  ingestQueue: Queue,
  renderQueue: Queue,
  publishEvent: (event: RealtimeEvent) => Promise<void>
) {
  const router = Router();

  router.post("/ingest", asyncHandler(async (request, response) => {
    const data = ingestJobDataSchema.parse(request.body);
    const job = await ingestQueue.add("ingest", data);
    response.status(202).json({ jobId: job.id });
  }));

  router.post("/render", asyncHandler(async (request, response) => {
    const data = renderRequestSchema.parse(request.body);
    const projectId = parseObjectId(data.projectId);
    if (!(await Project.exists({ _id: projectId }))) {
      throw new HttpError(404, "Project not found");
    }

    const timelineDoc = await TimelineDoc.findOne({ projectId }).lean();
    if (!timelineDoc) {
      throw new HttpError(404, "Timeline not found");
    }
    if (timelineDoc.version !== data.version) {
      throw new HttpError(409, "Timeline version changed before export");
    }

    const timeline = timelineDoc.data;
    const assetIds = [...new Set(
      timeline.tracks
        .filter((track) => track.type !== "caption")
        .flatMap((track) => track.clips.map((clip) => clip.assetId))
    )];
    const assets = await Asset.find({
      projectId,
      _id: { $in: assetIds }
    }).select("_id objectKey duration objectUploaded status words").lean();
    if (assets.length !== assetIds.length) {
      throw new HttpError(422, "Timeline references assets that are unavailable for export");
    }
    const assetDurations: Record<string, number> = Object.create(null) as Record<string, number>;
    for (const asset of assets) {
      if (asset.duration !== undefined) {
        assetDurations[asset._id.toString()] = asset.duration;
      }
    }
    const validatedTimeline = validateTimeline(timeline, { assetDurations });
    const assetSources = assets.map((asset) => {
      const assetId = asset._id.toString();
      if (!asset.objectKey || !asset.objectUploaded) {
        throw new HttpError(422, `Original source file is unavailable for asset ${assetId}`);
      }
      if (asset.status !== "ready") {
        throw new HttpError(409, `Asset ${assetId} is not ready for export`);
      }
      return { assetId, key: asset.objectKey };
    });
    const speechIntervals = getTimelineSpeechIntervals(
      validatedTimeline,
      assets.map((asset) => ({
        assetId: asset._id.toString(),
        words: asset.words ?? []
      }))
    );
    const renderJob = await RenderJob.create({
      projectId,
      version: data.version,
      status: "queued",
      progress: 0
    });

    const queuedEvent: RealtimeEvent = {
      type: "render:progress",
      projectId: data.projectId,
      renderJobId: renderJob._id.toString(),
      progress: 0,
      status: "queued"
    };
    await publishEvent(queuedEvent).catch((error: unknown) => {
      console.error("Failed to publish queued render status", error);
    });

    let bullJob;
    try {
      bullJob = await renderQueue.add("render", {
        projectId: data.projectId,
        version: data.version,
        renderJobId: renderJob._id.toString(),
        timeline: validatedTimeline,
        assetSources,
        speechIntervals,
        resolution: data.resolution,
        format: data.format
      });
      await renderJob.updateOne({ $set: { bullJobId: String(bullJob.id) } });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Render enqueue failed";
      await renderJob.updateOne({ $set: { status: "failed", error: message } });
      await publishEvent({
        ...queuedEvent,
        status: "failed",
        error: message
      }).catch((publishError: unknown) => {
        console.error("Failed to publish render enqueue failure", publishError);
      });
      throw error;
    }

    response.status(202).json({
      renderJobId: renderJob._id.toString(),
      jobId: bullJob.id,
      version: data.version
    });
  }));

  router.get("/render/:id", asyncHandler(async (request, response) => {
    const renderJobId = request.params.id;
    if (typeof renderJobId !== "string") {
      throw new HttpError(400, "Invalid render job id");
    }
    const renderJob = await RenderJob.findById(parseObjectId(renderJobId)).lean();
    if (!renderJob) {
      throw new HttpError(404, "Render job not found");
    }
    response.json({
      renderJobId: renderJob._id.toString(),
      version: renderJob.version,
      status: renderJob.status,
      progress: renderJob.progress,
      ...(renderJob.outputUrl ? { downloadUrl: renderJob.outputUrl } : {}),
      ...(renderJob.error ? { error: renderJob.error } : {})
    });
  }));

  return router;
}
