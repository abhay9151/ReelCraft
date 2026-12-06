import mongoose from "mongoose";
import { ZodError } from "zod";
import {
  realtimeEventSchema,
  timelineOperationInputSchema,
  timelineOperationFromInput,
  TimelineOperationError,
  TimelineValidationError,
  validateTimeline,
  type RealtimeEvent,
  type Timeline,
  type TimelineOperationInput
} from "@clipforge/shared";
import { Asset } from "../models/Asset.js";
import { OpLog, type OpLogRecord } from "../models/OpLog.js";
import { Project } from "../models/Project.js";
import { TimelineDoc } from "../models/TimelineDoc.js";
import { HttpError } from "./errors.js";
import { parseObjectId } from "./ids.js";

type TimelineActionResult = {
  version: number;
  timeline: Timeline;
  event: RealtimeEvent;
  canUndo: boolean;
  canRedo: boolean;
};

async function getAssetDurations(
  projectId: mongoose.Types.ObjectId,
  session: mongoose.ClientSession
): Promise<Record<string, number>> {
  const assets = await Asset.find({ projectId })
    .select("_id duration")
    .session(session)
    .lean();
  const durations: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const asset of assets) {
    if (asset.duration !== undefined) {
      durations[asset._id.toString()] = asset.duration;
    }
  }
  return durations;
}

function readOperationInputs(value: unknown): TimelineOperationInput[] {
  return timelineOperationInputSchema.array().parse(value);
}

function activeHistory(logs: OpLogRecord[]): {
  undo: OpLogRecord[];
  redo: OpLogRecord[];
} {
  const undo: OpLogRecord[] = [];
  const redo: OpLogRecord[] = [];

  for (const log of logs) {
    if (log.action === "apply") {
      undo.push(log);
      redo.length = 0;
    } else if (log.action === "undo" && log.targetVersion !== undefined) {
      const index = undo.findIndex((entry) => entry.version === log.targetVersion);
      if (index >= 0) {
        const [target] = undo.splice(index, 1);
        redo.push(target);
      }
    } else if (log.action === "redo" && log.targetVersion !== undefined) {
      const index = redo.findIndex((entry) => entry.version === log.targetVersion);
      if (index >= 0) {
        const [target] = redo.splice(index, 1);
        undo.push(target);
      }
    }
  }

  return { undo, redo };
}

function executeInputs(
  timeline: Timeline,
  inputs: TimelineOperationInput[],
  durations: Record<string, number>
): { timeline: Timeline; inverseInputs: TimelineOperationInput[] } {
  let updated = timeline;
  const inverseInputs: TimelineOperationInput[] = [];

  for (const input of inputs) {
    try {
      const operation = timelineOperationFromInput(input);
      const inverse = operation.inverse(updated);
      inverseInputs.unshift(...inverse.toInputs());
      updated = operation.apply(updated, { assetDurations: durations });
    } catch (error) {
      if (
        error instanceof ZodError ||
        error instanceof TimelineOperationError ||
        error instanceof TimelineValidationError
      ) {
        throw new HttpError(422, error.message);
      }
      throw error;
    }
  }

  return { timeline: updated, inverseInputs };
}

async function persistTimelineAction(input: {
  projectId: string;
  expectedVersion?: number;
  source: "user" | "agent";
  label: string;
  action: "apply" | "undo" | "redo";
  requestedOps?: TimelineOperationInput[];
  targetVersion?: number;
}): Promise<TimelineActionResult> {
  const objectId = parseObjectId(input.projectId);
  const session = await mongoose.startSession();
  let result: TimelineActionResult | undefined;

  try {
    await session.withTransaction(async () => {
      const timelineDoc = await TimelineDoc.findOne({ projectId: objectId })
        .session(session);
      if (!timelineDoc) {
        const projectExists = await Project.exists({ _id: objectId }).session(session);
        throw new HttpError(
          404,
          projectExists ? "Timeline not found" : "Project not found"
        );
      }

      if (
        input.expectedVersion !== undefined &&
        timelineDoc.version !== input.expectedVersion
      ) {
        throw new HttpError(409, "Timeline version conflict");
      }

      const logs = await OpLog.find({ projectId: objectId })
        .sort({ version: 1 })
        .session(session)
        .lean();
      const { undo, redo } = activeHistory(logs);
      let ops: TimelineOperationInput[];
      let inverseOps: TimelineOperationInput[] = [];
      let targetVersion = input.targetVersion;

      if (input.action === "apply") {
        ops = input.requestedOps ?? [];
        if (ops.length === 0) {
          throw new HttpError(400, "At least one operation is required");
        }
      } else if (input.action === "undo") {
        const target = undo.at(-1);
        if (!target) {
          throw new HttpError(409, "Nothing to undo");
        }
        targetVersion = target.version;
        ops = readOperationInputs(target.inverseOps);
        inverseOps = readOperationInputs(target.ops);
      } else {
        const target = redo.at(-1);
        if (!target) {
          throw new HttpError(409, "Nothing to redo");
        }
        targetVersion = target.version;
        ops = readOperationInputs(target.ops);
        inverseOps = readOperationInputs(target.inverseOps);
      }

      const durations = await getAssetDurations(objectId, session);
      const timeline = validateTimeline(timelineDoc.data, {
        assetDurations: durations
      });
      if (timeline.version !== timelineDoc.version) {
        throw new HttpError(500, "Timeline document version is inconsistent");
      }

      if (input.action === "apply") {
        const executed = executeInputs(timeline, ops, durations);
        inverseOps = executed.inverseInputs;
        timelineDoc.data = validateTimeline(
          { ...executed.timeline, version: timelineDoc.version + 1 },
          { assetDurations: durations }
        );
      } else {
        const executed = executeInputs(timeline, ops, durations);
        timelineDoc.data = validateTimeline(
          { ...executed.timeline, version: timelineDoc.version + 1 },
          { assetDurations: durations }
        );
      }

      const nextVersion = timelineDoc.version + 1;
      const update = await TimelineDoc.updateOne(
        { _id: timelineDoc._id, version: timelineDoc.version },
        { $set: { version: nextVersion, data: timelineDoc.data } },
        { session }
      );
      if (update.matchedCount !== 1) {
        throw new HttpError(409, "Timeline version conflict");
      }

      const event = realtimeEventSchema.parse({
        type: "timeline:updated",
        projectId: input.projectId,
        version: nextVersion,
        ops,
        source: input.source,
        label: input.label
      });
      await OpLog.create(
        [{
          projectId: objectId,
          version: nextVersion,
          ops,
          inverseOps,
          source: input.source,
          label: input.label,
          action: input.action,
          ...(targetVersion === undefined ? {} : { targetVersion })
        }],
        { session }
      );
      result = {
        version: nextVersion,
        timeline: timelineDoc.data,
        event,
        canUndo: input.action === "apply" || input.action === "redo"
          ? true
          : undo.length > 1,
        canRedo: input.action === "apply"
          ? false
          : input.action === "undo" || redo.length > 1
      };
    });
  } finally {
    await session.endSession();
  }

  if (!result) {
    throw new Error("Timeline update transaction completed without a result");
  }
  return result;
}

export async function getProjectTimeline(projectId: string) {
  const objectId = parseObjectId(projectId);
  const timelineDoc = await TimelineDoc.findOne({ projectId: objectId }).lean();
  if (!timelineDoc) {
    const projectExists = await Project.exists({ _id: objectId });
    throw new HttpError(
      404,
      projectExists ? "Timeline not found" : "Project not found"
    );
  }
  const logs = await OpLog.find({ projectId: objectId })
    .sort({ version: 1 })
    .lean();
  const history = activeHistory(logs);
  return {
    projectId,
    version: timelineDoc.version,
    data: timelineDoc.data,
    canUndo: history.undo.length > 0,
    canRedo: history.redo.length > 0
  };
}

export function applyProjectOperations(input: {
  projectId: string;
  baseVersion: number;
  ops: TimelineOperationInput[];
  source: "user" | "agent";
  label: string;
}) {
  return persistTimelineAction({
    ...input,
    expectedVersion: input.baseVersion,
    requestedOps: input.ops,
    action: "apply"
  });
}

export function undoProjectOperations(input: {
  projectId: string;
  baseVersion?: number;
}) {
  return persistTimelineAction({
    ...input,
    source: "user",
    label: "Undo",
    action: "undo"
  });
}

export function redoProjectOperations(input: {
  projectId: string;
  baseVersion?: number;
}) {
  return persistTimelineAction({
    ...input,
    source: "user",
    label: "Redo",
    action: "redo"
  });
}
