import { JobMetric } from "../models/JobMetric.js";

export type MetricsRange = "24h" | "7d" | "30d";
type QueueType = "ingest" | "render";
export type MetricRecord = {
  queueType: QueueType;
  status: "waiting" | "active" | "completed" | "failed";
  queueLatencyMs?: number;
  processingTimeMs?: number;
};

function percentile(values: number[], fraction: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return Math.round(sorted[Math.ceil(sorted.length * fraction) - 1]!);
}

function latencySummary(values: number[]) {
  return {
    p50: percentile(values, 0.5),
    p95: percentile(values, 0.95),
    samples: values.length
  };
}

export function summarizeJobMetrics(records: MetricRecord[]) {
  return (["ingest", "render"] as const).map((queueType) => {
    const jobs = records.filter((record) => record.queueType === queueType);
    const counts = {
      waiting: jobs.filter((job) => job.status === "waiting").length,
      active: jobs.filter((job) => job.status === "active").length,
      completed: jobs.filter((job) => job.status === "completed").length,
      failed: jobs.filter((job) => job.status === "failed").length
    };
    return {
      type: queueType,
      counts,
      queueLatencyMs: latencySummary(jobs.flatMap((job) =>
        job.queueLatencyMs === undefined ? [] : [job.queueLatencyMs]
      )),
      processingTimeMs: latencySummary(jobs.flatMap((job) =>
        (job.status !== "completed" && job.status !== "failed") ||
          job.processingTimeMs === undefined
          ? []
          : [job.processingTimeMs]
      ))
    };
  });
}

export async function getJobMetrics(range: MetricsRange) {
  const durationMs = {
    "24h": 24 * 60 * 60 * 1000,
    "7d": 7 * 24 * 60 * 60 * 1000,
    "30d": 30 * 24 * 60 * 60 * 1000
  }[range];
  const since = new Date(Date.now() - durationMs);
  const records = await JobMetric.find({ queuedAt: { $gte: since } })
    .select("queueType status queueLatencyMs processingTimeMs")
    .lean<MetricRecord[]>();

  return {
    range,
    since: since.toISOString(),
    generatedAt: new Date().toISOString(),
    jobTypes: summarizeJobMetrics(records)
  };
}
