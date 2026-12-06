import type { Timeline, TimelineValidationContext } from "./timeline.js";
import { validateTimeline } from "./timeline.js";
import type { TimelineOperation } from "./operations.js";

export type HistoryOptions = TimelineValidationContext;

export type HistoryEntry = {
  source: string;
  label: string;
};

type HistoryStep = {
  metadata: HistoryEntry;
  operations: TimelineOperation[];
  inverses: TimelineOperation[];
};

export class History {
  private currentTimeline: Timeline;
  private validationContext: TimelineValidationContext;
  private undoStack: HistoryStep[] = [];
  private redoStack: HistoryStep[] = [];

  constructor(timeline: Timeline, options: HistoryOptions = {}) {
    this.validationContext = options;
    this.currentTimeline = validateTimeline(timeline, this.validationContext);
  }

  get timeline(): Timeline {
    return this.currentTimeline;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  setValidationContext(context: TimelineValidationContext): void {
    validateTimeline(this.currentTimeline, context);
    this.validationContext = context;
  }

  apply(operation: TimelineOperation): Timeline {
    return this.applyBatch([operation], {
      source: "user",
      label: operation.type
    });
  }

  applyBatch(
    operations: TimelineOperation[],
    metadata: HistoryEntry
  ): Timeline {
    if (operations.length === 0) {
      return this.currentTimeline;
    }

    let nextTimeline = this.currentTimeline;
    const inverses: TimelineOperation[] = [];

    for (const operation of operations) {
      inverses.push(operation.inverse(nextTimeline));
      nextTimeline = operation.apply(nextTimeline, this.validationContext);
    }

    this.currentTimeline = nextTimeline;
    this.undoStack.push({
      metadata,
      operations: [...operations],
      inverses
    });
    this.redoStack = [];
    return this.currentTimeline;
  }

  undo(): Timeline {
    const step = this.undoStack[this.undoStack.length - 1];
    if (!step) {
      return this.currentTimeline;
    }

    let nextTimeline = this.currentTimeline;
    for (const inverse of [...step.inverses].reverse()) {
      nextTimeline = inverse.apply(nextTimeline, this.validationContext);
    }

    this.currentTimeline = nextTimeline;
    this.undoStack.pop();
    this.redoStack.push(step);
    return this.currentTimeline;
  }

  redo(): Timeline {
    const step = this.redoStack[this.redoStack.length - 1];
    if (!step) {
      return this.currentTimeline;
    }

    let nextTimeline = this.currentTimeline;
    for (const operation of step.operations) {
      nextTimeline = operation.apply(nextTimeline, this.validationContext);
    }

    this.currentTimeline = nextTimeline;
    this.redoStack.pop();
    this.undoStack.push(step);
    return this.currentTimeline;
  }
}
