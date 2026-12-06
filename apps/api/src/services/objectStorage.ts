import { S3Client } from "@aws-sdk/client-s3";
import { HttpError } from "./errors.js";

export type ObjectStorageConfig = {
  client: S3Client;
  bucket: string;
  endpoint: string;
  publicBaseUrl?: string;
};

let client: S3Client | undefined;
let clientConfigKey: string | undefined;

export function getObjectStorage(): ObjectStorageConfig {
  const endpoint = process.env.S3_ENDPOINT;
  const region = process.env.S3_REGION ?? "auto";
  const bucket = process.env.S3_BUCKET;
  const accessKeyId = process.env.S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new HttpError(
      503,
      "Object storage is not configured; set S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY"
    );
  }

  validateHttpUrl(endpoint, "S3_ENDPOINT");
  const publicBaseUrl = process.env.S3_PUBLIC_BASE_URL;
  if (publicBaseUrl) {
    validateHttpUrl(publicBaseUrl, "S3_PUBLIC_BASE_URL");
  }

  const configKey = [endpoint, region, accessKeyId, secretAccessKey].join("\0");
  if (!client || configKey !== clientConfigKey) {
    client?.destroy();
    client = new S3Client({
      endpoint,
      region,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey }
    });
    clientConfigKey = configKey;
  }

  return {
    client,
    bucket,
    endpoint,
    ...(publicBaseUrl ? { publicBaseUrl } : {})
  };
}

function validateHttpUrl(value: string, name: string): void {
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    ) {
      throw new Error(`${name} must be an HTTP(S) URL without credentials`);
    }
  } catch {
    throw new HttpError(
      503,
      `${name} must be an HTTP(S) URL without credentials`
    );
  }
}

export function closeObjectStorage(): void {
  client?.destroy();
  client = undefined;
  clientConfigKey = undefined;
}

export function getObjectUrl(
  config: ObjectStorageConfig,
  key: string
): string {
  const base = new URL(config.publicBaseUrl ?? config.endpoint);
  const prefix = base.pathname.replace(/\/+$/, "");
  const objectPath = key.split("/").map(encodeURIComponent).join("/");
  base.pathname = config.publicBaseUrl
    ? `${prefix}/${objectPath}`
    : `${prefix}/${encodeURIComponent(config.bucket)}/${objectPath}`;
  base.search = "";
  base.hash = "";
  return base.toString();
}
