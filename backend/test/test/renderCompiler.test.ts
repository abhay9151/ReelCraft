import { describe, expect, it } from "vitest";
import type { Timeline } from "@clipforge/shared";
import {
  buildAssSubtitles,
  compileTimelineFiltergraph
} from "../../src/worker/renderCompiler.js";

const timeline: Timeline = {
  id: "timeline-1",
  version: 4,
  fps: 30,
  width: 1920,
  height: 1080,
  tracks: [
    {
      id: "video-1",
      type: "video",
      clips: [
        {
          id: "video-a",
          assetId: "asset-video-a",
          srcIn: 2,
          srcOut: 10,
          start: 0,
          speed: 2,
          volume: 0.5
        }
      ]
    },
    {
      id: "music-1",
      type: "music",
      clips: [{
        id: "music-a",
        assetId: "asset-audio",
        srcIn: 1,
        srcOut: 5,
        start: 0,
        speed: 0.5,
        volume: 0.3,
        autoDuckEnabled: true,
        duckVolume: 0.2
      }]
    },
    {
      id: "video-2",
      type: "video",
      clips: [{
        id: "overlay-a",
        assetId: "asset-video-b",
        srcIn: 0,
        srcOut: 4,
        start: 1,
        speed: 1,
        volume: 0,
        fadeIn: 0.5,
        fadeOut: 0.5
      }]
    },
    {
      id: "caption-1",
      type: "caption",
      clips: [{
        id: "caption-a",
        assetId: "caption:caption-a",
        srcIn: 0,
        srcOut: 3,
        start: 7,
        speed: 1,
        volume: 0,
        text: "Hello, {world}"
      }]
    }
  ]
};

describe("render filtergraph compiler", () => {
  it("renders vertical timelines at 1080x1920 with the clip's horizontal crop offset", () => {
    const verticalTimeline: Timeline = {
      id: "short-timeline",
      version: 1,
      fps: 30,
      width: 1080,
      height: 1920,
      tracks: [{
        id: "video-1",
        type: "video",
        clips: [{
          id: "short-video",
          assetId: "asset-video-a",
          srcIn: 4,
          srcOut: 29,
          start: 0,
          speed: 1,
          volume: 1,
          cropX: 0.25
        }]
      }]
    };
    const compiled = compileTimelineFiltergraph(verticalTimeline, {
      "asset-video-a": { hasAudio: true, hasVideo: true }
    }, { resolution: "1080p" });

    expect(compiled).toMatchObject({ width: 1080, height: 1920 });
    expect(compiled.filtergraph).toContain(
      "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920:x='(iw-ow)*0.25':y='(ih-oh)/2'"
    );
  });

  it("compiles original video/audio clips, speed, gaps, mixing, and captions", () => {
    const compiled = compileTimelineFiltergraph(timeline, {
      "asset-video-a": { hasAudio: true, hasVideo: true },
      "asset-video-b": { hasAudio: false, hasVideo: true },
      "asset-audio": { hasAudio: true, hasVideo: false }
    }, {
      resolution: "1080p",
      subtitlesPath: "/tmp/clipforge/captions.ass",
      speechIntervals: [{ start: 0.25, end: 3.75 }]
    });

    expect(compiled.assetIds).toEqual([
      "asset-video-a",
      "asset-audio",
      "asset-video-b"
    ]);
    expect(compiled).toMatchObject({
      duration: 10,
      width: 1920,
      height: 1080
    });
    expect(compiled.filtergraph).toContain(
      "[0:v:0]trim=start=2:end=10,setpts=(PTS-STARTPTS)/2"
    );
    expect(compiled.filtergraph).toContain("scale=1920:1080:force_original_aspect_ratio=decrease");
    expect(compiled.filtergraph).toContain("color=c=black:s=1920x1080");
    expect(compiled.filtergraph).toContain("concat=n=2:v=1:a=0[vconcat]");
    expect(compiled.filtergraph).toContain("[0:a:0]atrim=start=2:end=10,asetpts=PTS-STARTPTS,atempo=2");
    expect(compiled.filtergraph).toContain("[1:a:0]atrim=start=1:end=5,asetpts=PTS-STARTPTS,atempo=0.5,volume=0.3");
    expect(compiled.filtergraph).toContain("[2:v:0]trim=start=0:end=4");
    expect(compiled.filtergraph).toContain("fade=t=in:st=0:d=0.5:alpha=1");
    expect(compiled.filtergraph).toContain("fade=t=out:st=3.5:d=0.5:alpha=1");
    expect(compiled.filtergraph).toContain("overlay=0:0:eof_action=pass");
    expect(compiled.filtergraph).toContain("volume=0.2:eval=frame:enable='between(t\\,0.25\\,3.75)'");
    expect(compiled.filtergraph).toContain("amix=inputs=2");
    expect(compiled.filtergraph).toContain("subtitles='/tmp/clipforge/captions.ass'");
    expect(buildAssSubtitles(timeline)).toContain("Dialogue: 0,0:00:07.00,0:00:10.00");
    expect(buildAssSubtitles(timeline)).toContain("Hello, \\{world\\}");
  });

  it("does not duck music when no speech word intervals are present", () => {
    const compiled = compileTimelineFiltergraph(timeline, {
      "asset-video-a": { hasAudio: true, hasVideo: true },
      "asset-video-b": { hasAudio: false, hasVideo: true },
      "asset-audio": { hasAudio: true, hasVideo: false }
    }, {
      resolution: "1080p",
      subtitlesPath: "/tmp/clipforge/captions.ass"
    });

    expect(compiled.filtergraph).not.toContain("volume=0.2:eval=frame");
  });

  it("rejects overlapping clips on the primary video track", () => {
    const overlapping: Timeline = {
      ...timeline,
      tracks: [
        {
          ...timeline.tracks[0]!,
          clips: [
            timeline.tracks[0]!.clips[0]!,
            { ...timeline.tracks[0]!.clips[0]!, id: "video-overlap", start: 3 }
          ]
        },
        ...timeline.tracks.slice(1)
      ]
    };
    expect(() => compileTimelineFiltergraph(overlapping, {
      "asset-video-a": { hasAudio: true, hasVideo: true },
      "asset-video-b": { hasAudio: false, hasVideo: true },
      "asset-audio": { hasAudio: true, hasVideo: false }
    }, { resolution: "1080p", subtitlesPath: "/tmp/captions.ass" })).toThrow(/overlaps clip/);
  });

  it("emits timed karaoke tags for word-level captions", () => {
    const captionTimeline: Timeline = {
      ...timeline,
      tracks: [{
        id: "captions",
        type: "caption",
        clips: [{
          id: "karaoke",
          assetId: "caption:karaoke",
          srcIn: 0,
          srcOut: 1,
          start: 0,
          speed: 1,
          volume: 0,
          text: "Hello world",
          style: { karaoke: true },
          captionWords: [
            { start: 0, end: 0.4, text: "Hello" },
            { start: 0.4, end: 1, text: "world" }
          ]
        }]
      }]
    };
    expect(buildAssSubtitles(captionTimeline)).toContain("{\\k40}Hello {\\k60}world");
  });
});
