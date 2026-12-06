import type { Request } from "express";
import { HttpError } from "../services/errors.js";

export function routeParam(request: Request, name: string): string {
  const value = request.params[name];
  if (typeof value !== "string") {
    throw new HttpError(400, `Invalid route parameter: ${name}`);
  }
  return value;
}
