import { WebSocket, type WebSocketServer } from "ws";
import { z } from "zod";
import type { RealtimeEvent } from "@clipforge/shared";
import type { IncomingMessage } from "node:http";
import jwt from "jsonwebtoken";
import { Types } from "mongoose";
import { Project } from "../models/Project.js";

const clientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("join"), projectId: z.string().min(1) }),
  z.object({ type: z.literal("leave"), projectId: z.string().min(1) })
]);

export class WebSocketHub {
  private readonly rooms = new Map<string, Set<WebSocket>>();
  private readonly socketRooms = new Map<WebSocket, Set<string>>();
  private readonly socketUsers = new Map<WebSocket, Types.ObjectId>();

  constructor(server: WebSocketServer) {
    server.on("connection", (socket, request) => this.handleConnection(socket, request));
  }

  broadcast(event: RealtimeEvent): void {
    const message = JSON.stringify(event);
    for (const socket of this.rooms.get(event.projectId) ?? []) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(message);
      }
    }
  }

  private handleConnection(socket: WebSocket, request: IncomingMessage): void {
    const cookieHeader = request.headers.cookie ?? "";
    const tokenPart = cookieHeader
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith("clipforge_token="));
    const token = tokenPart?.slice("clipforge_token=".length);
    const secret = process.env.JWT_SECRET?.trim();
    if (!token || !secret) {
      socket.close(1008, "Authentication required");
      return;
    }
    try {
      const payload = jwt.verify(token, secret);
      if (typeof payload !== "object" || typeof payload.sub !== "string") {
        socket.close(1008, "Authentication required");
        return;
      }
      this.socketUsers.set(socket, new Types.ObjectId(payload.sub));
    } catch {
      socket.close(1008, "Authentication required");
      return;
    }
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
        void this.join(socket, parsedMessage.data.projectId);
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

  private async join(socket: WebSocket, projectId: string): Promise<void> {
    if (!Types.ObjectId.isValid(projectId)) {
      this.sendError(socket, "Project not found");
      return;
    }
    const ownerId = this.socketUsers.get(socket);
    if (!ownerId) {
      this.sendError(socket, "Authentication required");
      return;
    }
    const project = await Project.findOne({
      _id: new Types.ObjectId(projectId),
      ownerId
    }).lean();
    if (!project) {
      this.sendError(socket, "Project not found");
      return;
    }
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
    this.socketUsers.delete(socket);
  }

  private sendError(socket: WebSocket, message: string): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "error", message }));
    }
  }
}
