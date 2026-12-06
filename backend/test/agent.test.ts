import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { Timeline } from "@clipforge/shared";
import {
  buildAgentOperationTools,
  validateAgentOperations
} from "../src/api/services/agent.js";

const timeline: Timeline = {
  id: "timeline-1",
  version: 1,
  fps: 30,
  width: 1920,
  height: 1080,
  tracks: [{ id: "video-1", type: "video", clips: [] }]
};

const addClipCall = (srcOut: number) => ({
  name: "op_addClip",
  args: {
    trackId: "video-1",
    clip: {
      id: "clip-1",
      assetId: "asset-1",
      srcIn: 0,
      srcOut,
      start: 0,
      speed: 1,
      volume: 1
    }
  }
});

describe("timeline agent operations", () => {
  it("builds Gemini function declarations from the shared operation schema", () => {
    const { declarations, operationTypes } = buildAgentOperationTools();
    assert.equal(declarations.length, operationTypes.size);
    assert.ok(declarations.some((tool) => tool.name === "op_addClip"));
    assert.ok(declarations.some((tool) =>
      tool.name === "op_setAutoDuck" &&
      tool.parameters?.required?.includes("enabled")
    ));
    assert.deepEqual(operationTypes.get("op_addClip"), "addClip");
    assert.deepEqual(
      declarations.find((tool) => tool.name === "op_addClip")?.parameters?.required,
      ["trackId", "clip"]
    );
  });

  it("validates and applies proposed operations through the shared engine", () => {
    const { operationTypes } = buildAgentOperationTools();
    const operations = validateAgentOperations({
      calls: [addClipCall(5)],
      operationTypes,
      timeline,
      assetDurations: { "asset-1": 10 }
    });

    assert.deepEqual(operations, [{
      type: "addClip",
      trackId: "video-1",
      clip: {
        id: "clip-1",
        assetId: "asset-1",
        srcIn: 0,
        srcOut: 5,
        start: 0,
        speed: 1,
        volume: 1
      }
    }]);
  });

  it("rejects tool calls that exceed the referenced asset duration", () => {
    const { operationTypes } = buildAgentOperationTools();
    assert.throws(() => validateAgentOperations({
      calls: [addClipCall(12)],
      operationTypes,
      timeline,
      assetDurations: { "asset-1": 10 }
    }), /beyond asset asset-1 duration 10s/);
  });
});
