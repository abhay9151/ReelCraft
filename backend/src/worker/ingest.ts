import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { Job } from "bullmq";
import {
  createProxy,
  createSceneThumbnail,
  detectScenes,
  detectSilences,
  extractAudioChunks,
  probeMedia
} from "./media.js";
import {
  closeWorkerObjectStorage,
  downloadObject,
  getWorkerObjectStorage,
  getWorkerObjectUrl,
  uploadFile,
  uploadThumbnail
} from "./objectStorage.js";
import { transcribeAudio } from "./groq.js";
import {
  attachSceneVision,
  buildSegments,
  formatTranscript,
  mergeTranscriptChunks
} from "./segments.js";
import type { IngestJobData } from "@clipforge/shared";
import type { RealtimeEvent } from "@clipforge/shared";
import { assertVisionConfigured, describeSceneFrame } from "./vision.js";

type IngestJob = Job<IngestJobData>;
type PublishEvent = (event: RealtimeEvent) => Promise<void>;

export async function processIngestJob(
  job: IngestJob,
  publishEvent: PublishEvent
): Promise<{
  projectId: string;
  assetId: string;
  duration: number;
  segmentCount: number;
  sceneCount: number;
}> {
  const data = job.data;
  if (!data.assetId) {
    throw new Error("Ingest jobs must reference an asset");
  }
  if (!/^[a-f\d]{24}$/i.test(data.projectId) || !/^[a-f\d]{24}$/i.test(data.assetId)) {
    throw new Error("Ingest job projectId and assetId must be MongoDB ObjectIds");
  }

  let storage: ReturnType<typeof getWorkerObjectStorage> | undefined;
  try {
    storage = getWorkerObjectStorage();
  } catch {
    storage = undefined;
  }
  assertVisionConfigured();
  if (data.bucket && storage && storage.bucket !== data.bucket) {
    throw new Error("Ingest job bucket does not match the configured S3_BUCKET");
  }
  if (data.key && !data.key.startsWith(`${data.projectId}/`)) {
    throw new Error("Ingest job object key does not belong to its project");
  }

  const workDirectory = await mkdtemp(join(tmpdir(), "clipforge-ingest-"));
  const inputPath = join(workDirectory, basename(data.key ?? "source-media") || "source-media");
  const proxyPath = join(workDirectory, "proxy.mp4");
  const audioDirectory = join(workDirectory, "audio");
  const thumbnailDirectory = join(workDirectory, "thumbnails");
  const proxyKey = `${data.projectId}/${data.assetId}/proxy.mp4`;

  try {
    await job.updateProgress(0);
    await publishAssetProgress(publishEvent, data, 0);

    if (data.bucket && data.key && storage) {
      await downloadObject(storage, data.bucket, data.key, inputPath);
    } else {
      const response = await fetch(data.sourceUrl, {
        redirect: "follow",
        signal: AbortSignal.timeout(120_000)
      });
      if (!response.ok) {
        throw new Error(`Source media download failed (${response.status})`);
      }
      await writeFile(inputPath, Buffer.from(await response.arrayBuffer()));
    }
    await reportProgress(job, publishEvent, data, 10);

    const media = await probeMedia(inputPath);
    await createProxy(inputPath, proxyPath, media);
    let proxyUrl = data.sourceUrl;
    if (storage) {
      await uploadFile(storage, proxyKey, proxyPath, "video/mp4");
      proxyUrl = getWorkerObjectUrl(storage, proxyKey);
    }
    await reportProgress(job, publishEvent, data, 30);

    await mkdir(audioDirectory);
    const audioChunks = await extractAudioChunks(
      inputPath,
      audioDirectory,
      media.duration,
      media.hasAudio
    );
    await reportProgress(job, publishEvent, data, 45);

    const chunkTranscripts = [];
    for (let index = 0; index < audioChunks.length; index += 1) {
      const chunk = audioChunks[index]!;
      chunkTranscripts.push({
        words: await transcribeAudio(chunk.path, basename(chunk.path)),
        duration: chunk.duration
      });
      const chunkProgress = Math.round(45 + (20 * (index + 1)) / audioChunks.length);
      await reportProgress(job, publishEvent, data, chunkProgress);
    }
    const words = mergeTranscriptChunks(chunkTranscripts);
    const transcript = formatTranscript(words);

    const silences = await detectSilences(proxyPath, media.duration);
    await reportProgress(job, publishEvent, data, 80);

    const scenes = await detectScenes(proxyPath);
    await mkdir(thumbnailDirectory);
    const sceneRecords = await processWithConcurrency(scenes, 3, async (scene) => {
      const thumbnailPath = join(thumbnailDirectory, `${scene.id}.jpg`);
      await createSceneThumbnail(proxyPath, scene.time, thumbnailPath);
      const thumbnailKey = `${data.projectId}/${data.assetId}/scenes/${scene.id}.jpg`;
      let thumbnailUrl = data.sourceUrl;
      if (storage) {
        await uploadThumbnail(storage, thumbnailKey, thumbnailPath);
        thumbnailUrl = getWorkerObjectUrl(storage, thumbnailKey);
      }
      const vision = await describeSceneFrame(thumbnailPath);
      return {
        ...scene,
        thumbnailUrl,
        ...vision
      };
    });
    await reportProgress(job, publishEvent, data, 90);

    const segments = attachSceneVision(
      buildSegments(words, silences, scenes),
      sceneRecords,
      media.duration
    );
    await reportProgress(job, publishEvent, data, 95);
    await publishEvent({
      type: "asset:processed",
      projectId: data.projectId,
      assetId: data.assetId,
      duration: media.duration,
      hasAudio: media.hasAudio,
      proxyUrl,
      transcript,
      words,
      silences,
      segments,
      scenes: sceneRecords
    });
    await job.updateProgress(100);
    return {
      projectId: data.projectId,
      assetId: data.assetId,
      duration: media.duration,
      segmentCount: segments.length,
      sceneCount: sceneRecords.length
    };
  } finally {
    await rm(workDirectory, { recursive: true, force: true }).catch((error: unknown) => {
      console.error(`Failed to clean ingest temp directory ${workDirectory}`, error);
    });
  }
}

async function reportProgress(
  job: IngestJob,
  publishEvent: PublishEvent,
  data: IngestJobData,
  progress: number
): Promise<void> {
  await job.updateProgress(progress);
  await publishAssetProgress(publishEvent, data, progress);
}

async function publishAssetProgress(
  publishEvent: PublishEvent,
  data: IngestJobData,
  progress: number
): Promise<void> {
  if (!data.assetId) {
    throw new Error("Ingest job is missing assetId");
  }
  await publishEvent({
    type: "asset:progress",
    projectId: data.projectId,
    assetId: data.assetId,
    progress,
    status: "processing"
  });
}

async function processWithConcurrency<T, R>(
  values: T[],
  concurrency: number,
  process: (value: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, values.length) },
    async () => {
      while (nextIndex < values.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await process(values[index]!);
      }
    }
  );
  const outcomes = await Promise.allSettled(workers);
  const failed = outcomes.find(
    (outcome): outcome is PromiseRejectedResult => outcome.status === "rejected"
  );
  if (failed) {
    throw failed.reason;
  }
  return results;
}

export { closeWorkerObjectStorage };
