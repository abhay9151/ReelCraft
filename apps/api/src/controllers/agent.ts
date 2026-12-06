import { Router } from "express";
import { z } from "zod";
import type { RealtimeEvent } from "@clipforge/shared";
import { Asset } from "../models/Asset.js";
import { asyncHandler } from "./asyncHandler.js";
import { routeParam } from "./routeParam.js";
import { applyProjectOperations, getProjectTimeline } from "../services/timeline.js";
import { HttpError } from "../services/errors.js";
import { planTimelineAgent, type AgentStep } from "../services/agent.js";
import type { Queue } from "bullmq";

const agentRequestSchema = z.object({
  requestId: z.string().uuid(),
  baseVersion: z.number().int().positive(),
  prompt: z.string().trim().min(1).max(4000)
});

export function createAgentRouter(
  ingestQueue: Queue,
  publishEvent: (event: RealtimeEvent) => Promise<void>
) {
  const router = Router();

  router.post("/:id/agent", asyncHandler(async (request, response) => {
    const body = agentRequestSchema.parse(request.body);
    const projectId = routeParam(request, "id");
    const [current, assets] = await Promise.all([
      getProjectTimeline(projectId),
      Asset.find({ projectId })
        .select("_id originalFileName duration status hasAudio segments silences words")
        .lean()
    ]);
    if (current.version !== body.baseVersion) {
      throw new HttpError(409, "Timeline version changed before the AI edit");
    }

    const assetDurations: Record<string, number> = Object.create(null) as Record<string, number>;
    for (const asset of assets) {
      if (asset.duration !== undefined && asset.duration > 0) {
        assetDurations[asset._id.toString()] = asset.duration;
      }
    }
    const agentAssets = assets
      .filter((asset) => asset.status === "ready")
      .map((asset) => ({
        assetId: asset._id.toString(),
        name: asset.originalFileName ?? "Untitled media",
        ...(asset.duration === undefined ? {} : { duration: asset.duration }),
        segments: asset.segments,
        silences: asset.silences ?? [],
        hasAudio: asset.hasAudio,
        words: asset.words ?? []
      }));

    const onStep = async (step: AgentStep) => {
      await publishEvent({
        type: "agent:progress",
        projectId,
        requestId: body.requestId,
        step
      }).catch((error: unknown) => {
        console.error("Failed to publish AI agent progress", error);
      });
    };
    const result = await planTimelineAgent({
      prompt: body.prompt,
      timeline: current.data,
      assets: agentAssets,
      assetDurations,
      onStep
    });

    if (result.operations.length === 0) {
      response.json({
        projectId,
        version: current.version,
        data: current.data,
        canUndo: current.canUndo,
        canRedo: current.canRedo,
        plan: result.plan,
        label: result.label,
        ops: []
      });
      return;
    }

    const applied = await applyProjectOperations({
      projectId,
      baseVersion: body.baseVersion,
      ops: result.operations,
      source: "agent",
      label: result.label
    });
    void publishEvent(applied.event).catch((error: unknown) => {
      console.error("Failed to publish AI timeline update", error);
    });
    response.json({
      projectId,
      version: applied.version,
      data: applied.timeline,
      canUndo: applied.canUndo,
      canRedo: applied.canRedo,
      plan: result.plan,
      label: result.label,
      ops: result.operations
    });
  }));

  return router;
}
