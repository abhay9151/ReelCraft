import { Router } from "express";
import type { Queue } from "bullmq";
import { z } from "zod";
import type { RealtimeEvent } from "@clipforge/shared";
import { Asset } from "../models/Asset.js";
import { asyncHandler } from "./asyncHandler.js";
import {
  abortMultipartUpload,
  completeMultipartUpload,
  initiateMultipartUpload,
  refreshMultipartPartUrls,
  uploadPartSize
} from "../services/uploads.js";
import { getObjectStorage } from "../services/objectStorage.js";
import { HttpError } from "../services/errors.js";
import { createSignedUpload, completeSignedUpload } from "../services/cloudinary.js";
import { parseObjectId } from "../services/ids.js";
import { Project } from "../models/Project.js";

const maximumFileSize = uploadPartSize * 10_000;

const initializeSchema = z.object({
  projectId: z.string().regex(/^[a-f\d]{24}$/i),
  fileName: z.string().trim().min(1).max(255),
  contentType: z.string().trim().min(1).max(255).default("application/octet-stream"),
  sourceType: z.enum(["upload", "music"]).default("upload"),
  fileSize: z.number().int().positive().max(maximumFileSize)
});

const uploadIdSchema = z.string().min(1).max(2048);
const partSchema = z.object({
  partNumber: z.number().int().min(1).max(10_000),
  etag: z.string().min(1).max(500).refine((value) => !/[\r\n]/.test(value))
});

const completeSchema = z.object({
  assetId: z.string().regex(/^[a-f\d]{24}$/i),
  uploadId: uploadIdSchema,
  parts: z.array(partSchema).min(1).max(10_000)
});

const refreshPartsSchema = z.object({
  assetId: z.string().regex(/^[a-f\d]{24}$/i),
  uploadId: uploadIdSchema,
  partNumbers: z.array(z.number().int().min(1).max(10_000)).min(1).max(10_000)
});

const abortSchema = z.object({
  assetId: z.string().regex(/^[a-f\d]{24}$/i),
  uploadId: uploadIdSchema
});

export function createUploadsRouter(
  ingestQueue: Queue,
  publishEvent: (event: RealtimeEvent) => Promise<void>
) {
  const router = Router();

  router.post("/cloudinary/sign", asyncHandler(async (request, response) => {
    const body = initializeSchema.parse(request.body);
    if (!(await Project.exists({ _id: parseObjectId(body.projectId) }))) {
      throw new HttpError(404, "Project not found");
    }
    response.status(200).json(createSignedUpload(body));
  }));

  router.post("/cloudinary/complete", asyncHandler(async (request, response) => {
    const body = z.object({
      projectId: z.string().regex(/^[a-f\d]{24}$/i),
      fileName: z.string().trim().min(1).max(255),
      contentType: z.string().trim().min(1).max(255),
      fileSize: z.number().int().positive().max(maximumFileSize),
      sourceType: z.enum(["upload", "music"]).default("upload"),
      publicId: z.string().trim().min(1).max(255),
      secureUrl: z.string().url(),
      bytes: z.number().int().nonnegative(),
      format: z.string().trim().max(50).optional()
    }).parse(request.body);
    if (!(await Project.exists({ _id: parseObjectId(body.projectId) }))) {
      throw new HttpError(404, "Project not found");
    }
    const upload = await completeSignedUpload(body);
    const projectId = parseObjectId(body.projectId);
    const asset = await Asset.create({
      projectId,
      url: upload.secureUrl,
      proxyUrl: upload.secureUrl,
      objectKey: upload.publicId,
      originalFileName: body.fileName,
      contentType: body.contentType,
      sourceType: body.sourceType,
      fileSize: body.fileSize,
      status: "queued",
      progress: 0,
      objectUploaded: true
    });
    try {
      await ingestQueue.add("ingest", {
        projectId: body.projectId,
        assetId: asset._id.toString(),
        sourceUrl: asset.url
      }, {
        jobId: `ingest-${asset._id.toString()}`
      });
      await Asset.updateOne(
        { _id: asset._id, projectId },
        { $set: { ingestionQueued: true } }
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Ingest enqueue failed";
      await Asset.updateOne(
        { _id: asset._id, projectId },
        { $set: { status: "failed", error: message } }
      );
      throw error;
    }
    await publishEvent({
      type: "asset:progress",
      projectId: body.projectId,
      assetId: asset._id.toString(),
      progress: 0,
      status: "queued"
    }).catch((error: unknown) => {
      console.error("Failed to publish Cloudinary upload status", error);
    });
    response.status(201).json(asset);
  }));

  router.post("/init", asyncHandler(async (request, response) => {
    const body = initializeSchema.parse(request.body);
    const upload = await initiateMultipartUpload(body);
    await publishEvent({
      type: "asset:progress",
      projectId: body.projectId,
      assetId: upload.assetId,
      progress: 0,
      status: "uploading"
    }).catch((error: unknown) => {
      console.error("Failed to publish upload initialization", error);
    });
    response.status(201).json(upload);
  }));

  router.post("/complete", asyncHandler(async (request, response) => {
    const body = completeSchema.parse(request.body);
    const asset = await completeMultipartUpload(body);
    if (!asset || !asset.objectKey) {
      throw new HttpError(500, "Completed upload asset could not be loaded");
    }
    if (asset.ingestionQueued) {
      response.status(200).json(asset);
      return;
    }

    if (asset.status === "failed") {
      await Asset.updateOne(
        { _id: asset._id, objectUploaded: true, ingestionQueued: false },
        { $set: { status: "queued", progress: 0 }, $unset: { error: 1 } }
      );
    }

    const projectId = asset.projectId.toString();
    const queuedEvent: RealtimeEvent = {
      type: "asset:progress",
      projectId,
      assetId: asset._id.toString(),
      progress: 0,
      status: "queued"
    };
    await publishEvent(queuedEvent).catch((error: unknown) => {
      console.error("Failed to publish completed upload status", error);
    });

    try {
      const { bucket } = getObjectStorage();
      await ingestQueue.add("ingest", {
        projectId,
        assetId: asset._id.toString(),
        sourceUrl: asset.url,
        bucket,
        key: asset.objectKey
      }, {
        jobId: `ingest-${asset._id.toString()}`
      });
      await Asset.updateOne(
        { _id: asset._id, objectUploaded: true },
        { $set: { ingestionQueued: true }, $unset: { error: 1 } }
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Ingest enqueue failed";
      await Asset.updateOne(
        { _id: asset._id, objectUploaded: true, ingestionQueued: false },
        { $set: { status: "failed", error: message } }
      );
      await publishEvent({
        ...queuedEvent,
        status: "failed",
        error: message
      }).catch((publishError: unknown) => {
        console.error("Failed to publish post-upload enqueue failure", publishError);
      });
      throw error;
    }

    response.status(202).json(asset);
  }));

  router.post("/parts", asyncHandler(async (request, response) => {
    const body = refreshPartsSchema.parse(request.body);
    response.json({
      parts: await refreshMultipartPartUrls(body)
    });
  }));

  router.post("/abort", asyncHandler(async (request, response) => {
    const body = abortSchema.parse(request.body);
    await abortMultipartUpload(body);
    const asset = await Asset.findById(body.assetId).select("projectId");
    if (!asset) {
      throw new HttpError(404, "Upload asset not found");
    }
    await publishEvent({
      type: "asset:progress",
      projectId: asset.projectId.toString(),
      assetId: body.assetId,
      progress: 0,
      status: "failed",
      error: "Upload aborted"
    }).catch((error: unknown) => {
      console.error("Failed to publish aborted upload status", error);
    });
    response.status(204).end();
  }));

  return router;
}
