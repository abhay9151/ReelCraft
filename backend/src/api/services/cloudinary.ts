import { v2 as cloudinary, type UploadApiResponse } from "cloudinary";
import { HttpError } from "./errors.js";

export type CloudinaryUploadResult = {
  secureUrl: string;
  publicId: string;
  bytes: number;
  format?: string;
};

export function isCloudinaryConfigured(): boolean {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET
  );
}

function configureCloudinary() {
  if (!isCloudinaryConfigured()) {
    throw new HttpError(
      503,
      "Cloudinary is not configured; set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET"
    );
  }
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true
  });
}

export function createSignedUpload(input: {
  projectId: string;
  fileName: string;
  contentType: string;
  fileSize: number;
  sourceType: "upload" | "music";
}) {
  configureCloudinary();
  if (input.fileSize > 250 * 1024 * 1024) {
    throw new HttpError(413, "File exceeds the 250 MB upload limit");
  }
  if (
    !input.contentType.startsWith("image/") &&
    !input.contentType.startsWith("video/") &&
    !input.contentType.startsWith("audio/")
  ) {
    throw new HttpError(415, "Only image, video, and audio files are supported");
  }
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = `clipforge/${input.projectId}/${input.sourceType}`;
  const signature = cloudinary.utils.api_sign_request(
    { timestamp, folder },
    process.env.CLOUDINARY_API_SECRET!
  );
  return {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME!,
    apiKey: process.env.CLOUDINARY_API_KEY!,
    timestamp,
    signature,
    folder,
    resourceType: input.contentType.startsWith("image/")
      ? "image"
      : input.contentType.startsWith("video/")
        ? "video"
        : "video"
  };
}

export async function completeSignedUpload(input: {
  projectId: string;
  fileName: string;
  contentType: string;
  fileSize: number;
  sourceType: "upload" | "music";
  publicId: string;
  secureUrl: string;
  bytes: number;
  format?: string;
}) {
  configureCloudinary();
  if (
    !input.publicId ||
    !input.secureUrl ||
    new URL(input.secureUrl).protocol !== "https:"
  ) {
    throw new HttpError(422, "Invalid Cloudinary upload result");
  }
  const expectedPrefix = `clipforge/${input.projectId}/${input.sourceType}/`;
  if (!input.publicId.startsWith(expectedPrefix)) {
    throw new HttpError(422, "Cloudinary public id does not belong to this project");
  }
  return {
    secureUrl: input.secureUrl,
    publicId: input.publicId,
    bytes: input.bytes,
    format: input.format
  } satisfies CloudinaryUploadResult;
}

export async function uploadRemoteAsset(
  remoteUrl: string,
  folder: string,
  resourceType: "image" | "video"
): Promise<CloudinaryUploadResult> {
  configureCloudinary();
  const result = await cloudinary.uploader.upload(remoteUrl, {
    folder,
    resource_type: resourceType,
    overwrite: false,
    unique_filename: true
  }) as UploadApiResponse;
  if (!result.secure_url || !result.public_id) {
    throw new HttpError(502, "Cloudinary did not return a valid upload result");
  }
  return {
    secureUrl: result.secure_url,
    publicId: result.public_id,
    bytes: result.bytes ?? 0,
    format: result.format
  };
}

export async function deleteCloudinaryAsset(publicId: string): Promise<void> {
  configureCloudinary();
  await cloudinary.uploader.destroy(publicId, {
    invalidate: true,
    resource_type: "image"
  });
}
