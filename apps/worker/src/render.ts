import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import ffmpeg, { type FfmpegCommand } from "fluent-ffmpeg";
import type { Job } from "bullmq";
import type { RealtimeEvent, RenderJobData } from "@clipforge/shared";
import {
  buildAssSubtitles,
  compileTimelineFiltergraph,
  type RenderMediaInfo
} from "./renderCompiler.js";
import {
  downloadObject,
  getSignedDownloadUrl,
  getWorkerObjectStorage,
  uploadFile
} from "./objectStorage.js";
import { probeMedia } from "./media.js";

type RenderJob = Job<RenderJobData>;
type PublishEvent = (event: RealtimeEvent) => Promise<void>;

const signedUrlExpirySeconds = 24 * 60 * 60;

export async function processRenderJob(
  job: RenderJob,
  publishEvent: PublishEvent
): Promise<{
  projectId: string;
  renderJobId: string;
  version: number;
  downloadUrl: string;
  duration: number;
}> {
  const data = job.data;
  if (!data.renderJobId) {
    throw new Error("Render job is missing renderJobId");
  }
  if (!/^[a-f\d]{24}$/i.test(data.projectId) || !/^[a-f\d]{24}$/i.test(data.renderJobId)) {
    throw new Error("Render job projectId and renderJobId must be MongoDB ObjectIds");
  }
  if (data.timeline.version !== data.version) {
    throw new Error("Render timeline version does not match the requested version");
  }

  const storage = getWorkerObjectStorage();
  const prefix = `${data.projectId}/`;
  const sources = new Map<string, string>();
  for (const source of data.assetSources) {
    if (!/^[a-f\d]{24}$/i.test(source.assetId) || !source.key.startsWith(prefix)) {
      throw new Error(`Invalid original source reference for asset ${source.assetId}`);
    }
    if (sources.has(source.assetId)) {
      throw new Error(`Duplicate original source reference for asset ${source.assetId}`);
    }
    sources.set(source.assetId, source.key);
  }

  const workDirectory = await mkdtemp(join(tmpdir(), "clipforge-render-"));
  const sourceDirectory = join(workDirectory, "sources");
  await mkdir(sourceDirectory);
  const outputPath = join(workDirectory, `render.${data.format}`);

  try {
    await reportProgress(job, publishEvent, data, 2);
    const sourcePaths = new Map<string, string>();
    await processWithConcurrency([...sources], 3, async ([assetId, key]) => {
      const extension = extname(key).replace(/[^a-zA-Z0-9.]/g, "") || ".media";
      const sourcePath = join(sourceDirectory, `${assetId}${extension}`);
      await downloadObject(storage, storage.bucket, key, sourcePath);
      sourcePaths.set(assetId, sourcePath);
    });
    await reportProgress(job, publishEvent, data, 8);

    const mediaInfo: Record<string, RenderMediaInfo> = {};
    await processWithConcurrency([...sourcePaths], 3, async ([assetId, sourcePath]) => {
      const media = await probeMedia(sourcePath);
      mediaInfo[assetId] = {
        hasAudio: media.hasAudio,
        hasVideo: media.hasVideo
      };
    });
    const subtitlesPath = join(workDirectory, "captions.ass");
    const hasCaptionText = data.timeline.tracks.some(
      (track) => track.type === "caption" && track.clips.some((clip) => Boolean(clip.text))
    );
    if (hasCaptionText) {
      await writeFile(subtitlesPath, buildAssSubtitles(data.timeline), "utf8");
    }

    const compiled = compileTimelineFiltergraph(
      data.timeline,
      mediaInfo,
      {
        resolution: data.resolution,
        ...(data.speechIntervals ? { speechIntervals: data.speechIntervals } : {}),
        ...(hasCaptionText ? { subtitlesPath } : {})
      }
    );
    for (const assetId of compiled.assetIds) {
      if (!sourcePaths.has(assetId)) {
        throw new Error(`Original file is missing for timeline asset ${assetId}`);
      }
    }

    const command = ffmpeg();
    for (const assetId of compiled.assetIds) {
      command.input(sourcePaths.get(assetId)!);
    }
    command
      .complexFilter(compiled.filtergraph, [compiled.videoLabel, compiled.audioLabel])
      .videoCodec("libx264")
      .audioCodec("aac")
      .outputOptions([
        "-preset", "medium",
        "-crf", "18",
        "-b:a", "192k",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        "-shortest"
      ])
      .format(data.format)
      .output(outputPath);

    await runRenderFfmpeg(command, job, publishEvent, data, compiled.duration);
    await reportProgress(job, publishEvent, data, 92);

    const outputKey = `${data.projectId}/renders/${data.renderJobId}.${data.format}`;
    await uploadFile(storage, outputKey, outputPath, data.format === "mp4" ? "video/mp4" : "video/quicktime");
    await reportProgress(job, publishEvent, data, 97);
    const downloadUrl = await getSignedDownloadUrl(
      storage,
      outputKey,
      signedUrlExpirySeconds
    );
    await job.updateProgress(100);
    await publishEvent({
      type: "render:progress",
      projectId: data.projectId,
      renderJobId: data.renderJobId,
      progress: 100,
      status: "completed",
      downloadUrl
    });
    return {
      projectId: data.projectId,
      renderJobId: data.renderJobId,
      version: data.version,
      downloadUrl,
      duration: compiled.duration
    };
  } finally {
    await rm(workDirectory, { recursive: true, force: true }).catch((error: unknown) => {
      console.error(`Failed to clean render temp directory ${workDirectory}`, error);
    });
  }
}

async function reportProgress(
  job: RenderJob,
  publishEvent: PublishEvent,
  data: RenderJobData,
  progress: number
): Promise<void> {
  await job.updateProgress(progress);
  await publishEvent({
    type: "render:progress",
    projectId: data.projectId,
    renderJobId: data.renderJobId!,
    progress,
    status: "processing"
  });
}

function ffmpegTime(line: string): number | undefined {
  const match = line.match(/\btime=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (!match) return undefined;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const time = hours * 3600 + minutes * 60 + seconds;
  return Number.isFinite(time) ? time : undefined;
}

function runRenderFfmpeg(
  command: FfmpegCommand,
  job: RenderJob,
  publishEvent: PublishEvent,
  data: RenderJobData,
  duration: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    let lastProgress = 8;
    let progressError: unknown;
    let progressQueue = Promise.resolve();
    command
      .on("stderr", (line) => {
        const time = ffmpegTime(line);
        if (time === undefined) return;
        const progress = Math.max(
          lastProgress,
          Math.min(90, Math.round(8 + (time / duration) * 82))
        );
        if (progress <= lastProgress) return;
        lastProgress = progress;
        progressQueue = progressQueue
          .then(async () => {
            await job.updateProgress(progress);
            await publishEvent({
              type: "render:progress",
              projectId: data.projectId,
              renderJobId: data.renderJobId!,
              progress,
              status: "processing"
            });
          })
          .catch((error: unknown) => {
            progressError = error;
          });
      })
      .once("error", (error) => {
        void progressQueue.then(() => {
          reject(new Error(`Final render failed: ${error.message}`, { cause: error }));
        });
      })
      .once("end", () => {
        void progressQueue.then(() => {
          if (progressError) {
            reject(progressError);
          } else {
            resolve();
          }
        }, reject);
      })
      .run();
  });
}

async function processWithConcurrency<T>(
  values: T[],
  concurrency: number,
  process: (value: T) => Promise<void>
): Promise<void> {
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, values.length) },
    async () => {
      while (nextIndex < values.length) {
        const index = nextIndex++;
        await process(values[index]!);
      }
    }
  );
  const outcomes = await Promise.allSettled(workers);
  const failed = outcomes.find(
    (outcome): outcome is PromiseRejectedResult => outcome.status === "rejected"
  );
  if (failed) throw failed.reason;
}
