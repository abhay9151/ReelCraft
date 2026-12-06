import { config } from "dotenv";
import { resolve } from "node:path";
import { Worker, type ConnectionOptions } from "bullmq";
import { Redis } from "ioredis";
import {
  ingestJobDataSchema,
  realtimeChannel,
  realtimeEventSchema,
  renderJobDataSchema
} from "@clipforge/shared";
import { closeWorkerObjectStorage, processIngestJob } from "./ingest.js";
import { processRenderJob } from "./render.js";

config({ path: resolve(process.cwd(), ".env") });
config({ path: resolve(process.cwd(), "../.env") });
config({ path: resolve(process.cwd(), "../../.env") });

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) {
  throw new Error("REDIS_URL is required");
}

const redis = new URL(redisUrl);
const connection: ConnectionOptions = {
  host: redis.hostname,
  port: Number(redis.port || 6379),
  ...(redis.username ? { username: decodeURIComponent(redis.username) } : {}),
  ...(redis.password ? { password: decodeURIComponent(redis.password) } : {}),
  maxRetriesPerRequest: null,
  ...(redis.protocol === "rediss:" ? { tls: {} } : {})
};
const progressPublisher = new Redis(redisUrl);

progressPublisher.on("error", (error) => {
  console.error("Redis progress publisher error", error);
});

async function publishEvent(event: unknown): Promise<void> {
  const parsedEvent = realtimeEventSchema.safeParse(event);
  if (!parsedEvent.success) {
    throw new Error(
      `Invalid worker realtime event: ${JSON.stringify(parsedEvent.error.flatten())}`
    );
  }
  await progressPublisher.publish(realtimeChannel, JSON.stringify(parsedEvent.data));
}

const ingestWorker = new Worker(
  "ingest",
  async (job) => {
    const data = ingestJobDataSchema.parse(job.data);
    console.log(`Ingest job ${job.id}: project ${data.projectId}`);
    return processIngestJob(job, publishEvent);
  },
  { connection }
);

const renderWorker = new Worker(
  "render",
  async (job) => {
    const data = renderJobDataSchema.parse(job.data);
    console.log(`Render job ${job.id}: project ${data.projectId}`);
    return processRenderJob(job, publishEvent);
  },
  { connection }
);

for (const worker of [ingestWorker, renderWorker]) {
  worker.on("failed", (job, error) => {
    console.error(`Job ${job?.id ?? "unknown"} failed:`, error);
  });
}

ingestWorker.on("failed", (job, error) => {
  if (!job) {
    return;
  }
  const maximumAttempts = job.opts.attempts ?? 1;
  if (job.attemptsMade < maximumAttempts) {
    return;
  }
  const data = ingestJobDataSchema.safeParse(job.data);
  if (data.success && data.data.assetId) {
    void publishEvent({
      type: "asset:progress",
      projectId: data.data.projectId,
      assetId: data.data.assetId,
      progress: 0,
      status: "failed",
      error: error.message
    }).catch((publishError: unknown) => {
      console.error("Failed to publish terminal ingest failure", publishError);
    });
  }
});

renderWorker.on("failed", (job, error) => {
  if (!job) {
    return;
  }
  const data = renderJobDataSchema.safeParse(job.data);
  if (data.success && data.data.renderJobId) {
    void publishEvent({
      type: "render:progress",
      projectId: data.data.projectId,
      renderJobId: data.data.renderJobId,
      progress: typeof job.progress === "number" ? Math.min(job.progress, 99) : 0,
      status: "failed",
      error: error.message
    }).catch((publishError: unknown) => {
      console.error("Failed to publish render failure", publishError);
    });
  }
});

console.log("ReelCraft workers listening for ingest and render jobs");

async function shutdown() {
  await Promise.all([
    ingestWorker.close(),
    renderWorker.close(),
    progressPublisher.quit()
  ]);
  closeWorkerObjectStorage();
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
