import { Router } from "express";
import type { Queue } from "bullmq";
import { z } from "zod";
import type { RealtimeEvent } from "@clipforge/shared";
import { asyncHandler } from "./asyncHandler.js";
import { routeParam } from "./routeParam.js";
import {
  importOpenverseImage,
  searchOpenverseImages
} from "../services/stock.js";

const openverseImageIdSchema = z.string().trim().min(1).max(255);

export function createStockRouter(
  ingestQueue: Queue,
  publishEvent: (event: RealtimeEvent) => Promise<void>
) {
  const router = Router();

  router.get("/:id/stock", asyncHandler(async (request, response) => {
    const query = z.string().trim().min(2).max(120).parse(request.query.q);
    const page = z.coerce.number().int().min(1).max(100).default(1).parse(request.query.page);
    response.json({ images: await searchOpenverseImages(query, page) });
  }));

  router.post("/:id/stock/:imageId/import", asyncHandler(async (request, response) => {
    const projectId = routeParam(request, "id");
    const imageId = openverseImageIdSchema.parse(request.params.imageId);
    const asset = await importOpenverseImage(projectId, imageId);
    response.status(202).json(asset);
  }));

  return router;
}
