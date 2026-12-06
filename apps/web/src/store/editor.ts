import { create } from "zustand";
import {
  History,
  type Timeline,
  type TimelineOperation,
  type TimelineValidationContext
} from "@clipforge/shared";

type EditorState = {
  timeline: Timeline;
  canUndo: boolean;
  canRedo: boolean;
  installTimeline: (
    timeline: Timeline,
    context?: TimelineValidationContext
  ) => void;
  setValidationContext: (context: TimelineValidationContext) => void;
  applyOperations: (
    operations: TimelineOperation[],
    metadata: { source: string; label: string }
  ) => Timeline;
  undo: () => Timeline | undefined;
  redo: () => Timeline | undefined;
};

const emptyTimeline: Timeline = {
  id: "untitled",
  version: 1,
  fps: 30,
  width: 1920,
  height: 1080,
  tracks: []
};

let history = new History(emptyTimeline);

function versioned(timeline: Timeline, version: number): Timeline {
  return { ...timeline, version };
}

export const useEditorStore = create<EditorState>((set, get) => ({
  timeline: emptyTimeline,
  canUndo: false,
  canRedo: false,
  installTimeline: (timeline, context) => {
    history = new History(timeline, context);
    set({
      timeline: history.timeline,
      canUndo: history.canUndo,
      canRedo: history.canRedo
    });
  },
  setValidationContext: (context) => {
    history.setValidationContext(context);
  },
  applyOperations: (operations, metadata) => {
    const next = history.applyBatch(operations, metadata);
    const timeline = versioned(next, get().timeline.version + 1);
    set({ timeline, canUndo: history.canUndo, canRedo: history.canRedo });
    return timeline;
  },
  undo: () => {
    if (!history.canUndo) {
      return undefined;
    }
    const timeline = versioned(history.undo(), get().timeline.version + 1);
    set({ timeline, canUndo: history.canUndo, canRedo: history.canRedo });
    return timeline;
  },
  redo: () => {
    if (!history.canRedo) {
      return undefined;
    }
    const timeline = versioned(history.redo(), get().timeline.version + 1);
    set({ timeline, canUndo: history.canUndo, canRedo: history.canRedo });
    return timeline;
  }
}));
