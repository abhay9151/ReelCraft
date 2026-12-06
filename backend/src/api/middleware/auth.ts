import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { Types } from "mongoose";
import { User, type UserRecord } from "../models/User.js";
import { HttpError } from "../services/errors.js";
import { Project } from "../models/Project.js";

declare global {
  namespace Express {
    interface Request {
      user?: UserRecord;
    }
  }
}

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error("JWT_SECRET is required");
  }
  return secret;
}

export async function requireAuth(
  request: Request,
  _response: Response,
  next: NextFunction
) {
  try {
    const token = request.cookies?.clipforge_token as string | undefined;
    if (!token) {
      throw new HttpError(401, "Authentication required");
    }
    const payload = jwt.verify(token, getJwtSecret());
    if (typeof payload !== "object" || typeof payload.sub !== "string") {
      throw new HttpError(401, "Authentication required");
    }
    if (!Types.ObjectId.isValid(payload.sub)) {
      throw new HttpError(401, "Authentication required");
    }
    const user = await User.findById(payload.sub).lean();
    if (!user) {
      throw new HttpError(401, "Authentication required");
    }
    request.user = user;
    next();
  } catch (error) {
    if (error instanceof HttpError) {
      next(error);
      return;
    }
    next(new HttpError(401, "Authentication required"));
  }
}

export function signAuthToken(userId: string): string {
  return jwt.sign({}, getJwtSecret(), {
    subject: userId,
    expiresIn: "7d"
  });
}

export function authCookieOptions(): {
  httpOnly: true;
  sameSite: "lax" | "none";
  secure: boolean;
  maxAge: number;
  path: "/";
} {
  const production = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    sameSite: production ? "none" : "lax",
    secure: production,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: "/"
  };
}

export async function requireProjectOwner(
  request: Request,
  _response: Response,
  next: NextFunction
) {
  const match = request.originalUrl.match(/^\/projects\/([a-f\d]{24})(?:\/|$)/i);
  if (!match) {
    next();
    return;
  }
  try {
    const project = await Project.findOne({
      _id: new Types.ObjectId(match[1]),
      ownerId: request.user!._id
    }).lean();
    if (!project) {
      throw new HttpError(404, "Project not found");
    }
    next();
  } catch (error) {
    next(error instanceof HttpError ? error : new HttpError(404, "Project not found"));
  }
}
