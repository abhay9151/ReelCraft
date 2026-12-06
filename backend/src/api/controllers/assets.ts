import { Router } from "express";
import type { Queue } from "bullmq";
import { z } from "zod";
import type { RealtimeEvent } from "@clipforge/shared";
import { asyncHandler } from "./asyncHandler.js";
import { routeParam } from "./routeParam.js";
import { createProjectAsset, listProjectAssets } from "../services/assets.js";
import { deleteProjectAssetMedia } from "../services/stock.js";

const createAssetSchema = z.object({
  url: z.string().url(),
  proxyUrl: z.string().url().optional()
});

export function createAssetsRouter(
  ingestQueue: Queue,
  publishEvent: (event: RealtimeEvent) => Promise<void>
) {
  const router = Router();

  router.get("/:id/assets", asyncHandler(async (request, response) => {
    response.json(await listProjectAssets(routeParam(request, "id")));
  }));

  router.post("/:id/assets", asyncHandler(async (request, response) => {
    const body = createAssetSchema.parse(request.body);
    const projectId = routeParam(request, "id");
    const asset = await createProjectAsset({
      projectId,
      ...body
    });

    const queuedEvent: RealtimeEvent = {
      type: "asset:progress",
      projectId,
      assetId: asset._id.toString(),
      progress: 0,
      status: "queued"
    };
    await publishEvent(queuedEvent).catch((error: unknown) => {
      console.error("Failed to publish queued asset status", error);
    });

    try {
      await ingestQueue.add("ingest", {
        projectId,
        assetId: asset._id.toString(),
        sourceUrl: asset.url
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Ingest enqueue failed";
      await asset.updateOne({ $set: { status: "failed", error: message } });
      await publishEvent({
        ...queuedEvent,
        status: "failed",
        error: message
      }).catch((publishError: unknown) => {
        console.error("Failed to publish asset enqueue failure", publishError);
      });
      throw error;
    }

    response.status(202).json(asset);
  }));

  router.delete("/:id/assets/:assetId", asyncHandler(async (request, response) => {
    await deleteProjectAssetMedia(routeParam(request, "assetId"), routeParam(request, "id"));
    response.status(204).end();
  }));

  return router;
}
