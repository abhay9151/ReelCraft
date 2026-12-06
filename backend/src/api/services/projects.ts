import mongoose from "mongoose";
import type { Timeline } from "@clipforge/shared";
import { Asset } from "../models/Asset.js";
import { OpLog } from "../models/OpLog.js";
import { Project, type ProjectRecord } from "../models/Project.js";
import { RenderJob } from "../models/RenderJob.js";
import { TimelineDoc } from "../models/TimelineDoc.js";
import { HttpError } from "./errors.js";
import { parseObjectId } from "./ids.js";

export async function listProjects(ownerId: string) {
  return Project.find({ ownerId: parseObjectId(ownerId) }).sort({ updatedAt: -1 }).lean();
}

export async function getProject(id: string, ownerId: string) {
  const project = await Project.findOne({ _id: parseObjectId(id), ownerId: parseObjectId(ownerId) }).lean();
  if (!project) {
    throw new HttpError(404, "Project not found");
  }
  return project;
}

export async function createProject(input: {
  name: string;
  description?: string;
  ownerId: string;
}) {
  const session = await mongoose.startSession();
  let createdProject: ProjectRecord | undefined;
  try {
    await session.withTransaction(async () => {
      const [project] = await Project.create([{
        ...input,
        ownerId: parseObjectId(input.ownerId)
      }], { session });
      const projectId = project._id;
      const timeline: Timeline = {
        id: projectId.toString(),
        version: 1,
        fps: 30,
        width: 1920,
        height: 1080,
        tracks: []
      };
      await TimelineDoc.create(
        [{ projectId, version: 1, data: timeline }],
        { session }
      );
      createdProject = project.toObject();
    });
  } finally {
    await session.endSession();
  }
  if (!createdProject) {
    throw new Error("Project creation transaction completed without a project");
  }
  return createdProject;
}

export async function updateProject(
  id: string,
  ownerId: string,
  changes: { name?: string; description?: string | null }
) {
  const project = await Project.findOneAndUpdate(
    { _id: parseObjectId(id), ownerId: parseObjectId(ownerId) },
    { $set: changes },
    { new: true, runValidators: true }
  ).lean();
  if (!project) {
    throw new HttpError(404, "Project not found");
  }
  return project;
}

export async function deleteProject(id: string, ownerId: string): Promise<void> {
  const projectId = parseObjectId(id);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const project = await Project.findOne({
        _id: projectId,
        ownerId: parseObjectId(ownerId)
      }).session(session);
      if (!project) {
        throw new HttpError(404, "Project not found");
      }

      await Asset.deleteMany({ projectId }, { session });
      await OpLog.deleteMany({ projectId }, { session });
      await RenderJob.deleteMany({ projectId }, { session });
      await TimelineDoc.deleteMany({ projectId }, { session });
      await project.deleteOne({ session });
    });
  } finally {
    await session.endSession();
  }
}
