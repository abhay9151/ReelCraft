import { z } from "zod";
import { Asset } from "../models/Asset.js";
import { Project } from "../models/Project.js";
import { HttpError } from "./errors.js";
import { parseObjectId } from "./ids.js";
import {
  deleteCloudinaryAsset,
  isCloudinaryConfigured,
  uploadRemoteAsset
} from "./cloudinary.js";

const openverseImageSchema = z.object({
  id: z.string(),
  title: z.string().nullable().optional(),
  creator: z.string().nullable().optional(),
  creator_url: z.string().nullable().optional(),
  license: z.string().nullable().optional(),
  license_url: z.string().nullable().optional(),
  foreign_landing_url: z.string().nullable().optional(),
  url: z.string().url(),
  thumbnail: z.string().url().optional(),
  width: z.number().nullable().optional(),
  height: z.number().nullable().optional(),
  source: z.string().nullable().optional()
});
const openverseResponseSchema = z.object({
  results: z.array(openverseImageSchema)
});

export type OpenverseImage = {
  id: string;
  title: string;
  thumbnailUrl: string;
  imageUrl: string;
  creator: string | null;
  creatorUrl: string | null;
  license: string | null;
  licenseUrl: string | null;
  sourceUrl: string | null;
  source: string | null;
  width: number | null;
  height: number | null;
};

export async function searchOpenverseImages(query: string, page = 1): Promise<OpenverseImage[]> {
  const normalized = query.trim();
  if (normalized.length < 2 || normalized.length > 120) {
    throw new HttpError(400, "Image search query must be between 2 and 120 characters");
  }
  const base = (process.env.OPENVERSE_API_URL?.trim() || "https://api.openverse.org/v1").replace(/\/+$/, "");
  const url = new URL(`${base}/images/`);
  url.searchParams.set("q", normalized);
  url.searchParams.set("page", String(page));
  url.searchParams.set("page_size", "12");

  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new HttpError(502, "Openverse is temporarily unavailable");
  }
  if (!response.ok) {
    const body = await response.text();
    throw new HttpError(
      response.status >= 500 ? 502 : response.status,
      `Openverse image search failed: ${body.slice(0, 300)}`
    );
  }
  const parsed = openverseResponseSchema.parse(await response.json());
  return parsed.results.map((image) => ({
    id: image.id,
    title: image.title?.trim() || "Untitled",
    thumbnailUrl: image.thumbnail || image.url,
    imageUrl: image.url,
    creator: image.creator?.trim() || null,
    creatorUrl: image.creator_url?.trim() || null,
    license: image.license?.trim() || null,
    licenseUrl: image.license_url?.trim() || null,
    sourceUrl: image.foreign_landing_url?.trim() || null,
    source: image.source?.trim() || null,
    width: image.width ?? null,
    height: image.height ?? null
  }));
}

export async function importOpenverseImage(projectIdValue: string, imageId: string) {
  const projectId = parseObjectId(projectIdValue);
  if (!(await Project.exists({ _id: projectId }))) {
    throw new HttpError(404, "Project not found");
  }
  if (!isCloudinaryConfigured()) {
    throw new HttpError(503, "Openverse import requires Cloudinary; set CLOUDINARY_* variables");
  }
  const base = (process.env.OPENVERSE_API_URL?.trim() || "https://api.openverse.org/v1").replace(/\/+$/, "");
  const searchUrl = new URL(`${base}/images/${encodeURIComponent(imageId)}/`);
  const response = await fetch(searchUrl, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) {
    throw new HttpError(response.status === 404 ? 404 : 502, "Openverse image could not be loaded");
  }
  const image = openverseImageSchema.parse(await response.json());
  if (new URL(image.url).protocol !== "https:") {
    throw new HttpError(422, "Openverse returned a non-HTTPS image URL");
  }
  const uploaded = await uploadRemoteAsset(
    image.url,
    `clipforge/${projectId.toString()}/stock`,
    "image"
  );
  return Asset.create({
    projectId,
    url: uploaded.secureUrl,
    proxyUrl: uploaded.secureUrl,
    objectKey: uploaded.publicId,
    originalFileName: image.title?.trim() || `openverse-${imageId}`,
    contentType: `image/${uploaded.format || "jpeg"}`,
    sourceType: "stock",
    fileSize: uploaded.bytes,
    status: "ready",
    progress: 100,
    objectUploaded: true
  });
}

export async function deleteProjectAssetMedia(assetId: string, projectIdValue: string) {
  const projectId = parseObjectId(projectIdValue);
  const assetObjectId = parseObjectId(assetId);
  const asset = await Asset.findOne({ _id: assetObjectId, projectId });
  if (!asset) {
    throw new HttpError(404, "Asset not found");
  }
  if (asset.objectKey && isCloudinaryConfigured()) {
    await deleteCloudinaryAsset(asset.objectKey);
  }
  await asset.deleteOne();
}
