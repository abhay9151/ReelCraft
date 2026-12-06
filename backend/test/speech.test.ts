import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { Timeline } from "@clipforge/shared";
import { getTimelineSpeechIntervals } from "../src/api/services/speech.js";

describe("render speech intervals", () => {
  it("maps source words through clip speed and excludes words outside the trim", () => {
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
          id: "clip-1",
          assetId: "asset-1",
          srcIn: 2,
          srcOut: 5,
          start: 10,
          speed: 2,
          volume: 1
        }]
      }]
    };

    const intervals = getTimelineSpeechIntervals(timeline, [{
      assetId: "asset-1",
      words: [
        { start: 1.5, end: 2.5 },
        { start: 2.55, end: 3 },
        { start: 4, end: 4.1 },
        { start: 5, end: 5.2 }
      ]
    }]);
    assert.equal(intervals.length, 2);
    assert.equal(intervals[0]?.start, 10);
    assert.ok(Math.abs((intervals[0]?.end ?? 0) - 10.5) < 0.000001);
    assert.equal(intervals[1]?.start, 11);
    assert.ok(Math.abs((intervals[1]?.end ?? 0) - 11.05) < 0.000001);
  });
});
