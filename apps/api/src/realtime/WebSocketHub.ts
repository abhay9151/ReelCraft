import { WebSocket, type WebSocketServer } from "ws";
import { z } from "zod";
import type { RealtimeEvent } from "@clipforge/shared";

const clientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("join"), projectId: z.string().min(1) }),
  z.object({ type: z.literal("leave"), projectId: z.string().min(1) })
]);

export class WebSocketHub {
  private readonly rooms = new Map<string, Set<WebSocket>>();
  private readonly socketRooms = new Map<WebSocket, Set<string>>();

  constructor(server: WebSocketServer) {
    server.on("connection", (socket) => this.handleConnection(socket));
  }

  broadcast(event: RealtimeEvent): void {
    const message = JSON.stringify(event);
    for (const socket of this.rooms.get(event.projectId) ?? []) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(message);
      }
    }
  }

  private handleConnection(socket: WebSocket): void {
    this.socketRooms.set(socket, new Set());
    socket.on("message", (raw) => {
      const parsedJson = this.parseMessage(raw.toString());
      if (!parsedJson.success) {
        this.sendError(socket, parsedJson.error);
        return;
      }

      const parsedMessage = clientMessageSchema.safeParse(parsedJson.data);
      if (!parsedMessage.success) {
        this.sendError(socket, parsedMessage.error.message);
        return;
      }

      if (parsedMessage.data.type === "join") {
        this.join(socket, parsedMessage.data.projectId);
      } else {
        this.leave(socket, parsedMessage.data.projectId);
      }
    });
    socket.on("close", () => this.removeSocket(socket));
    socket.on("error", (error) => {
      console.error("WebSocket client error", error);
      this.removeSocket(socket);
    });
    socket.send(JSON.stringify({ type: "connected" }));
  }

  private parseMessage(raw: string):
    | { success: true; data: unknown }
    | { success: false; error: string } {
    try {
      return { success: true, data: JSON.parse(raw) as unknown };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid JSON";
      return { success: false, error: message };
    }
  }

  private join(socket: WebSocket, projectId: string): void {
    const room = this.rooms.get(projectId) ?? new Set<WebSocket>();
    room.add(socket);
    this.rooms.set(projectId, room);
    this.socketRooms.get(socket)?.add(projectId);
  }

  private leave(socket: WebSocket, projectId: string): void {
    this.rooms.get(projectId)?.delete(socket);
    if (this.rooms.get(projectId)?.size === 0) {
      this.rooms.delete(projectId);
    }
    this.socketRooms.get(socket)?.delete(projectId);
  }

  private removeSocket(socket: WebSocket): void {
    for (const projectId of this.socketRooms.get(socket) ?? []) {
      this.rooms.get(projectId)?.delete(socket);
      if (this.rooms.get(projectId)?.size === 0) {
        this.rooms.delete(projectId);
      }
    }
    this.socketRooms.delete(socket);
  }

  private sendError(socket: WebSocket, message: string): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "error", message }));
    }
  }
}
