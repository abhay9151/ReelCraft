import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  timelineOperationFromInput,
  type Timeline
} from "@clipforge/shared";
import { generateCaptionOperations } from "../src/api/services/captions.js";

describe("caption generation", () => {
  it("maps source word timestamps through clip speed into editable caption operations", () => {
    const timeline: Timeline = {
      id: "timeline",
      version: 1,
      fps: 30,
      width: 1920,
      height: 1080,
      tracks: [{
        id: "video-1",
        type: "video",
        clips: [{
          id: "video-clip",
          assetId: "asset-1",
          srcIn: 1,
          srcOut: 5,
          start: 2,
          speed: 2,
          volume: 1
        }]
      }]
    };
    const operations = generateCaptionOperations(timeline, [{
      assetId: "asset-1",
      words: [
        { start: 1.5, end: 1.8, word: "Hello" },
        { start: 1.8, end: 2.2, word: "world." },
        { start: 4, end: 4.5, word: "Again." }
      ]
    }]);
    let updated = timeline;
    for (const operation of operations) {
      updated = timelineOperationFromInput(operation).apply(updated, {
        assetDurations: { "asset-1": 5 }
      });
    }

    const captions = updated.tracks.find((track) => track.type === "caption");
    assert.ok(captions);
    assert.equal(captions.clips.length, 2);
    assert.equal(captions.clips[0]?.start, 2.25);
    assert.equal(captions.clips[0]?.text, "Hello world.");
    assert.equal(captions.clips[0]?.captionWords?.[0]?.start, 0);
    assert.ok(Math.abs((captions.clips[0]?.captionWords?.[0]?.end ?? 0) - 0.15) < 0.000001);
    assert.equal(captions.clips[0]?.captionWords?.[0]?.text, "Hello");
    assert.equal(captions.clips[1]?.start, 3.5);
  });
});
