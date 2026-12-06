import { Router } from "express";
import { asyncHandler } from "./asyncHandler.js";
import { routeParam } from "./routeParam.js";
import { generateShortProjects, listShortProjects } from "../services/shorts.js";

export const shortsRouter = Router();

shortsRouter.get("/:id/shorts", asyncHandler(async (request, response) => {
  response.json(await listShortProjects(routeParam(request, "id")));
}));

shortsRouter.post("/:id/shorts/generate", asyncHandler(async (request, response) => {
  response.status(201).json({
    shorts: await generateShortProjects(routeParam(request, "id"))
  });
}));
