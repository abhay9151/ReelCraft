import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  timelineOperationFromInput,
  type Timeline,
  type TimelineOperationInput
} from "@clipforge/shared";
import {
  clusterSimilarItems,
  executeHelperTool,
  getAvailableHelperDeclarations,
  scoreTranscript,
  type HelperContext
} from "../src/api/services/agentTools.js";

function makeClip(id: string, assetId: string, start: number, srcOut = 2) {
  return {
    id,
    assetId,
    srcIn: 0,
    srcOut,
    start,
    speed: 1,
    volume: 1
  };
}

function baseTimeline(clips: ReturnType<typeof makeClip>[]): Timeline {
  return {
    id: "timeline",
    version: 1,
    fps: 30,
    width: 1920,
    height: 1080,
    tracks: [{ id: "video-1", type: "video", clips }]
  };
}

function applyOperations(
  timeline: Timeline,
  operations: TimelineOperationInput[],
  assetDurations: Readonly<Record<string, number>>
): Timeline {
  return operations.reduce(
    (current, input) =>
      timelineOperationFromInput(input).apply(current, { assetDurations }),
    timeline
  );
}

describe("deterministic agent helpers", () => {
  it("only advertises stock B-roll when an importer is available", () => {
    const withoutBroll = getAvailableHelperDeclarations(false);
    const withBroll = getAvailableHelperDeclarations(true);

    assert.ok(!withoutBroll.some(({ name }) => name === "helper_addBroll"));
    assert.ok(withBroll.some(({ name }) => name === "helper_addBroll"));
  });

  it("removes qualifying silence and closes the following timeline gap", async () => {
    const timeline = baseTimeline([
      makeClip("clip-a", "asset-a", 0),
      makeClip("clip-b", "asset-b", 2.5, 1)
    ]);
    const context: HelperContext = {
      timeline,
      assets: [{
        assetId: "asset-a",
        name: "A",
        segments: [],
        words: [],
        silences: [{ start: 0.8, end: 1.2 }]
      }, {
        assetId: "asset-b",
        name: "B",
        segments: [],
        words: [],
        silences: []
      }],
      assetDurations: { "asset-a": 2, "asset-b": 1 }
    };

    const result = await executeHelperTool(
      "helper_removeSilences",
      { minSilenceMs: 300 },
      context
    );
    const updated = applyOperations(timeline, result.operations, context.assetDurations);

    assert.deepEqual(result.operations.map((op) => op.type), [
      "deleteClip",
      "addClip",
      "addClip",
      "moveClip"
    ]);
    assert.deepEqual(
      updated.tracks[0]?.clips
        .map((clip) => [clip.id, clip.start, clip.srcIn, clip.srcOut])
        .sort((left, right) => left[1]! - right[1]!),
      [
        ["clip-a", 0, 0, 0.8],
        ["clip-a-2-part", 0.8, 1.2, 2],
        ["clip-b", 2.1, 0, 1]
      ]
    );
  });

  it("does not remove an intentionally silent stock video", async () => {
    const timeline = baseTimeline([makeClip("broll", "stock-asset", 0)]);
    const result = await executeHelperTool(
      "helper_removeSilences",
      { minSilenceMs: 300 },
      {
        timeline,
        assets: [{
          assetId: "stock-asset",
          name: "Stock",
          hasAudio: false,
          segments: [],
          words: [],
          silences: [{ start: 0, end: 2 }]
        }],
        assetDurations: { "stock-asset": 2 }
      }
    );
    assert.deepEqual(result.operations, []);
  });

  it("clusters only transcript embeddings strictly above the similarity threshold", () => {
    assert.deepEqual(
      clusterSimilarItems([[1, 0], [0.86, 0.51], [0, 1]], 0.85),
      [[0, 1]]
    );
    assert.ok(
      scoreTranscript("A clear complete sentence.", 2) >
      scoreTranscript("Um, um, a clear complete sentence...", 2)
    );
  });

  it("keeps the most fluent take in a repeated-take cluster", async () => {
    const timeline = baseTimeline([
      makeClip("clean-clip", "clean-asset", 0),
      makeClip("filler-clip", "filler-asset", 3)
    ]);
    const context: HelperContext = {
      timeline,
      assets: [{
        assetId: "clean-asset",
        name: "Clean",
        segments: [{ start: 0, end: 2, text: "We make the best product." }],
        words: [],
        silences: []
      }, {
        assetId: "filler-asset",
        name: "Filler",
        segments: [{ start: 0, end: 2, text: "Um, uh, we make the best product." }],
        words: [],
        silences: []
      }],
      assetDurations: { "clean-asset": 2, "filler-asset": 2 },
      embedTexts: async (texts) => texts.map((_text, index) =>
        index === 0 ? [1, 0] : [0.98, 0.1]
      )
    };

    const result = await executeHelperTool(
      "helper_detectRepeatedTakes",
      {},
      context
    );
    const updated = applyOperations(timeline, result.operations, context.assetDurations);

    assert.deepEqual(result.operations, [{
      type: "deleteClip",
      clipId: "filler-clip"
    }]);
    assert.deepEqual(updated.tracks[0]?.clips.map((clip) => clip.id), ["clean-clip"]);
  });

  it("imports a keyword-matched B-roll asset onto a faded overlay track", async () => {
    const timeline = baseTimeline([makeClip("narration", "asset-a", 0, 5)]);
    const context: HelperContext = {
      timeline,
      assets: [{
        assetId: "asset-a",
        name: "Narration",
        segments: [{ start: 0.5, end: 2, text: "A mountain rises above the valley." }],
        words: [],
        silences: []
      }],
      assetDurations: { "asset-a": 5 },
      importBroll: async (keyword) => {
        assert.equal(keyword, "mountain");
        return { assetId: "stock-1", duration: 4 };
      }
    };
    const result = await executeHelperTool(
      "helper_addBroll",
      { segmentId: "asset-a:s1", keyword: "mountain" },
      context
    );
    const updated = applyOperations(timeline, result.operations, {
      ...context.assetDurations,
      "stock-1": 4
    });
    const overlay = updated.tracks.find((track) => track.id === "video-overlay-1");

    assert.equal(result.assets?.[0]?.assetId, "stock-1");
    assert.equal(overlay?.clips[0]?.start, 0.5);
    assert.equal(overlay?.clips[0]?.fadeIn, 0.35);
    assert.equal(overlay?.clips[0]?.volume, 0);
  });

  it("tightens the intro and fits duration by removing the lowest-scored clips", async () => {
    const introTimeline = baseTimeline([
      makeClip("weak", "weak", 0),
      makeClip("strong", "strong", 2),
      makeClip("later", "later", 4)
    ]);
    const introContext: HelperContext = {
      timeline: introTimeline,
      assets: [{
        assetId: "weak", name: "weak",
        segments: [{ start: 0, end: 2, text: "Um, this is..." }],
        words: [], silences: []
      }, {
        assetId: "strong", name: "strong",
        segments: [{ start: 0, end: 2, text: "A powerful, complete opening." }],
        words: [], silences: []
      }, {
        assetId: "later", name: "later",
        segments: [{ start: 0, end: 2, text: "More material." }],
        words: [], silences: []
      }],
      assetDurations: { weak: 2, strong: 2, later: 2 }
    };
    const introResult = await executeHelperTool(
      "helper_tightenIntro",
      { seconds: 6 },
      introContext
    );
    const tightened = applyOperations(
      introTimeline,
      introResult.operations,
      introContext.assetDurations
    );
    assert.deepEqual(tightened.tracks[0]?.clips.map(({ id, start }) => [id, start]), [
      ["strong", 0]
    ]);

    const fitTimeline = baseTimeline([
      makeClip("first", "first", 0, 5),
      makeClip("low-score", "low-score", 5, 5),
      makeClip("last", "last", 10, 5)
    ]);
    const fitContext: HelperContext = {
      timeline: fitTimeline,
      assets: [{
        assetId: "first", name: "first",
        segments: [{ start: 0, end: 5, text: "A clear introduction." }],
        words: [], silences: []
      }, {
        assetId: "low-score", name: "low-score",
        segments: [{ start: 0, end: 5, text: "Um, uh, maybe..." }],
        words: [], silences: []
      }, {
        assetId: "last", name: "last",
        segments: [{ start: 0, end: 5, text: "A strong finish." }],
        words: [], silences: []
      }],
      assetDurations: { first: 5, "low-score": 5, last: 5 }
    };
    const fitResult = await executeHelperTool(
      "helper_fitToDuration",
      { targetSeconds: 10 },
      fitContext
    );
    const fitted = applyOperations(
      fitTimeline,
      fitResult.operations,
      fitContext.assetDurations
    );
    assert.equal(fitted.tracks[0]?.clips.reduce(
      (end, clip) => Math.max(end, clip.start + (clip.srcOut - clip.srcIn) / clip.speed),
      0
    ), 10);
    assert.deepEqual(fitted.tracks[0]?.clips.map((clip) => clip.id), ["first", "last"]);
  });
});
