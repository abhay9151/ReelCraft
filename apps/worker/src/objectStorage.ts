import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Upload } from "@aws-sdk/lib-storage";
import { createReadStream, createWriteStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export type WorkerObjectStorage = {
  client: S3Client;
  bucket: string;
  endpoint: string;
  publicBaseUrl?: string;
};

let storageClient: S3Client | undefined;
let storageConfigKey: string | undefined;

export function getWorkerObjectStorage(): WorkerObjectStorage {
  const endpoint = process.env.S3_ENDPOINT;
  const region = process.env.S3_REGION ?? "auto";
  const bucket = process.env.S3_BUCKET;
  const accessKeyId = process.env.S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
  const publicBaseUrl = process.env.S3_PUBLIC_BASE_URL;

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error(
      "Object storage is not configured; set S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY"
    );
  }
  validateHttpUrl(endpoint, "S3_ENDPOINT");
  if (publicBaseUrl) {
    validateHttpUrl(publicBaseUrl, "S3_PUBLIC_BASE_URL");
  }

  const configKey = [endpoint, region, bucket, accessKeyId, secretAccessKey].join("\0");
  if (!storageClient || configKey !== storageConfigKey) {
    storageClient?.destroy();
    storageClient = new S3Client({
      endpoint,
      region,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey }
    });
    storageConfigKey = configKey;
  }

  return {
    client: storageClient,
    bucket,
    endpoint,
    ...(publicBaseUrl ? { publicBaseUrl } : {})
  };
}

export async function downloadObject(
  storage: WorkerObjectStorage,
  bucket: string,
  key: string,
  destination: string
): Promise<void> {
  const response = await storage.client.send(
    new GetObjectCommand({ Bucket: bucket, Key: key })
  );
  if (!(response.Body instanceof Readable)) {
    throw new Error("Object storage returned a non-streaming response body");
  }
  await pipeline(response.Body, createWriteStream(destination));
}

export async function uploadFile(
  storage: WorkerObjectStorage,
  key: string,
  filePath: string,
  contentType: string
): Promise<void> {
  await new Upload({
    client: storage.client,
    params: {
      Bucket: storage.bucket,
      Key: key,
      Body: createReadStream(filePath),
      ContentType: contentType
    },
    queueSize: 3,
    partSize: 8 * 1024 * 1024,
    leavePartsOnError: false
  }).done();
}

export function getSignedDownloadUrl(
  storage: WorkerObjectStorage,
  key: string,
  expiresIn = 60 * 60 * 24
): Promise<string> {
  return getSignedUrl(
    storage.client,
    new GetObjectCommand({ Bucket: storage.bucket, Key: key }),
    { expiresIn }
  );
}

export async function uploadThumbnail(
  storage: WorkerObjectStorage,
  key: string,
  filePath: string
): Promise<void> {
  await storage.client.send(
    new PutObjectCommand({
      Bucket: storage.bucket,
      Key: key,
      Body: await readFile(filePath),
      ContentType: "image/jpeg"
    })
  );
}

export function getWorkerObjectUrl(
  storage: WorkerObjectStorage,
  key: string
): string {
  const base = new URL(storage.publicBaseUrl ?? storage.endpoint);
  const prefix = base.pathname.replace(/\/+$/, "");
  const objectPath = key.split("/").map(encodeURIComponent).join("/");
  base.pathname = storage.publicBaseUrl
    ? `${prefix}/${objectPath}`
    : `${prefix}/${encodeURIComponent(storage.bucket)}/${objectPath}`;
  base.search = "";
  base.hash = "";
  return base.toString();
}

export function closeWorkerObjectStorage(): void {
  storageClient?.destroy();
  storageClient = undefined;
  storageConfigKey = undefined;
}

function validateHttpUrl(value: string, name: string): void {
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    ) {
      throw new Error();
    }
  } catch {
    throw new Error(`${name} must be an HTTP(S) URL without credentials`);
  }
}
