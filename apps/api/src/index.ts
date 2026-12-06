import { config } from "dotenv";
import express, { type ErrorRequestHandler } from "express";
import { createServer } from "node:http";
import { resolve } from "node:path";
import mongoose from "mongoose";
import { Queue } from "bullmq";
import { WebSocketServer } from "ws";
import { ZodError } from "zod";
import { createAgentRouter } from "./controllers/agent.js";
import { createAssetsRouter } from "./controllers/assets.js";
import { createStockRouter } from "./controllers/stock.js";
import { shortsRouter } from "./controllers/shorts.js";
import { createJobsRouter } from "./controllers/jobs.js";
import { metricsRouter } from "./controllers/metrics.js";
import { projectsRouter } from "./controllers/projects.js";
import { createTimelineRouter } from "./controllers/timeline.js";
import { createUploadsRouter } from "./controllers/uploads.js";
import { HttpError } from "./services/errors.js";
import { closeObjectStorage } from "./services/objectStorage.js";
import { RedisEventBus } from "./realtime/RedisEventBus.js";
import { WebSocketHub } from "./realtime/WebSocketHub.js";
import { startQueueMetrics } from "./services/queueMetrics.js";

config({ path: resolve(process.cwd(), ".env") });
config({ path: resolve(process.cwd(), "../../.env") });

const port = Number(process.env.API_PORT ?? 3000);
const mongoUri = process.env.MONGODB_URI;
const redisUrl = process.env.REDIS_URL;

if (!mongoUri) {
  throw new Error("MONGODB_URI is required");
}
if (!redisUrl) {
  throw new Error("REDIS_URL is required");
}

const redis = new URL(redisUrl);
const connection = {
  host: redis.hostname,
  port: Number(redis.port || 6379),
  ...(redis.username ? { username: decodeURIComponent(redis.username) } : {}),
  ...(redis.password ? { password: decodeURIComponent(redis.password) } : {}),
  maxRetriesPerRequest: null as null,
  ...(redis.protocol === "rediss:" ? { tls: {} } : {})
};

const ingestQueue = new Queue("ingest", {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 2_000 }
  }
});
const renderQueue = new Queue("render", {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 2_000 }
  }
});
const app = express();
const httpServer = createServer(app);
const websocketServer = new WebSocketServer({ server: httpServer });
const websocketHub = new WebSocketHub(websocketServer);
const eventBus = new RedisEventBus(redisUrl, websocketHub);

const webOrigins = (process.env.WEB_ORIGIN ?? "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use((request, response, next) => {
  const origin = request.get("origin");
  if (origin && !webOrigins.includes(origin)) {
    next(new HttpError(403, "Origin is not allowed"));
    return;
  }
  if (origin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    response.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  }
  if (request.method === "OPTIONS") {
    response.sendStatus(204);
    return;
  }
  next();
});
app.use(express.json({ limit: "10mb" }));
app.get("/health", (_request, response) => {
  response.json({ status: "ok" });
});
app.use("/projects", projectsRouter);
app.use("/projects", createAgentRouter(ingestQueue, (event) => eventBus.publish(event)));
app.use("/projects", createAssetsRouter(ingestQueue, (event) => eventBus.publish(event)));
app.use("/projects", createStockRouter(ingestQueue, (event) => eventBus.publish(event)));
app.use("/projects", shortsRouter);
app.use("/projects", createTimelineRouter((event) => eventBus.publish(event)));
app.use(
  "/api/jobs",
  createJobsRouter(
    ingestQueue,
    renderQueue,
    (event) => eventBus.publish(event)
  )
);
app.use("/api/metrics", metricsRouter);
app.use(
  "/uploads",
  createUploadsRouter(ingestQueue, (event) => eventBus.publish(event))
);

app.use((_request, _response, next) => {
  next(new HttpError(404, "Route not found"));
});

const errorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) {
    next(error);
    return;
  }

  if (error instanceof ZodError) {
    response.status(400).json({ error: error.flatten() });
    return;
  }
  if (
    error instanceof SyntaxError &&
    typeof error === "object" &&
    "status" in error &&
    error.status === 400
  ) {
    response.status(400).json({ error: "Malformed JSON request body" });
    return;
  }
  if (error instanceof HttpError) {
    response.status(error.statusCode).json({ error: error.message });
    return;
  }
  if (error instanceof mongoose.Error.ValidationError) {
    response.status(400).json({ error: error.message });
    return;
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  ) {
    response.status(409).json({ error: "Resource already exists" });
    return;
  }

  console.error("Unhandled API error", error);
  response.status(500).json({ error: "Internal server error" });
};
app.use(errorHandler);

await mongoose.connect(mongoUri);
try {
  await eventBus.start();
} catch (error) {
  console.error("Redis event bus unavailable; realtime updates will be retried when Redis reconnects", error);
}
let queueMetrics: Awaited<ReturnType<typeof startQueueMetrics>>;
try {
  queueMetrics = await startQueueMetrics(connection, ingestQueue, renderQueue);
} catch (error) {
  console.error("Redis queue metrics unavailable", error);
  queueMetrics = { close: async () => undefined };
}

httpServer.listen(port, () => {
  console.log(`Clipforge API listening on http://localhost:${port}`);
});

async function shutdown(): Promise<void> {
  websocketServer.close();
  await new Promise<void>((resolve, reject) => {
    httpServer.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
  await Promise.all([
    ingestQueue.close(),
    renderQueue.close(),
    eventBus.close(),
    queueMetrics.close(),
    mongoose.disconnect()
  ]);
  closeObjectStorage();
}

process.once("SIGINT", () => {
  void shutdown().catch((error: unknown) => {
    console.error("API shutdown failed", error);
    process.exitCode = 1;
  });
});
process.once("SIGTERM", () => {
  void shutdown().catch((error: unknown) => {
    console.error("API shutdown failed", error);
    process.exitCode = 1;
  });
});
