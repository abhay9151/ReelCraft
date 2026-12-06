import { describe, expect, it } from "vitest";
import {
  attachSceneVision,
  buildSegments,
  formatTranscript,
  mergeTranscriptChunks
} from "../../src/worker/segments.js";
import type { TranscriptWord } from "../../src/worker/groq.js";

describe("transcript timing and segments", () => {
  it("offsets word timestamps by the duration of prior chunks", () => {
    const chunks: Array<{ words: TranscriptWord[]; duration: number }> = [
      { words: [{ start: 599, end: 599.5, word: "first" }], duration: 600 },
      { words: [{ start: 0.25, end: 0.5, word: " second" }], duration: 12 }
    ];

    expect(mergeTranscriptChunks(chunks)).toEqual([
      { start: 599, end: 599.5, word: "first" },
      { start: 600.25, end: 600.5, word: " second" }
    ]);
  });

  it("groups sentences and calculates silence and scene metadata", () => {
    const words: TranscriptWord[] = [
      { start: 0, end: 0.2, word: "Hello" },
      { start: 0.2, end: 0.6, word: " world." },
      { start: 1, end: 1.2, word: "Next" },
      { start: 1.2, end: 1.5, word: " one!" }
    ];

    expect(formatTranscript(words)).toBe("Hello world. Next one!");
    const segments = buildSegments(
      words,
      [{ start: 0.2, end: 0.3 }],
      [
        { id: "scene-0001", time: 0 },
        { id: "scene-0002", time: 0.8 }
      ]
    );

    expect(segments).toHaveLength(2);
    expect(segments[0]).toMatchObject({
      start: 0,
      end: 0.6,
      text: "Hello world.",
      sceneId: "scene-0001"
    });
    expect(segments[0]!.silenceRatio).toBeCloseTo(1 / 6);
    expect(segments[1]).toEqual({
      start: 1,
      end: 1.5,
      text: "Next one!",
      silenceRatio: 0,
      sceneId: "scene-0002"
    });

  });

  it("attaches scene vision to transcript segments and preserves silent visual scenes", () => {
    const segments = attachSceneVision([{
      start: 1,
      end: 2,
      text: "A clear sentence.",
      silenceRatio: 0,
      sceneId: "scene-1"
    }], [
      {
        id: "scene-1",
        time: 0,
        visualCaption: "A person speaking outdoors.",
        visualTags: ["face", "outdoor"]
      },
      {
        id: "scene-2",
        time: 10,
        visualCaption: "A computer screen recording.",
        visualTags: ["screen-recording"]
      }
    ], 18);

    expect(segments).toEqual([
      {
        start: 1,
        end: 2,
        text: "A clear sentence.",
        silenceRatio: 0,
        sceneId: "scene-1",
        visualCaption: "A person speaking outdoors.",
        visualTags: ["face", "outdoor"]
      },
      {
        start: 10,
        end: 18,
        text: "",
        silenceRatio: 0,
        sceneId: "scene-2",
        visualCaption: "A computer screen recording.",
        visualTags: ["screen-recording"]
      }
    ]);
  });
});
