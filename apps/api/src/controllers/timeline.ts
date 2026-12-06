import { Router } from "express";
import { z } from "zod";
import { timelineOperationInputSchema } from "@clipforge/shared";
import type { RealtimeEvent } from "@clipforge/shared";
import { asyncHandler } from "./asyncHandler.js";
import { routeParam } from "./routeParam.js";
import {
  applyProjectOperations,
  getProjectTimeline,
  redoProjectOperations,
  undoProjectOperations
} from "../services/timeline.js";
import { Asset } from "../models/Asset.js";
import { generateCaptionOperations } from "../services/captions.js";
import { HttpError } from "../services/errors.js";

const operationsRequestSchema = z.object({
  baseVersion: z.number().int().positive(),
  ops: z.array(timelineOperationInputSchema).min(1),
  source: z.enum(["user", "agent"]).optional(),
  label: z.string().trim().min(1).max(200).optional()
});

const historyRequestSchema = z.object({
  baseVersion: z.number().int().positive().optional()
});
const captionsRequestSchema = z.object({
  baseVersion: z.number().int().positive()
});

export function createTimelineRouter(
  publishEvent: (event: RealtimeEvent) => Promise<void>
) {
  const router = Router();

  router.get("/:id/timeline", asyncHandler(async (request, response) => {
    response.json(await getProjectTimeline(routeParam(request, "id")));
  }));

  router.post("/:id/ops", asyncHandler(async (request, response) => {
    const body = operationsRequestSchema.parse(request.body);
    const projectId = routeParam(request, "id");
    const result = await applyProjectOperations({
      projectId,
      baseVersion: body.baseVersion,
      ops: body.ops,
      source: body.source ?? "user",
      label: body.label ?? "Apply operations"
    });
    void publishEvent(result.event).catch((error: unknown) => {
      console.error("Failed to publish timeline update", error);
    });
    response.json({
      projectId,
      version: result.version,
      data: result.timeline,
      canUndo: result.canUndo,
      canRedo: result.canRedo
    });
  }));

  router.post("/:id/captions", asyncHandler(async (request, response) => {
    const body = captionsRequestSchema.parse(request.body);
    const projectId = routeParam(request, "id");
    const current = await getProjectTimeline(projectId);
    if (body.baseVersion !== current.version) {
      throw new HttpError(409, "Timeline version conflict");
    }
    const assets = await Asset.find({ projectId, status: "ready" })
      .select("_id words")
      .lean();
    const operations = generateCaptionOperations(
      current.data,
      assets.map((asset) => ({
        assetId: asset._id.toString(),
        words: asset.words ?? []
      }))
    );
    const result = await applyProjectOperations({
      projectId,
      baseVersion: body.baseVersion,
      ops: operations,
      source: "user",
      label: "Generate captions"
    });
    void publishEvent(result.event).catch((error: unknown) => {
      console.error("Failed to publish generated captions", error);
    });
    response.json({
      projectId,
      version: result.version,
      data: result.timeline,
      canUndo: result.canUndo,
      canRedo: result.canRedo
    });
  }));

  router.post("/:id/undo", asyncHandler(async (request, response) => {
    const body = historyRequestSchema.parse(request.body ?? {});
    const projectId = routeParam(request, "id");
    const result = await undoProjectOperations({
      projectId,
      ...(body.baseVersion === undefined ? {} : { baseVersion: body.baseVersion })
    });
    void publishEvent(result.event).catch((error: unknown) => {
      console.error("Failed to publish timeline undo", error);
    });
    response.json({
      projectId,
      version: result.version,
      data: result.timeline,
      canUndo: result.canUndo,
      canRedo: result.canRedo
    });
  }));

  router.post("/:id/redo", asyncHandler(async (request, response) => {
    const body = historyRequestSchema.parse(request.body ?? {});
    const projectId = routeParam(request, "id");
    const result = await redoProjectOperations({
      projectId,
      ...(body.baseVersion === undefined ? {} : { baseVersion: body.baseVersion })
    });
    void publishEvent(result.event).catch((error: unknown) => {
      console.error("Failed to publish timeline redo", error);
    });
    response.json({
      projectId,
      version: result.version,
      data: result.timeline,
      canUndo: result.canUndo,
      canRedo: result.canRedo
    });
  }));

  return router;
}
