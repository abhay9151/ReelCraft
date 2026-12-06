import { Queue, QueueEvents } from "bullmq";
import type { ConnectionOptions } from "bullmq";
import { JobMetric } from "../models/JobMetric.js";

type QueueType = "ingest" | "render";
type MetricStatus = "waiting" | "active" | "completed" | "failed";

function logMetricError(error: unknown): void {
  console.error("Failed to persist BullMQ job metrics", error);
}

function observeQueue(
  queueType: QueueType,
  queue: Queue,
  events: QueueEvents
): void {
  let eventQueue = Promise.resolve();
  const record = (jobId: string, requestedStatus: MetricStatus) => {
    eventQueue = eventQueue.then(async () => {
      const job = await queue.getJob(jobId);
      const existing = await JobMetric.findOne({ queueType, jobId })
        .select("queuedAt startedAt attemptStartedAt queueLatencyMs processingTimeMs")
        .lean();
      const queuedAt = job?.timestamp
        ? new Date(job.timestamp)
        : existing?.queuedAt ?? new Date();
      let status = requestedStatus;

      if (requestedStatus === "failed" && job) {
        const maximumAttempts = job.opts.attempts ?? 1;
        if (job.attemptsMade < maximumAttempts) {
          status = "waiting";
        }
      }

      const currentAttemptStart = requestedStatus === "active" && job?.processedOn
        ? new Date(job.processedOn)
        : existing?.attemptStartedAt ?? existing?.startedAt;
      const startedAt = existing?.startedAt ?? currentAttemptStart;
      const finishedAt = requestedStatus === "completed" || status === "failed"
        ? (job?.finishedOn ? new Date(job.finishedOn) : new Date())
        : undefined;
      const queueLatencyMs = existing?.queueLatencyMs ??
        (startedAt ? Math.max(0, startedAt.getTime() - queuedAt.getTime()) : undefined);
      const attemptFinishedAt = requestedStatus === "failed" || requestedStatus === "completed"
        ? (job?.finishedOn ? new Date(job.finishedOn) : new Date())
        : undefined;
      const attemptDurationMs = attemptFinishedAt && currentAttemptStart
        ? Math.max(0, attemptFinishedAt.getTime() - currentAttemptStart.getTime())
        : 0;
      const processingTimeMs = requestedStatus === "failed" || requestedStatus === "completed"
        ? (existing?.processingTimeMs ?? 0) + attemptDurationMs
        : existing?.processingTimeMs;
      const fields: Record<string, unknown> = {
        status,
        queuedAt,
        attemptsMade: job?.attemptsMade ?? 0
      };
      if (startedAt) fields.startedAt = startedAt;
      if (requestedStatus === "active" && currentAttemptStart) {
        fields.attemptStartedAt = currentAttemptStart;
      }
      if (finishedAt) fields.finishedAt = finishedAt;
      if (queueLatencyMs !== undefined) fields.queueLatencyMs = queueLatencyMs;
      if (processingTimeMs !== undefined) fields.processingTimeMs = processingTimeMs;

      await JobMetric.updateOne(
        { queueType, jobId },
        {
          $set: fields,
          ...(
            requestedStatus === "completed" || requestedStatus === "failed"
              ? { $unset: { attemptStartedAt: 1 } }
              : {}
          ),
          $setOnInsert: { queueType, jobId }
        },
        { upsert: true }
      );
    }).catch(logMetricError);
  };

  events.on("waiting", ({ jobId }) => record(jobId, "waiting"));
  events.on("active", ({ jobId }) => record(jobId, "active"));
  events.on("completed", ({ jobId }) => record(jobId, "completed"));
  events.on("failed", ({ jobId }) => record(jobId, "failed"));
  events.on("error", logMetricError);
}

export async function startQueueMetrics(
  connection: ConnectionOptions,
  ingestQueue: Queue,
  renderQueue: Queue
): Promise<{ close: () => Promise<void> }> {
  const ingestEvents = new QueueEvents("ingest", { connection });
  const renderEvents = new QueueEvents("render", { connection });
  observeQueue("ingest", ingestQueue, ingestEvents);
  observeQueue("render", renderQueue, renderEvents);
  await Promise.all([
    ingestEvents.waitUntilReady(),
    renderEvents.waitUntilReady()
  ]);
  return {
    close: async () => {
      await Promise.all([ingestEvents.close(), renderEvents.close()]);
    }
  };
}
