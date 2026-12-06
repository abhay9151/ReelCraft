import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  UploadPartCommand
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";
import { Asset } from "../models/Asset.js";
import { Project } from "../models/Project.js";
import { HttpError } from "./errors.js";
import { getObjectStorage, getObjectUrl } from "./objectStorage.js";
import { parseObjectId } from "./ids.js";

export const uploadPartSize = 10 * 1024 * 1024;
const maximumMultipartParts = 10_000;
const presignedUrlExpirySeconds = 60 * 60;

async function createPartUrls(
  storage: ReturnType<typeof getObjectStorage>,
  key: string,
  uploadId: string,
  partNumbers: number[]
) {
  return Promise.all(
    partNumbers.map(async (partNumber) => {
      const url = await getSignedUrl(
        storage.client,
        new UploadPartCommand({
          Bucket: storage.bucket,
          Key: key,
          UploadId: uploadId,
          PartNumber: partNumber
        }),
        { expiresIn: presignedUrlExpirySeconds }
      );
      return { partNumber, url };
    })
  );
}

export type UploadedPart = {
  partNumber: number;
  etag: string;
};

function safeFileName(fileName: string): string {
  const basename = fileName.split(/[\\/]/).pop() ?? "upload";
  const safeName = basename
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 160);
  return safeName || "upload";
}

export async function initiateMultipartUpload(input: {
  projectId: string;
  fileName: string;
  contentType: string;
  fileSize: number;
  sourceType?: "upload" | "music";
}) {
  const projectId = parseObjectId(input.projectId);
  if (!(await Project.exists({ _id: projectId }))) {
    throw new HttpError(404, "Project not found");
  }

  const partCount = Math.ceil(input.fileSize / uploadPartSize);
  if (partCount > maximumMultipartParts) {
    throw new HttpError(413, "File exceeds the multipart upload size limit");
  }

  const storage = getObjectStorage();
  const key = `${projectId.toString()}/${randomUUID()}/${safeFileName(input.fileName)}`;
  const asset = await Asset.create({
    projectId,
    url: getObjectUrl(storage, key),
    objectKey: key,
    originalFileName: input.fileName,
    contentType: input.contentType,
    sourceType: input.sourceType ?? "upload",
    fileSize: input.fileSize,
    status: "uploading",
    progress: 0
  });

  let uploadId: string | undefined;
  try {
    const created = await storage.client.send(
      new CreateMultipartUploadCommand({
        Bucket: storage.bucket,
        Key: key,
        ContentType: input.contentType,
        Metadata: {
          assetid: asset._id.toString(),
          projectid: projectId.toString()
        }
      })
    );
    uploadId = created.UploadId;
    if (!uploadId) {
      throw new Error("S3 did not return a multipart upload id");
    }

    await asset.updateOne({ $set: { uploadId } });
    const parts = await createPartUrls(
      storage,
      key,
      uploadId,
      Array.from({ length: partCount }, (_, index) => index + 1)
    );

    return {
      assetId: asset._id.toString(),
      uploadId,
      partSize: uploadPartSize,
      parts
    };
  } catch (error) {
    if (uploadId) {
      await storage.client.send(
        new AbortMultipartUploadCommand({
          Bucket: storage.bucket,
          Key: key,
          UploadId: uploadId
        })
      ).catch((abortError: unknown) => {
        console.error("Failed to clean up incomplete multipart upload", abortError);
      });
    }
    await asset.updateOne({
      $set: { status: "failed", error: "Could not initialize multipart upload" },
      $unset: { uploadId: 1 }
    });
    throw error;
  }
}

export async function refreshMultipartPartUrls(input: {
  assetId: string;
  uploadId: string;
  partNumbers: number[];
}) {
  const asset = await Asset.findById(parseObjectId(input.assetId)).lean();
  if (
    !asset ||
    asset.status !== "uploading" ||
    asset.uploadId !== input.uploadId ||
    !asset.objectKey ||
    !asset.fileSize
  ) {
    throw new HttpError(409, "Multipart upload is not active");
  }

  const partCount = Math.ceil(asset.fileSize / uploadPartSize);
  const uniquePartNumbers = new Set(input.partNumbers);
  if (
    uniquePartNumbers.size !== input.partNumbers.length ||
    input.partNumbers.some(
      (partNumber) => partNumber < 1 || partNumber > partCount
    )
  ) {
    throw new HttpError(400, "Invalid multipart part numbers");
  }

  const storage = getObjectStorage();
  return createPartUrls(
    storage,
    asset.objectKey,
    input.uploadId,
    input.partNumbers
  );
}

export async function completeMultipartUpload(input: {
  assetId: string;
  uploadId: string;
  parts: UploadedPart[];
}) {
  const assetId = parseObjectId(input.assetId);
  const asset = await Asset.findById(assetId);
  if (!asset) {
    throw new HttpError(404, "Upload asset not found");
  }
  if (
    asset.objectUploaded &&
    asset.completedUploadId === input.uploadId &&
    asset.objectKey
  ) {
    return asset;
  }
  if (
    asset.status !== "uploading" ||
    asset.uploadId !== input.uploadId ||
    !asset.objectKey ||
    !asset.fileSize
  ) {
    throw new HttpError(409, "Multipart upload is not active");
  }

  const partCount = Math.ceil(asset.fileSize / uploadPartSize);
  const sortedParts = [...input.parts].sort(
    (left, right) => left.partNumber - right.partNumber
  );
  if (
    sortedParts.length !== partCount ||
    sortedParts.some((part, index) => part.partNumber !== index + 1)
  ) {
    throw new HttpError(400, "Every uploaded part must be provided exactly once");
  }

  const storage = getObjectStorage();
  await storage.client.send(
    new CompleteMultipartUploadCommand({
      Bucket: storage.bucket,
      Key: asset.objectKey,
      UploadId: input.uploadId,
      MultipartUpload: {
        Parts: sortedParts.map((part) => ({
          PartNumber: part.partNumber,
          ETag: part.etag
        }))
      }
    })
  );

  let object;
  try {
    object = await storage.client.send(
      new HeadObjectCommand({
        Bucket: storage.bucket,
        Key: asset.objectKey
      })
    );
  } catch (error) {
    await asset.updateOne({
      $set: { status: "failed", error: "Could not verify completed object" },
      $unset: { uploadId: 1 }
    });
    throw error;
  }
  if (object.ContentLength !== asset.fileSize) {
    await asset.updateOne({
      $set: { status: "failed", error: "Uploaded object size does not match" },
      $unset: { uploadId: 1 }
    });
    await storage.client.send(
      new DeleteObjectCommand({
        Bucket: storage.bucket,
        Key: asset.objectKey
      })
    ).catch((error: unknown) => {
      console.error("Failed to remove invalid uploaded object", error);
    });
    throw new HttpError(422, "Uploaded object size does not match file size");
  }

  await asset.updateOne({
    $set: {
      status: "queued",
      progress: 0,
      objectUploaded: true,
      completedUploadId: input.uploadId
    },
    $unset: { uploadId: 1 }
  });
  return Asset.findById(assetId);
}

export async function abortMultipartUpload(input: {
  assetId: string;
  uploadId: string;
}) {
  const assetId = parseObjectId(input.assetId);
  const asset = await Asset.findById(assetId);
  if (!asset) {
    throw new HttpError(404, "Upload asset not found");
  }
  if (
    asset.status !== "uploading" ||
    asset.uploadId !== input.uploadId ||
    !asset.objectKey
  ) {
    throw new HttpError(409, "Multipart upload is not active");
  }

  const storage = getObjectStorage();
  await storage.client.send(
    new AbortMultipartUploadCommand({
      Bucket: storage.bucket,
      Key: asset.objectKey,
      UploadId: input.uploadId
    })
  );
  await asset.updateOne({
    $set: { status: "failed", error: "Upload aborted" },
    $unset: { uploadId: 1 }
  });
}
