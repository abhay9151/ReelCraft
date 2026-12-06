import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  timelineOperationFromInput,
  type Timeline
} from "@clipforge/shared";
import { buildShortTimelineOperations } from "../src/api/services/shorts.js";

describe("generated Short operations", () => {
  it("builds a vertical crop, timed captions, and a title through shared operations", () => {
    const operations = buildShortTimelineOperations({
      projectId: "short-project",
      assetId: "short-asset",
      sourceAsset: {
        duration: 30,
        words: [
          { start: 0.1, end: 0.5, word: "This" },
          { start: 0.5, end: 1, word: "is" },
          { start: 1, end: 1.5, word: "a" },
          { start: 1.5, end: 2, word: "great" },
          { start: 2, end: 3, word: "idea." }
        ]
      },
      highlight: {
        assetId: "short-asset",
        start: 0,
        end: 20,
        title: "A great idea",
        score: 92,
        reason: "A complete, energetic thought.",
        hook: "This is a great idea."
      }
    });
    let timeline: Timeline = {
      id: "short-project",
      version: 1,
      fps: 30,
      width: 1080,
      height: 1920,
      tracks: []
    };
    for (const operation of operations) {
      timeline = timelineOperationFromInput(operation).apply(timeline, {
        assetDurations: { "short-asset": 30 }
      });
    }

    assert.deepEqual([timeline.width, timeline.height], [1080, 1920]);
    assert.equal(timeline.tracks.find((track) => track.type === "video")?.clips[0]?.cropX, 0.5);
    assert.ok(timeline.tracks.find((track) => track.id === "captions-1")?.clips.length);
    assert.equal(
      timeline.tracks.find((track) => track.id === "titles-1")?.clips[0]?.text,
      "A great idea"
    );
  });
});
