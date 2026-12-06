import { Types } from "mongoose";
import { HttpError } from "./errors.js";

export function parseObjectId(value: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(value)) {
    throw new HttpError(400, "Invalid project or resource id");
  }
  return new Types.ObjectId(value);
}
