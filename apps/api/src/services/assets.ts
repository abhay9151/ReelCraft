import { Project } from "../models/Project.js";
import { Asset } from "../models/Asset.js";
import { HttpError } from "./errors.js";
import { parseObjectId } from "./ids.js";

export async function listProjectAssets(projectId: string) {
  const objectId = parseObjectId(projectId);
  if (!(await Project.exists({ _id: objectId }))) {
    throw new HttpError(404, "Project not found");
  }
  return Asset.find({ projectId: objectId })
    .select(
      "-objectKey -uploadId -completedUploadId -objectUploaded -ingestionQueued"
    )
    .sort({ createdAt: -1 })
    .lean();
}

export async function createProjectAsset(input: {
  projectId: string;
  url: string;
  proxyUrl?: string;
}) {
  const projectId = parseObjectId(input.projectId);
  if (!(await Project.exists({ _id: projectId }))) {
    throw new HttpError(404, "Project not found");
  }

  return Asset.create({
    projectId,
    url: input.url,
    ...(input.proxyUrl === undefined ? {} : { proxyUrl: input.proxyUrl }),
    status: "queued",
    progress: 0
  });
}
