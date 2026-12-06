import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "./asyncHandler.js";
import { getJobMetrics } from "../services/metrics.js";

const querySchema = z.object({
  range: z.enum(["24h", "7d", "30d"]).default("7d")
});

export const metricsRouter = Router();

metricsRouter.get("/", asyncHandler(async (request, response) => {
  const { range } = querySchema.parse(request.query);
  response.json(await getJobMetrics(range));
}));
