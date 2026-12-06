import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "./asyncHandler.js";
import { routeParam } from "./routeParam.js";
import {
  createProject,
  deleteProject,
  getProject,
  listProjects,
  updateProject
} from "../services/projects.js";

const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional()
});

const updateProjectSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(2000).nullable().optional()
}).refine((changes) =>
  changes.name !== undefined || changes.description !== undefined
);

export const projectsRouter = Router();

projectsRouter.get("/", asyncHandler(async (request, response) => {
  response.json(await listProjects(request.user!._id.toString()));
}));

projectsRouter.post("/", asyncHandler(async (request, response) => {
  const input = createProjectSchema.parse(request.body);
  const project = await createProject({ ...input, ownerId: request.user!._id.toString() });
  response.status(201).json(project);
}));

projectsRouter.get("/:id", asyncHandler(async (request, response) => {
  response.json(await getProject(routeParam(request, "id"), request.user!._id.toString()));
}));

projectsRouter.patch("/:id", asyncHandler(async (request, response) => {
  const changes = updateProjectSchema.parse(request.body);
  response.json(await updateProject(routeParam(request, "id"), request.user!._id.toString(), changes));
}));

projectsRouter.delete("/:id", asyncHandler(async (request, response) => {
  await deleteProject(routeParam(request, "id"), request.user!._id.toString());
  response.status(204).end();
}));
