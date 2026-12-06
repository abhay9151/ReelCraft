import { Redis } from "ioredis";
import {
  realtimeChannel,
  realtimeEventSchema,
  type RealtimeEvent
} from "@clipforge/shared";
import { Asset } from "../models/Asset.js";
import { RenderJob } from "../models/RenderJob.js";
import { WebSocketHub } from "./WebSocketHub.js";
import { parseObjectId } from "../services/ids.js";

export class RedisEventBus {
  private readonly publisher: Redis;
  private readonly subscriber: Redis;
  private messageQueue: Promise<void> = Promise.resolve();

  constructor(
    redisUrl: string,
    private readonly hub: WebSocketHub
  ) {
    this.publisher = new Redis(redisUrl);
    this.subscriber = new Redis(redisUrl);

    this.publisher.on("error", (error) => {
      console.error("Redis event publisher error", error);
    });
    this.subscriber.on("error", (error) => {
      console.error("Redis event subscriber error", error);
    });
  }

  async start(): Promise<void> {
    this.subscriber.on("message", (channel, payload) => {
      if (channel !== realtimeChannel) {
        return;
      }
      this.messageQueue = this.messageQueue
        .then(() => this.handleMessage(payload))
        .catch((error: unknown) => {
          console.error("Failed to handle Redis event", error);
        });
    });
    await this.subscriber.subscribe(realtimeChannel);
  }

  async publish(event: RealtimeEvent): Promise<void> {
    const validatedEvent = realtimeEventSchema.parse(event);
    await this.publisher.publish(realtimeChannel, JSON.stringify(validatedEvent));
  }

  async close(): Promise<void> {
    await Promise.all([this.publisher.quit(), this.subscriber.quit()]);
  }

  private async handleMessage(payload: string): Promise<void> {
    let decoded: unknown;
    try {
      decoded = JSON.parse(payload) as unknown;
    } catch (error) {
      console.error("Ignoring malformed Redis event JSON", error);
      return;
    }

    const parsedEvent = realtimeEventSchema.safeParse(decoded);
    if (!parsedEvent.success) {
      console.error("Ignoring invalid Redis event", parsedEvent.error.flatten());
      return;
    }

    const event = parsedEvent.data;
    if (event.type === "asset:progress") {
      await Asset.updateOne(
        {
          _id: parseObjectId(event.assetId),
          projectId: parseObjectId(event.projectId)
        },
        {
          $set: {
            progress: event.progress,
            status: event.status,
            ...(event.error === undefined ? {} : { error: event.error })
          },
          ...(event.error === undefined ? { $unset: { error: 1 } } : {})
        }
      );
    } else if (event.type === "asset:processed") {
      await Asset.updateOne(
        {
          _id: parseObjectId(event.assetId),
          projectId: parseObjectId(event.projectId)
        },
        {
          $set: {
            duration: event.duration,
            hasAudio: event.hasAudio,
            proxyUrl: event.proxyUrl,
            transcript: event.transcript,
            words: event.words,
            silences: event.silences,
            segments: event.segments,
            scenes: event.scenes,
            progress: 100,
            status: "ready"
          },
          $unset: { error: 1 }
        }
      );
      this.hub.broadcast({
        type: "asset:progress",
        projectId: event.projectId,
        assetId: event.assetId,
        progress: 100,
        status: "ready"
      });
      return;
    } else if (event.type === "render:progress") {
      await RenderJob.updateOne(
        {
          _id: parseObjectId(event.renderJobId),
          projectId: parseObjectId(event.projectId)
        },
        {
          $set: {
            progress: event.progress,
            status: event.status,
            ...(event.downloadUrl === undefined ? {} : { outputUrl: event.downloadUrl }),
            ...(event.error === undefined ? {} : { error: event.error })
          },
          ...(event.error === undefined ? { $unset: { error: 1 } } : {})
        }
      );
    }

    this.hub.broadcast(event);
  }
}
