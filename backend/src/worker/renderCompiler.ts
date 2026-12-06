import {
  validateTimeline,
  type Timeline,
  type TimelineClip,
  type RenderResolution
} from "@clipforge/shared";

export type RenderMediaInfo = {
  hasAudio: boolean;
  hasVideo: boolean;
};

export type RenderCompileOptions = {
  resolution: RenderResolution;
  subtitlesPath?: string;
  speechIntervals?: Array<{ start: number; end: number }>;
};

export type CompiledRender = {
  assetIds: string[];
  filtergraph: string;
  videoLabel: string;
  audioLabel: string;
  duration: number;
  width: number;
  height: number;
};

function clipDuration(clip: TimelineClip) {
  return (clip.srcOut - clip.srcIn) / clip.speed;
}

function videoSizingFilters(
  clip: TimelineClip,
  width: number,
  height: number,
  timeline: Timeline
): string[] {
  if (timeline.height > timeline.width || clip.cropX !== undefined) {
    return [
      `scale=${width}:${height}:force_original_aspect_ratio=increase`,
      `crop=${width}:${height}:x='(iw-ow)*${numberString(clip.cropX ?? 0.5)}':y='(ih-oh)/2'`
    ];
  }
  return [
    `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`
  ];
}

function numberString(value: number) {
  return Number(value.toFixed(6)).toString();
}

function atempoFilters(speed: number) {
  const factors: number[] = [];
  let remainder = speed;
  while (remainder > 2) {
    factors.push(2);
    remainder /= 2;
  }
  while (remainder < 0.5) {
    factors.push(0.5);
    remainder /= 0.5;
  }
  if (Math.abs(remainder - 1) > 0.000001) {
    factors.push(remainder);
  }
  return factors.map((factor) => `atempo=${numberString(factor)}`);
}

function escapeFilterPath(value: string) {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'");
}

function colorToAss(value: unknown, fallback: string) {
  if (typeof value !== "string") return fallback;
  const match = value.trim().match(/^#?([a-f\d]{6})$/i);
  if (!match) return fallback;
  const hex = match[1]!;
  const red = hex.slice(0, 2);
  const green = hex.slice(2, 4);
  const blue = hex.slice(4, 6);
  return `&H00${blue}${green}${red}`.toUpperCase();
}

function assTime(seconds: number) {
  const centiseconds = Math.max(0, Math.floor(seconds * 100));
  const hours = Math.floor(centiseconds / 360_000);
  const minutes = Math.floor((centiseconds % 360_000) / 6_000);
  const remainder = centiseconds % 6_000;
  const wholeSeconds = Math.floor(remainder / 100);
  const fraction = remainder % 100;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(wholeSeconds).padStart(2, "0")}.${String(fraction).padStart(2, "0")}`;
}

function assText(value: string) {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/\\/g, "\\\\")
    .replace(/{/g, "\\{")
    .replace(/}/g, "\\}")
    .replace(/\n/g, "\\N");
}

function styleValue(style: Record<string, unknown> | undefined, key: string) {
  return style?.[key];
}

function karaokeText(clip: TimelineClip): string {
  if (
    styleValue(clip.style, "karaoke") !== true ||
    !clip.captionWords?.length
  ) {
    return assText(clip.text ?? "");
  }
  const firstLine = (clip.text ?? "").split("\n", 1)[0] ?? "";
  const firstLineWords = firstLine.trim().split(/\s+/).filter(Boolean).length;
  return clip.captionWords.map((word, index) => {
    const duration = Math.max(1, Math.round((word.end - word.start) * 100));
    const lineBreak = index === firstLineWords ? "{\\N}" : index > 0 ? " " : "";
    return `${lineBreak}{\\k${duration}}${assText(word.text)}`;
  }).join("");
}

export function buildAssSubtitles(timeline: Timeline): string {
  const captions = timeline.tracks
    .filter((track) => track.type === "caption")
    .flatMap((track) => track.clips)
    .sort((left, right) => left.start - right.start);
  const styleLines = captions.map((clip, index) => {
    const style = clip.style;
    const name = `Caption${index + 1}`;
    const font = String(styleValue(style, "fontFamily") ?? styleValue(style, "fontName") ?? "Arial")
      .replace(/[,\\\r\n]/g, "")
      .slice(0, 64) || "Arial";
    const rawSize = Number(styleValue(style, "fontSize") ?? 48);
    const fontSize = Number.isFinite(rawSize) ? Math.min(256, Math.max(8, rawSize)) : 48;
    const bold = styleValue(style, "bold") === true ? -1 : 0;
    const italic = styleValue(style, "italic") === true ? -1 : 0;
    const rawAlignment = Number(styleValue(style, "alignment") ?? 2);
    const alignment = Number.isInteger(rawAlignment) && rawAlignment >= 1 && rawAlignment <= 9
      ? rawAlignment
      : 2;
    const primary = colorToAss(styleValue(style, "color") ?? styleValue(style, "primaryColor"), "&H00FFFFFF");
    const secondary = colorToAss(styleValue(style, "highlightColor"), "&H00FA8BA7");
    const outline = colorToAss(styleValue(style, "outlineColor"), "&H00000000");
    return `Style: ${name},${font},${numberString(fontSize)},${primary},${secondary},${outline},&H64000000,${bold},${italic},0,0,100,100,0,0,1,2,1,${alignment},30,30,36,1`;
  });
  const dialogueLines = captions.flatMap((clip, index) => {
    if (!clip.text) return [];
    const end = clip.start + clipDuration(clip);
    return [
      `Dialogue: 0,${assTime(clip.start)},${assTime(end)},Caption${index + 1},,0,0,36,,${karaokeText(clip)}`
    ];
  });
  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${timeline.width}`,
    `PlayResY: ${timeline.height}`,
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,1,2,30,30,36,1",
    ...styleLines,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...dialogueLines,
    ""
  ].join("\n");
}

export function compileTimelineFiltergraph(
  input: Timeline,
  mediaInfo: Readonly<Record<string, RenderMediaInfo>>,
  options: RenderCompileOptions
): CompiledRender {
  const timeline = validateTimeline(input);
  const heightByResolution: Record<RenderResolution, number> = {
    "720p": 720,
    "1080p": 1080,
    "1440p": 1440
  };
  const resolutionEdge = heightByResolution[options.resolution];
  const aspectRatio = timeline.width / timeline.height;
  const width = timeline.width >= timeline.height
    ? Math.max(2, Math.round((resolutionEdge * aspectRatio) / 2) * 2)
    : resolutionEdge;
  const height = timeline.width >= timeline.height
    ? resolutionEdge
    : Math.max(2, Math.round((resolutionEdge / aspectRatio) / 2) * 2);
  const allClips = timeline.tracks.flatMap((track) =>
    track.type === "caption" ? [] : track.clips
  );
  const duration = timeline.tracks
    .flatMap((track) => track.clips)
    .reduce((end, clip) => Math.max(end, clip.start + clipDuration(clip)), 0);
  if (duration <= 0) {
    throw new Error("Cannot render an empty timeline");
  }

  const assetIds = [...new Set(allClips.map((clip) => clip.assetId))];
  for (const assetId of assetIds) {
    if (!mediaInfo[assetId]) {
      throw new Error(`Missing media metadata for asset ${assetId}`);
    }
  }
  const inputByAssetId = new Map(assetIds.map((assetId, index) => [assetId, index]));
  const filters: string[] = [];
  let videoSegments: string[] = [];
  let videoCursor = 0;
  let segmentNumber = 0;
  const videoTracks = timeline.tracks.filter((track) => track.type === "video");
  const videoClips = [...(videoTracks[0]?.clips ?? [])]
    .sort((left, right) => left.start - right.start);

  function addBlackSegment(segmentDuration: number) {
    if (segmentDuration <= 0.000001) return;
    const label = `vblack${segmentNumber++}`;
    filters.push(
      `color=c=black:s=${width}x${height}:r=${numberString(timeline.fps)}:d=${numberString(segmentDuration)},format=yuv420p[${label}]`
    );
    videoSegments.push(`[${label}]`);
  }

  for (const [index, clip] of videoClips.entries()) {
    const end = clip.start + clipDuration(clip);
    if (clip.start < videoCursor - 0.000001) {
      throw new Error("Video clips overlap on the primary track");
    }
    addBlackSegment(clip.start - videoCursor);
    const inputIndex = inputByAssetId.get(clip.assetId);
    const source = mediaInfo[clip.assetId];
    if (inputIndex === undefined || !source?.hasVideo) {
      throw new Error(`Asset ${clip.assetId} does not contain video for its video clip`);
    }
    const output = `vclip${index}`;
    filters.push(
      `[${inputIndex}:v:0]trim=start=${numberString(clip.srcIn)}:end=${numberString(clip.srcOut)},setpts=(PTS-STARTPTS)/${numberString(clip.speed)},${videoSizingFilters(clip, width, height, timeline).join(",")},setsar=1,fps=${numberString(timeline.fps)},format=yuv420p[${output}]`
    );
    videoSegments.push(`[${output}]`);
    videoCursor = end;
  }
  addBlackSegment(Math.max(0, duration - videoCursor));

  if (videoSegments.length === 0) {
    filters.push(
      `color=c=black:s=${width}x${height}:r=${numberString(timeline.fps)}:d=${numberString(duration)},format=yuv420p[vblack0]`
    );
    videoSegments = ["[vblack0]"];
  }
  filters.push(`concat=n=${videoSegments.length}:v=1:a=0[vconcat]`);

  let composedVideo = "vconcat";
  let overlayNumber = 0;
  for (const track of videoTracks.slice(1)) {
    for (const clip of [...track.clips].sort((left, right) => left.start - right.start)) {
      const inputIndex = inputByAssetId.get(clip.assetId);
      const source = mediaInfo[clip.assetId];
      if (inputIndex === undefined || !source?.hasVideo) {
        throw new Error(`Asset ${clip.assetId} does not contain video for its overlay clip`);
      }
      const overlayId = overlayNumber++;
      const rawLabel = `overlay${overlayId}`;
      const timedLabel = `overlaytimed${overlayId}`;
      const outputLabel = `vcomp${overlayId}`;
      const length = clipDuration(clip);
      const videoFilters = [
        `trim=start=${numberString(clip.srcIn)}:end=${numberString(clip.srcOut)}`,
        `setpts=(PTS-STARTPTS)/${numberString(clip.speed)}`,
        ...videoSizingFilters(clip, width, height, timeline),
        "setsar=1",
        `fps=${numberString(timeline.fps)}`,
        "format=rgba"
      ];
      if (clip.fadeIn && clip.fadeIn > 0) {
        videoFilters.push(
          `fade=t=in:st=0:d=${numberString(Math.min(clip.fadeIn, length))}:alpha=1`
        );
      }
      if (clip.fadeOut && clip.fadeOut > 0) {
        const fadeDuration = Math.min(clip.fadeOut, length);
        videoFilters.push(
          `fade=t=out:st=${numberString(Math.max(0, length - fadeDuration))}:d=${numberString(fadeDuration)}:alpha=1`
        );
      }
      filters.push(`[${inputIndex}:v:0]${videoFilters.join(",")}[${rawLabel}]`);
      filters.push(
        `[${rawLabel}]setpts=PTS+${numberString(clip.start)}/TB[${timedLabel}]`
      );
      filters.push(
        `[${composedVideo}][${timedLabel}]overlay=0:0:eof_action=pass:shortest=0:enable='between(t\\,${numberString(clip.start)}\\,${numberString(clip.start + length)})'[${outputLabel}]`
      );
      composedVideo = outputLabel;
    }
  }

  const captions = timeline.tracks.some(
    (track) => track.type === "caption" && track.clips.some((clip) => Boolean(clip.text))
  );
  if (captions) {
    if (!options.subtitlesPath) {
      throw new Error("A subtitles file path is required when the timeline contains captions");
    }
    filters.push(
      `[${composedVideo}]subtitles='${escapeFilterPath(options.subtitlesPath)}'[vout]`
    );
  } else {
    filters.push(`[${composedVideo}]null[vout]`);
  }

  const audioLabels: string[] = [];
  let audioNumber = 0;
  const speechIntervals = options.speechIntervals ?? [];
  for (const track of timeline.tracks) {
    if (track.type === "caption") continue;
    for (const clip of track.clips) {
      const source = mediaInfo[clip.assetId];
      if (!source?.hasAudio) {
        if (track.type === "audio" || track.type === "music") {
          throw new Error(`Asset ${clip.assetId} does not contain audio for its audio clip`);
        }
        continue;
      }
      const inputIndex = inputByAssetId.get(clip.assetId);
      if (inputIndex === undefined) {
        throw new Error(`Missing input mapping for asset ${clip.assetId}`);
      }
      const label = `amix${audioNumber++}`;
      const tempo = atempoFilters(clip.speed);
      const filtersForClip = [
        `atrim=start=${numberString(clip.srcIn)}:end=${numberString(clip.srcOut)}`,
        "asetpts=PTS-STARTPTS",
        ...tempo,
        `volume=${numberString(clip.volume)}`,
        `adelay=${Math.round(clip.start * 1000)}:all=1`
      ];
      if (track.type === "music" && clip.autoDuckEnabled) {
        const duckVolume = clip.duckVolume ?? 0.25;
        const activeSpeech = speechIntervals
          .filter((interval) =>
            interval.start < clip.start + clipDuration(clip) &&
            interval.end > clip.start
          )
          .map((interval) => {
            const start = Math.max(interval.start, clip.start);
            const end = Math.min(interval.end, clip.start + clipDuration(clip));
            return `between(t\\,${numberString(start)}\\,${numberString(end)})`;
          });
        if (activeSpeech.length > 0) {
          filtersForClip.push(
            `volume=${numberString(duckVolume)}:eval=frame:enable='${activeSpeech.join("+")}'`
          );
        }
      }
      filtersForClip.push(
        `apad=whole_dur=${numberString(duration)}`,
        `atrim=duration=${numberString(duration)}`
      );
      filters.push(`[${inputIndex}:a:0]${filtersForClip.join(",")}[${label}]`);
      audioLabels.push(`[${label}]`);
    }
  }

  const audioLabel = "aout";
  if (audioLabels.length > 0) {
    filters.push(
      `${audioLabels.join("")}amix=inputs=${audioLabels.length}:duration=longest:dropout_transition=0:normalize=0,atrim=duration=${numberString(duration)},asetpts=PTS-STARTPTS[${audioLabel}]`
    );
  } else {
    filters.push(
      `anullsrc=r=48000:cl=stereo:d=${numberString(duration)}[${audioLabel}]`
    );
  }

  return {
    assetIds,
    filtergraph: filters.join(";"),
    videoLabel: "vout",
    audioLabel,
    duration,
    width,
    height
  };
}
