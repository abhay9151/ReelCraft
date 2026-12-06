import ffmpeg, { type FfmpegCommand } from "fluent-ffmpeg";
import { readdir, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const bundledFfmpegPath = require("ffmpeg-static") as string | null;
const bundledFfprobePath = (require("ffprobe-static") as { path: string }).path;

if (!bundledFfmpegPath) {
  throw new Error("Could not locate the bundled FFmpeg binary");
}

ffmpeg.setFfmpegPath(process.env.FFMPEG_PATH ?? bundledFfmpegPath);
ffmpeg.setFfprobePath(process.env.FFPROBE_PATH ?? bundledFfprobePath);

export type MediaInfo = {
  duration: number;
  hasAudio: boolean;
  hasVideo: boolean;
};

export type SilenceInterval = {
  start: number;
  end: number;
};

export type ScenePoint = {
  id: string;
  time: number;
};

export async function probeMedia(inputPath: string): Promise<MediaInfo> {
  const metadata = await new Promise<ffmpeg.FfprobeData>((resolve, reject) => {
    ffmpeg.ffprobe(inputPath, (error, data) => {
      if (error) {
        reject(new Error(`Could not inspect uploaded media: ${error.message}`));
        return;
      }
      resolve(data);
    });
  });
  const duration = metadata.format.duration;
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) {
    throw new Error("Uploaded media has no valid duration");
  }

  const hasAudio = metadata.streams.some((stream) => stream.codec_type === "audio");
  const hasVideo = metadata.streams.some((stream) => stream.codec_type === "video");
  if (!hasAudio && !hasVideo) {
    throw new Error("Uploaded media must contain an audio or video stream");
  }
  return { duration, hasAudio, hasVideo };
}

export async function createProxy(
  inputPath: string,
  outputPath: string,
  media: MediaInfo
): Promise<void> {
  let command: FfmpegCommand;
  if (media.hasVideo) {
    command = ffmpeg(inputPath);
    if (!media.hasAudio) {
      command
        .input("anullsrc=channel_layout=stereo:sample_rate=44100")
        .inputOptions(["-f", "lavfi"]);
    }
  } else {
    command = ffmpeg()
      .input("color=c=black:s=854x480:r=30")
      .inputOptions(["-f", "lavfi"])
      .input(inputPath);
  }

  const videoInputIndex = 0;
  const audioInputIndex = media.hasVideo
    ? (media.hasAudio ? 0 : 1)
    : 1;
  command.outputOptions([
    `-map ${videoInputIndex}:v:0`,
    `-map ${audioInputIndex}:a:0`,
    `-t ${media.duration}`,
    "-vf scale=854:480:force_original_aspect_ratio=decrease:force_divisible_by=2",
    "-c:v libx264",
    "-preset veryfast",
    "-crf 28",
    "-pix_fmt yuv420p",
    "-c:a aac",
    "-b:a 128k",
    "-movflags +faststart"
  ]);
  await runFfmpeg(command.output(outputPath), "Could not create the 480p proxy");
}

export async function extractAudioChunks(
  inputPath: string,
  outputDirectory: string,
  duration: number,
  hasAudio: boolean
): Promise<Array<{ path: string; duration: number }>> {
  const pattern = join(outputDirectory, "audio-%03d.mp3");
  let command: FfmpegCommand;
  if (hasAudio) {
    command = ffmpeg(inputPath);
  } else {
    command = ffmpeg()
      .input("anullsrc=channel_layout=mono:sample_rate=16000")
      .inputOptions(["-f", "lavfi"]);
  }
  command
    .noVideo()
    .audioCodec("libmp3lame")
    .audioChannels(1)
    .audioFrequency(16_000)
    .audioBitrate("64k")
    .outputOptions([
      `-t ${duration}`,
      "-f segment",
      "-segment_time 600",
      "-reset_timestamps 1",
      "-segment_format mp3"
    ]);
  await runFfmpeg(command.output(pattern), "Could not extract 10-minute audio chunks");

  const chunkPaths = (await readdir(outputDirectory))
    .filter((name) => /^audio-\d+\.mp3$/.test(name))
    .sort()
    .map((name) => join(outputDirectory, name));
  if (chunkPaths.length === 0) {
    throw new Error("FFmpeg did not produce any audio chunks");
  }

  const chunks: Array<{ path: string; duration: number }> = [];
  for (const path of chunkPaths) {
    const metadata = await new Promise<ffmpeg.FfprobeData>((resolve, reject) => {
      ffmpeg.ffprobe(path, (error, data) => {
        if (error) {
          reject(new Error(`Could not inspect audio chunk: ${error.message}`));
          return;
        }
        resolve(data);
      });
    });
    const chunkDuration = metadata.format.duration;
    if (
      typeof chunkDuration !== "number" ||
      !Number.isFinite(chunkDuration) ||
      chunkDuration <= 0
    ) {
      throw new Error(`Audio chunk has no valid duration: ${path}`);
    }
    const chunkSize = (await stat(path)).size;
    if (chunkSize > 25_000_000) {
      throw new Error(`Audio chunk exceeds Groq's 25 MB upload limit: ${path}`);
    }
    chunks.push({ path, duration: chunkDuration });
  }
  return chunks;
}

export async function detectSilences(
  inputPath: string,
  duration: number
): Promise<SilenceInterval[]> {
  const lines = await runFfmpeg(
    ffmpeg(inputPath)
      .audioFilters("silencedetect=n=-35dB:d=0.5")
      .outputOptions(["-f", "null"])
      .output("-"),
    "Could not detect audio silences"
  );
  const intervals: SilenceInterval[] = [];
  let silenceStart: number | undefined;
  for (const line of lines.split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*(-?\d+(?:\.\d+)?)/);
    if (startMatch) {
      silenceStart = Math.max(0, Number(startMatch[1]));
    }
    const endMatch = line.match(/silence_end:\s*(-?\d+(?:\.\d+)?)/);
    if (endMatch) {
      const end = Math.min(duration, Number(endMatch[1]));
      const start = silenceStart ?? Math.max(
        0,
        end - Number(line.match(/silence_duration:\s*(\d+(?:\.\d+)?)/)?.[1] ?? 0)
      );
      if (end > start) {
        intervals.push({ start, end });
      }
      silenceStart = undefined;
    }
  }
  if (silenceStart !== undefined && duration > silenceStart) {
    intervals.push({ start: silenceStart, end: duration });
  }
  return intervals;
}

export async function detectScenes(inputPath: string): Promise<ScenePoint[]> {
  const lines = await runFfmpeg(
    ffmpeg(inputPath)
      .videoFilters("select='gt(scene,0.35)',showinfo")
      .outputOptions(["-vsync", "vfr", "-f", "null"])
      .output("-"),
    "Could not detect video scenes"
  );
  const sceneTimes = [0];
  for (const match of lines.matchAll(/pts_time:\s*(-?\d+(?:\.\d+)?)/g)) {
    const time = Math.max(0, Number(match[1]));
    if (Number.isFinite(time) && time - sceneTimes[sceneTimes.length - 1]! > 0.1) {
      sceneTimes.push(time);
    }
  }
  return sceneTimes.map((time, index) => ({
    id: `scene-${String(index + 1).padStart(4, "0")}`,
    time
  }));
}

export async function createSceneThumbnail(
  inputPath: string,
  time: number,
  outputPath: string
): Promise<void> {
  await runFfmpeg(
    ffmpeg(inputPath)
      .seekInput(time)
      .frames(1)
      .outputOptions(["-q:v 3"])
      .output(outputPath),
    `Could not create scene thumbnail at ${time.toFixed(2)} seconds`
  );
}

function runFfmpeg(command: FfmpegCommand, step: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const output: string[] = [];
    command
      .on("stderr", (line) => output.push(line))
      .once("error", (error) => {
        reject(new Error(`${step}: ${error.message}`, { cause: error }));
      })
      .once("end", () => resolve(output.join("\n")))
      .run();
  });
}
