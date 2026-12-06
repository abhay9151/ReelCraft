import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { summarizeJobMetrics } from "../src/api/services/metrics.js";

describe("job metrics summaries", () => {
  it("reports queue p50/p95, render duration, and lifecycle counts by job type", () => {
    const result = summarizeJobMetrics([
      { queueType: "ingest", status: "completed", queueLatencyMs: 100 },
      { queueType: "ingest", status: "completed", queueLatencyMs: 200 },
      { queueType: "ingest", status: "failed", queueLatencyMs: 300 },
      { queueType: "ingest", status: "waiting", processingTimeMs: 2_000 },
      { queueType: "render", status: "completed", queueLatencyMs: 500, processingTimeMs: 8_000 },
      { queueType: "render", status: "completed", queueLatencyMs: 900, processingTimeMs: 16_000 }
    ]);

    assert.deepEqual(result[0], {
      type: "ingest",
      counts: { waiting: 1, active: 0, completed: 2, failed: 1 },
      queueLatencyMs: { p50: 200, p95: 300, samples: 3 },
      processingTimeMs: { p50: null, p95: null, samples: 0 }
    });
    assert.deepEqual(result[1], {
      type: "render",
      counts: { waiting: 0, active: 0, completed: 2, failed: 0 },
      queueLatencyMs: { p50: 500, p95: 900, samples: 2 },
      processingTimeMs: { p50: 8_000, p95: 16_000, samples: 2 }
    });
  });
});
