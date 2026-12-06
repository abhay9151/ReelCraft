import { describe, expect, it } from "vitest";
import {
  History,
  addCaption,
  addClip,
  addTrack,
  deleteClip,
  moveClip,
  groupCaptionWords,
  renderJobDataSchema,
  setCropX,
  setAutoDuck,
  setSpeed,
  setVolume,
  splitClip,
  timelineOperationFromInput,
  timelineOperationInputSchema,
  trimClip,
  updateCaption,
  validateTimeline,
  type Timeline
} from "../src/index.js";

const initialTimeline: Timeline = {
  id: "timeline-1",
  version: 1,
  fps: 30,
  width: 1920,
  height: 1080,
  tracks: [
    { id: "video-1", type: "video", clips: [] },
    { id: "audio-1", type: "audio", clips: [] }
  ]
};

function clip(id: string, start = 0) {
  return {
    id,
    assetId: "asset-1",
    srcIn: 0,
    srcOut: 1,
    start,
    speed: 1,
    volume: 1
  };
}

describe("timeline engine", () => {
  it("requires render speech intervals to have positive duration", () => {
    const renderData = {
      projectId: "project-1",
      version: 1,
      timeline: initialTimeline,
      assetSources: [],
      resolution: "1080p",
      format: "mp4",
      speechIntervals: [{ start: 2, end: 3 }]
    };

    expect(renderJobDataSchema.safeParse(renderData).success).toBe(true);
    expect(renderJobDataSchema.safeParse({
      ...renderData,
      speechIntervals: [{ start: 2, end: 2 }]
    }).success).toBe(false);
  });

  it("applies 500 operations quickly and restores exact state through undo/redo", () => {
    const history = new History(initialTimeline, {
      assetDurations: { "asset-1": 10_000 }
    });
    const operations = [];

    for (let index = 0; index < 250; index += 1) {
      operations.push(
        addClip({ trackId: "video-1", clip: clip(`clip-${index}`, index * 2) })
      );
    }
    for (let index = 0; index < 250; index += 1) {
      operations.push(setVolume(`clip-${index}`, index / 250));
    }

    const started = performance.now();
    for (const operation of operations) {
      history.apply(operation);
    }
    const completed = history.timeline;
    for (let index = 0; index < operations.length; index += 1) {
      history.undo();
    }
    expect(history.timeline).toEqual(initialTimeline);
    for (let index = 0; index < operations.length; index += 1) {
      history.redo();
    }
    expect(history.timeline).toEqual(completed);
    expect(performance.now() - started).toBeLessThan(10_000);
  }, 15_000);

  it("treats a batch as one undo and redo step", () => {
    const history = new History(initialTimeline);

    history.applyBatch(
      [
        addTrack({ id: "captions", type: "caption", clips: [] }),
        addCaption({
          id: "caption-1",
          trackId: "captions",
          start: 2,
          duration: 3,
          text: "Hello",
          style: { color: "white" }
        })
      ],
      { source: "ai", label: "Add title caption" }
    );

    expect(history.timeline.tracks.at(-1)?.clips).toHaveLength(1);
    expect(history.undo()).toEqual(initialTimeline);
    expect(history.canUndo).toBe(false);
    expect(history.redo().tracks.at(-1)?.clips).toHaveLength(1);
  });

  it("groups transcript words into captions of at most two lines and keeps karaoke timings", () => {
    const captions = groupCaptionWords([
      { start: 0, end: 0.3, word: "This" },
      { start: 0.3, end: 0.6, word: "is" },
      { start: 0.6, end: 1, word: "a" },
      { start: 1, end: 1.5, word: "short" },
      { start: 1.5, end: 2, word: "sentence." },
      { start: 2.2, end: 2.5, word: "Another" },
      { start: 2.5, end: 3, word: "line" }
    ]);

    expect(captions).toHaveLength(2);
    expect(captions[0]?.text).toBe("This is a short sentence.");
    expect(captions[0]?.words[0]).toEqual({ start: 0, end: 0.3, text: "This" });
    expect(captions.every((caption) => caption.text.split("\n").length <= 2)).toBe(true);
  });

  it("undoes caption edits and music auto-duck settings without changing other clips", () => {
    const timeline: Timeline = {
      ...initialTimeline,
      tracks: [
        ...initialTimeline.tracks,
        {
          id: "music-1",
          type: "music",
          clips: [{
            id: "music-clip",
            assetId: "asset-music",
            srcIn: 0,
            srcOut: 5,
            start: 0,
            speed: 1,
            volume: 1
          }]
        },
        {
          id: "captions",
          type: "caption",
          clips: [{
            ...clip("caption-1"),
            assetId: "caption:caption-1",
            srcOut: 2,
            volume: 0,
            text: "Original"
          }]
        }
      ]
    };
    const history = new History(timeline, {
      assetDurations: { "asset-music": 5 }
    });

    history.apply(updateCaption({
      clipId: "caption-1",
      text: "Edited",
      style: { preset: "bold", karaoke: true }
    }));
    history.apply(setAutoDuck({
      clipId: "music-clip",
      enabled: true,
      duckVolume: 0.2
    }));
    history.undo();
    history.undo();
    expect(history.timeline).toEqual(timeline);
    history.redo();
    history.redo();
    expect(history.timeline.tracks[2]?.clips[0]?.autoDuckEnabled).toBe(true);
    expect(history.timeline.tracks[3]?.clips[0]?.style).toEqual({
      preset: "bold",
      karaoke: true
    });
  });

  it("updates asset-duration validation without discarding history", () => {
    const history = new History(initialTimeline);
    history.apply(addClip({ trackId: "video-1", clip: clip("clip-a") }));

    history.setValidationContext({
      assetDurations: { "asset-1": 10 }
    });
    expect(history.canUndo).toBe(true);
    expect(() => history.apply(addClip({
      trackId: "video-1",
      clip: { ...clip("clip-b"), srcOut: 11, start: 2 }
    }))).toThrow(/beyond asset/);
    expect(history.undo().tracks[0].clips).toHaveLength(0);
  });

  it("parses serializable operations and exposes split inverses for persisted undo", () => {
    const operationInput = {
      type: "splitClip",
      clipId: "clip-a",
      at: 1.5,
      newClipId: "clip-b"
    };
    const parsedInput = timelineOperationInputSchema.parse(operationInput);
    const operation = timelineOperationFromInput(parsedInput);
    const result = operation.apply({
      ...initialTimeline,
      tracks: initialTimeline.tracks.map((track) =>
        track.id === "video-1"
          ? { ...track, clips: [clip("clip-a", 1)] }
          : track
      )
    });

    expect(operation.inverse({
      ...initialTimeline,
      tracks: initialTimeline.tracks.map((track) =>
        track.id === "video-1"
          ? { ...track, clips: [clip("clip-a", 1)] }
          : track
      )
    }).toInputs()).toEqual([
      { type: "deleteClip", clipId: "clip-b" },
      { type: "trimClip", clipId: "clip-a", srcOut: 1 }
    ]);
    expect(result.tracks[0].clips).toHaveLength(2);
  });

  it("keeps clip edits immutable and reverses split, trim, move, speed, and delete", () => {
    const withClip: Timeline = {
      ...initialTimeline,
      tracks: initialTimeline.tracks.map((track) =>
        track.id === "video-1"
          ? { ...track, clips: [clip("clip-a", 1)] }
          : track
      )
    };
    const history = new History(withClip, {
      assetDurations: { "asset-1": 10 }
    });

    history.apply(splitClip("clip-a", 1.5, "clip-b"));
    history.apply(trimClip("clip-b", { srcIn: 0.75 }));
    history.apply(moveClip("clip-b", { start: 2, trackId: "audio-1" }));
    history.apply(setSpeed("clip-b", 2));
    history.apply(deleteClip("clip-b"));

    for (let index = 0; index < 5; index += 1) {
      history.undo();
    }
    expect(history.timeline).toEqual(withClip);
    expect(withClip.tracks[0].clips[0].srcOut).toBe(1);
  });

  it("sets and resets horizontal crop framing through undoable operations", () => {
    const withClip: Timeline = {
      ...initialTimeline,
      tracks: initialTimeline.tracks.map((track) =>
        track.id === "video-1"
          ? { ...track, clips: [clip("clip-a")] }
          : track
      )
    };
    const history = new History(withClip, {
      assetDurations: { "asset-1": 10 }
    });

    history.apply(setCropX("clip-a", 0.8));
    expect(history.timeline.tracks[0]?.clips[0]?.cropX).toBe(0.8);
    history.undo();
    expect(history.timeline).toEqual(withClip);
    expect(() => history.apply(setCropX("clip-a", 1.1))).toThrow();
  });

  it("rejects negative time, overlaps, and clips beyond supplied asset duration", () => {
    expect(() => validateTimeline({
      ...initialTimeline,
      tracks: [{ id: "video", type: "video", clips: [clip("negative", -1)] }]
    })).toThrow();

    expect(() => validateTimeline({
      ...initialTimeline,
      tracks: [{
        id: "video",
        type: "video",
        clips: [clip("first"), clip("overlap", 0.5)]
      }]
    })).toThrow(/overlaps/);

    expect(() => validateTimeline({
      ...initialTimeline,
      tracks: [{ id: "video", type: "video", clips: [clip("too-long")] }]
    }, { assetDurations: { "asset-1": 0.5 } })).toThrow(/beyond asset/);
  });
});
