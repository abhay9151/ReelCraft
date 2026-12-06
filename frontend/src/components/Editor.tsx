import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AudioLines,
  CircleAlert,
  Check,
  ChevronDown,
  ChevronLeft,
  Clapperboard,
  FileVideo2,
  Maximize2,
  MessageCircle,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Redo2,
  Search,
  Send,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Undo2,
  Volume2,
  Wand2,
  CircleHelp
} from "lucide-react";
import { Button } from "./ui/button";
import type { MockProject } from "../data/mock";
import {
  addTrack,
  setCropX,
  setAutoDuck,
  updateCaption,
  type Timeline,
  type TimelineClip,
  type TimelineOperation,
  type TimelineOperationInput,
  type TimelineTrack,
  type RenderFormat,
  type RenderResolution
} from "@clipforge/shared";
import { ApiError, apiRequest, connectProjectRealtime } from "../lib/api";
import { useEditorStore } from "../store/editor";
import { PreviewPlayer } from "./PreviewPlayer";
import { TimelineEditor, type TimelineMedia } from "./TimelineEditor";
import { Uploader } from "./Uploader";
import { ShortsPanel } from "./ShortsPanel";
import { Group, Panel, Separator } from "react-resizable-panels";

type EditorProps = {
  project: MockProject;
  onBack: () => void;
  onOpenProject: (project: MockProject) => void;
  onToast: (message: string) => void;
};

type ApiAsset = {
  _id: string;
  originalFileName?: string;
  contentType?: string;
  duration?: number;
  proxyUrl?: string;
  sourceType?: "upload" | "stock" | "music";
  status: "uploading" | "queued" | "processing" | "ready" | "failed";
  progress: number;
  error?: string;
  scenes?: Array<{ thumbnailUrl: string }>;
};

type OpenverseImage = {
  id: string;
  title: string;
  thumbnailUrl: string;
  imageUrl: string;
  creator: string | null;
  creatorUrl: string | null;
  license: string | null;
  licenseUrl: string | null;
  sourceUrl: string | null;
  source: string | null;
  width: number | null;
  height: number | null;
};

type TimelineResponse = {
  projectId: string;
  version: number;
  data: Timeline;
  canUndo?: boolean;
  canRedo?: boolean;
};

type PendingCommand =
  | { kind: "operations"; operations: TimelineOperation[]; label: string; retries: number }
  | { kind: "undo" | "redo"; optimistic: boolean; retries: number };

type RenderStatus = "queued" | "processing" | "completed" | "failed";

type RenderJobState = {
  renderJobId: string;
  status: RenderStatus;
  progress: number;
  downloadUrl?: string;
  error?: string;
};

type RenderJobResponse = {
  renderJobId: string;
  status: RenderStatus;
  progress: number;
  downloadUrl?: string;
  error?: string;
};

type ChatMessage = {
  id: number;
  role: "assistant" | "user";
  text: string;
  undoVersion?: number;
  undone?: boolean;
};

type AgentStep = "analyzing" | "planning" | "editing";

type AgentResponse = TimelineResponse & {
  plan: string;
  label: string;
  ops: TimelineOperationInput[];
};

const initialMedia: TimelineMedia[] = [
  {
    id: "clip-1",
    assetId: "clip-1",
    name: "coastline_sunrise.mp4",
    kind: "video",
    duration: "00:24",
    durationSeconds: 24,
    cover: "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=500&q=80",
    status: "ready",
    progress: 100
  },
  {
    id: "clip-2",
    assetId: "clip-2",
    name: "waves_closeup.mp4",
    kind: "video",
    duration: "00:18",
    durationSeconds: 18,
    cover: "https://images.unsplash.com/photo-1500375592092-40eb2168fd21?auto=format&fit=crop&w=500&q=80",
    status: "ready",
    progress: 100
  },
  {
    id: "clip-3",
    assetId: "clip-3",
    name: "morning_ambience.wav",
    kind: "audio",
    duration: "01:42",
    durationSeconds: 102,
    cover: "",
    status: "ready",
    progress: 100
  },
  {
    id: "clip-4",
    assetId: "clip-4",
    name: "drone_pass_03.mp4",
    kind: "video",
    duration: "00:32",
    durationSeconds: 32,
    cover: "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=500&q=80",
    status: "processing",
    progress: 62
  }
];

const starterMessages: ChatMessage[] = [
  {
    id: 1,
    role: "assistant",
    text: "Hey Alex! I’ve looked through your footage. What story are we telling today?"
  }
];

function durationLabel(duration: number) {
  const seconds = Math.max(0, Math.floor(duration));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function formatTimecode(time: number) {
  const seconds = Math.max(0, Math.floor(time));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function mediaFromAssets(assets: ApiAsset[]): TimelineMedia[] {
  return assets.map((asset) => {
    const kind = asset.contentType?.startsWith("audio/") ? "audio" : "video";
    return {
      id: asset._id,
      assetId: asset._id,
      ...(asset.sourceType ? { sourceType: asset.sourceType } : {}),
      name: asset.originalFileName ?? "Untitled media",
      kind,
      duration: asset.duration ? durationLabel(asset.duration) : "Processing",
      ...(asset.duration && asset.duration > 0 ? { durationSeconds: asset.duration } : {}),
      cover: asset.scenes?.[0]?.thumbnailUrl ?? "",
      ...(asset.proxyUrl ? { proxyUrl: asset.proxyUrl } : {}),
      status: asset.status === "ready"
        ? "ready"
        : asset.status === "failed"
          ? "failed"
          : "processing",
      ...(asset.error ? { error: asset.error } : {}),
      progress: asset.progress
    };
  });
}

function captionStylePreset(
  preset: string,
  karaoke: boolean
): Record<string, unknown> {
  if (preset === "bold") {
    return {
      preset,
      fontFamily: "Arial",
      fontSize: 56,
      bold: true,
      color: "#FFFFFF",
      outlineColor: "#15131C",
      alignment: 2,
      karaoke
    };
  }
  if (preset === "minimal") {
    return {
      preset,
      fontFamily: "Arial",
      fontSize: 42,
      color: "#F4F1FA",
      outlineColor: "#25232B",
      alignment: 2,
      karaoke
    };
  }
  return {
    preset: "default",
    fontFamily: "Arial",
    fontSize: 48,
    color: "#FFFFFF",
    outlineColor: "#000000",
    alignment: 2,
    karaoke
  };
}

function assetValidationContext(assets: ApiAsset[]) {
  return {
    assetDurations: Object.fromEntries(
      assets.flatMap((asset) =>
        asset.duration && asset.duration > 0 ? [[asset._id, asset.duration]] : []
      )
    )
  };
}

function createMockTimeline(projectId: string): Timeline {
  return {
    id: projectId,
    version: 1,
    fps: 30,
    width: 1920,
    height: 1080,
    tracks: [
      {
        id: "video-1",
        type: "video",
        clips: [
          { id: "demo-clip-1", assetId: "clip-1", srcIn: 0, srcOut: 24, start: 0, speed: 1, volume: 1 },
          { id: "demo-clip-2", assetId: "clip-2", srcIn: 0, srcOut: 18, start: 26, speed: 1, volume: 1 }
        ]
      },
      {
        id: "audio-1",
        type: "audio",
        clips: [
          { id: "demo-clip-3", assetId: "clip-3", srcIn: 0, srcOut: 102, start: 0, speed: 1, volume: 0.72 }
        ]
      },
      {
        id: "caption-1",
        type: "caption",
        clips: [
          { id: "demo-caption-1", assetId: "caption:demo-caption-1", srcIn: 0, srcOut: 5, start: 3, speed: 1, volume: 0, text: "Find your own quiet." }
        ]
      }
    ]
  };
}

function isApiProject(projectId: string) {
  return /^[a-f\d]{24}$/i.test(projectId);
}

export function Editor({ project, onBack, onOpenProject, onToast }: EditorProps) {
  const [media, setMedia] = useState<TimelineMedia[]>(initialMedia);
  const [mediaFilter, setMediaFilter] = useState("All media");
  const [mediaSearch, setMediaSearch] = useState("");
  const [stockQuery, setStockQuery] = useState("");
  const [stockImages, setStockImages] = useState<OpenverseImage[]>([]);
  const [stockPage, setStockPage] = useState(1);
  const [isSearchingStock, setIsSearchingStock] = useState(false);
  const [importingStockId, setImportingStockId] = useState<string>();
  const [isPlaying, setIsPlaying] = useState(false);
  const [playhead, setPlayhead] = useState(0);
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState(starterMessages);
  const [agentStep, setAgentStep] = useState<AgentStep>();
  const [undoingMessageId, setUndoingMessageId] = useState<number>();
  const [mobilePanel, setMobilePanel] = useState<"media" | "chat" | null>(null);
  const [timelineReady, setTimelineReady] = useState(false);
  const [timelineError, setTimelineError] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [showUploader, setShowUploader] = useState(false);
  const [uploadSourceType, setUploadSourceType] = useState<"upload" | "music">("upload");
  const [selectedClip, setSelectedClip] = useState<{
    clip: TimelineClip;
    trackType: TimelineTrack["type"];
  }>();
  const [captionDraft, setCaptionDraft] = useState("");
  const [serverCanUndo, setServerCanUndo] = useState(false);
  const [serverCanRedo, setServerCanRedo] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [showShorts, setShowShorts] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [renderResolution, setRenderResolution] = useState<RenderResolution>("1080p");
  const [renderFormat, setRenderFormat] = useState<RenderFormat>("mp4");
  const [renderJob, setRenderJob] = useState<RenderJobState>();
  const uploadInput = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const imageObjectUrls = useRef<string[]>([]);
  const queueRef = useRef<PendingCommand[]>([]);
  const agentRequestIdRef = useRef<string | undefined>(undefined);
  const syncingRef = useRef(false);
  const serverVersionRef = useRef(1);
  const assetContextRef = useRef(assetValidationContext([]));
  const isApiBacked = isApiProject(project.id);

  useEffect(() => {
    setCaptionDraft(selectedClip?.trackType === "caption" ? selectedClip.clip.text ?? "" : "");
  }, [selectedClip?.clip.id, selectedClip?.clip.text, selectedClip?.trackType]);

  const onTimelineSelectionChange = useCallback((selection:
    | { clip: TimelineClip; trackType: TimelineTrack["type"] }
    | undefined
  ) => {
    setSelectedClip(selection);
  }, []);

  const timeline = useEditorStore((state) => state.timeline);
  const canUndo = useEditorStore((state) => state.canUndo);
  const canRedo = useEditorStore((state) => state.canRedo);
  const installTimeline = useEditorStore((state) => state.installTimeline);
  const setValidationContext = useEditorStore((state) => state.setValidationContext);
  const applyOperations = useEditorStore((state) => state.applyOperations);
  const undoTimeline = useEditorStore((state) => state.undo);
  const redoTimeline = useEditorStore((state) => state.redo);

  const timelineDuration = useMemo(() => {
    const lastClip = timeline.tracks.flatMap((track) => track.clips).reduce(
      (end, clip) => Math.max(end, clip.start + (clip.srcOut - clip.srcIn) / clip.speed),
      0
    );
    return Math.max(lastClip, 1);
  }, [timeline.tracks]);
  const activeCaption = useMemo(() => {
    for (const track of timeline.tracks) {
      if (track.type !== "caption") continue;
      const clip = track.clips.find((candidate) =>
        playhead >= candidate.start &&
        playhead < candidate.start + (candidate.srcOut - candidate.srcIn) / candidate.speed
      );
      if (clip?.text) return clip;
    }
    return undefined;
  }, [playhead, timeline.tracks]);
  const rawCaptionFontSize = Number(activeCaption?.style?.fontSize ?? 48);
  const captionFontSize = Number.isFinite(rawCaptionFontSize)
    ? Math.min(72, Math.max(14, rawCaptionFontSize))
    : 48;

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [agentStep, messages]);

  const loadServerTimeline = useCallback(async () => {
    const [response, assets] = await Promise.all([
      apiRequest<TimelineResponse>(`/projects/${project.id}/timeline`),
      apiRequest<ApiAsset[]>(`/projects/${project.id}/assets`)
    ]);
    const context = assetValidationContext(assets);
    installTimeline(response.data, context);
    assetContextRef.current = context;
    serverVersionRef.current = response.version;
    setServerCanUndo(response.canUndo ?? false);
    setServerCanRedo(response.canRedo ?? false);
    setMedia(mediaFromAssets(assets));
    return response.data;
  }, [installTimeline, project.id]);

  useEffect(() => {
    if (!isApiBacked) return;
    return connectProjectRealtime(project.id, (event) => {
      if (
        event.type === "agent:progress" &&
        event.requestId === agentRequestIdRef.current
      ) {
        setAgentStep(event.step);
        return;
      }
      if (
        event.type !== "timeline:updated" ||
        event.version <= serverVersionRef.current ||
        syncingRef.current ||
        queueRef.current.length > 0 ||
        agentRequestIdRef.current
      ) {
        return;
      }
      void loadServerTimeline().catch((error: unknown) => {
        onToast(error instanceof Error ? `Could not sync timeline: ${error.message}` : "Could not sync timeline.");
      });
    });
  }, [isApiBacked, loadServerTimeline, onToast, project.id]);

  const applyOptimisticCommand = useCallback((command: PendingCommand) => {
    if (command.kind === "operations") {
      applyOperations(command.operations, { source: "user", label: command.label });
      return;
    }
    if (!command.optimistic) return;
    const result = command.kind === "undo" ? undoTimeline() : redoTimeline();
    if (!result) {
      throw new Error(`Could not reapply ${command.kind} after timeline refresh.`);
    }
  }, [applyOperations, redoTimeline, undoTimeline]);

  const pumpQueue = useCallback(async () => {
    if (!isApiBacked || syncingRef.current) return;
    syncingRef.current = true;
    setIsSaving(true);
    try {
      while (queueRef.current.length > 0) {
        const command = queueRef.current[0];
        try {
          const response = command.kind === "operations"
            ? await apiRequest<TimelineResponse>(`/projects/${project.id}/ops`, {
                method: "POST",
                body: JSON.stringify({
                  baseVersion: serverVersionRef.current,
                  ops: command.operations.flatMap((operation) => operation.toInputs()),
                  source: "user",
                  label: command.label
                })
              })
            : await apiRequest<TimelineResponse>(`/projects/${project.id}/${command.kind}`, {
                method: "POST",
                body: JSON.stringify({ baseVersion: serverVersionRef.current })
              });
          serverVersionRef.current = response.version;
          queueRef.current.shift();
          setPendingCount(queueRef.current.length);
          setServerCanUndo(response.canUndo ?? true);
          setServerCanRedo(response.canRedo ?? false);
          if (command.kind !== "operations" && !command.optimistic) {
            installTimeline(response.data, assetContextRef.current);
            for (const pending of queueRef.current) {
              applyOptimisticCommand(pending);
            }
          }
        } catch (error) {
          if (error instanceof ApiError && error.status === 409 && command.retries < 1) {
            command.retries += 1;
            try {
              await loadServerTimeline();
              for (const pending of queueRef.current) {
                applyOptimisticCommand(pending);
              }
              onToast("Timeline changed elsewhere. Your edit was rebased and retried.");
              continue;
            } catch (rebaseError) {
              queueRef.current = [];
              setPendingCount(0);
              await loadServerTimeline().catch((refreshError: unknown) => {
                onToast(refreshError instanceof Error ? refreshError.message : "Could not reload the timeline.");
              });
              onToast(rebaseError instanceof Error ? `Edit could not be rebased: ${rebaseError.message}` : "Edit could not be rebased.");
              break;
            }
          }

          queueRef.current = [];
          setPendingCount(0);
          await loadServerTimeline().catch((refreshError: unknown) => {
            onToast(refreshError instanceof Error ? refreshError.message : "Could not reload the timeline.");
          });
          onToast(error instanceof Error ? `Timeline save failed: ${error.message}` : "Timeline save failed.");
          break;
        }
      }
    } finally {
      syncingRef.current = false;
      setIsSaving(false);
    }
  }, [applyOptimisticCommand, installTimeline, isApiBacked, loadServerTimeline, onToast, project.id]);

  const enqueue = useCallback((command: PendingCommand) => {
    queueRef.current.push(command);
    setPendingCount(queueRef.current.length);
    void pumpQueue();
  }, [pumpQueue]);

  const commitOperations = useCallback((operations: TimelineOperation[], label: string) => {
    try {
      applyOperations(operations, { source: "user", label });
      if (isApiBacked) {
        enqueue({ kind: "operations", operations, label, retries: 0 });
      }
    } catch (error) {
      onToast(error instanceof Error ? error.message : "This edit is not valid.");
    }
  }, [applyOperations, enqueue, isApiBacked, onToast]);

  const undo = useCallback(() => {
    if (canUndo) {
      if (undoTimeline() && isApiBacked) {
        enqueue({ kind: "undo", optimistic: true, retries: 0 });
      }
      return;
    }
    if (isApiBacked && serverCanUndo) {
      enqueue({ kind: "undo", optimistic: false, retries: 0 });
      return;
    }
    if (!canUndo) {
      onToast("Nothing to undo yet.");
    }
  }, [canUndo, enqueue, isApiBacked, onToast, serverCanUndo, undoTimeline]);

  const redo = useCallback(() => {
    if (canRedo) {
      if (redoTimeline() && isApiBacked) {
        enqueue({ kind: "redo", optimistic: true, retries: 0 });
      }
      return;
    }
    if (isApiBacked && serverCanRedo) {
      enqueue({ kind: "redo", optimistic: false, retries: 0 });
      return;
    }
    if (!canRedo) {
      onToast("Nothing to redo yet.");
    }
  }, [canRedo, enqueue, isApiBacked, onToast, redoTimeline, serverCanRedo]);

  useEffect(() => {
    let cancelled = false;
    queueRef.current = [];
    setPendingCount(0);
    setIsSaving(false);
    setTimelineReady(false);
    setTimelineError(undefined);
    setPlayhead(0);
    setServerCanUndo(false);
    setServerCanRedo(false);
    if (!isApiBacked) {
      installTimeline(createMockTimeline(project.id));
      setMedia(initialMedia);
      setTimelineReady(true);
      return () => {
        cancelled = true;
      };
    }

    void loadServerTimeline()
      .then((loadedTimeline) => {
        if (cancelled) return;
        setTimelineReady(true);
        if (loadedTimeline.tracks.length === 0) {
          const defaults: TimelineTrack["type"][] = ["video", "audio", "caption", "music"];
          commitOperations(
            defaults.map((type, index) => addTrack({
              id: `${type}-${index + 1}`,
              type,
              clips: []
            })),
            "Create default tracks"
          );
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : "Could not load timeline.";
          setTimelineError(message);
          onToast(`Could not load timeline: ${message}`);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [commitOperations, installTimeline, isApiBacked, loadServerTimeline, onToast, project.id]);

  useEffect(() => {
    if (!isApiBacked) return;
    let reportedError = false;
    const timer = window.setInterval(() => {
      void apiRequest<ApiAsset[]>(`/projects/${project.id}/assets`)
        .then((assets) => {
          const context = assetValidationContext(assets);
          setValidationContext(context);
          assetContextRef.current = context;
          setMedia(mediaFromAssets(assets));
        })
        .catch((error: unknown) => {
          if (reportedError) return;
          reportedError = true;
          onToast(error instanceof Error ? `Could not refresh media: ${error.message}` : "Could not refresh media.");
        });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [isApiBacked, onToast, project.id, setValidationContext]);

  useEffect(() => {
    if (isApiBacked) return;
    const timer = window.setInterval(() => {
      setMedia((items) =>
        items.map((item) =>
          item.status === "processing"
            ? {
                ...item,
                progress: Math.min(item.progress + 4, 100),
                status: item.progress + 4 >= 100 ? "ready" : "processing"
              }
            : item
        )
      );
    }, 350);
    return () => window.clearInterval(timer);
  }, [isApiBacked]);

  useEffect(
    () => () => {
      imageObjectUrls.current.forEach((url) => URL.revokeObjectURL(url));
    },
    []
  );

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  const visibleMedia = media.filter((item) => {
    const matchesTab = mediaFilter === "All media" ||
      (mediaFilter === "Videos" && item.kind === "video") ||
      (mediaFilter === "Music" && item.kind === "audio") ||
      (mediaFilter === "Stock" && item.sourceType === "stock");
    return matchesTab && item.name.toLowerCase().includes(mediaSearch.toLowerCase());
  });
  const minutes = formatTimecode(playhead);
  const durationTime = formatTimecode(timelineDuration);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setShowShortcuts(false);
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target?.isContentEditable ||
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "BUTTON" ||
        target?.tagName === "SELECT"
      ) return;
      if (event.code === "Space") {
        event.preventDefault();
        setIsPlaying((playing) => !playing);
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (event.key === "?") {
        event.preventDefault();
        setShowShortcuts(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [redo, undo]);

  useEffect(() => {
    if (!isPlaying) return;
    const hasPlayableVideo = timeline.tracks
      .filter((track) => track.type === "video")
      .some((track) => track.clips.some((clip) => {
        const end = clip.start + (clip.srcOut - clip.srcIn) / clip.speed;
        return playhead >= clip.start && playhead < end &&
          media.some((item) => item.assetId === clip.assetId && item.proxyUrl);
      }));
    if (hasPlayableVideo) return;
    const timer = window.setInterval(() => {
      setPlayhead((current) => {
        if (current + 0.1 >= timelineDuration) {
          setIsPlaying(false);
          return 0;
        }
        return current + 0.1;
      });
    }, 100);
    return () => window.clearInterval(timer);
  }, [isPlaying, media, playhead, timeline.tracks, timelineDuration]);

  const renderJobId = renderJob?.renderJobId;
  const renderStatus = renderJob?.status;

  useEffect(() => {
    if (
      !renderJobId ||
      renderStatus === "completed" ||
      renderStatus === "failed"
    ) return;
    let active = true;
    let reportedError = false;
    const poll = async () => {
      try {
        const status = await apiRequest<RenderJobResponse>(
          `/api/jobs/render/${encodeURIComponent(renderJobId)}`
        );
        if (active) {
          setRenderJob({
            renderJobId: status.renderJobId,
            status: status.status,
            progress: status.progress,
            ...(status.downloadUrl ? { downloadUrl: status.downloadUrl } : {}),
            ...(status.error ? { error: status.error } : {})
          });
        }
      } catch (error) {
        if (active && !reportedError) {
          reportedError = true;
          onToast(error instanceof Error ? `Could not check render progress: ${error.message}` : "Could not check render progress.");
        }
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 1200);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [onToast, renderJobId, renderStatus]);

  function addFiles(files: FileList | null) {
    if (!files || files.length === 0) {
      return;
    }
    const additions: TimelineMedia[] = Array.from(files).map((file, index) => {
      const kind = file.type.startsWith("audio/")
        ? "audio"
        : file.type.startsWith("image/")
          ? "image"
          : "video";
      const cover = kind === "image" ? URL.createObjectURL(file) : "";
      if (cover) {
        imageObjectUrls.current.push(cover);
      }
      const id = `upload-${Date.now()}-${index}`;
      return {
        id,
        ...(kind === "image" ? {} : { assetId: id, durationSeconds: 30 }),
        name: file.name,
        kind,
        duration: kind === "image" ? "Processing" : "00:30",
        cover,
        status: "processing",
        progress: 8
      };
    });
    setMedia((items) => [...additions, ...items]);
    onToast(`${files.length} ${files.length === 1 ? "file" : "files"} added to your media library.`);
    if (uploadInput.current) {
      uploadInput.current.value = "";
    }
  }

  function retryTimelineLoad() {
    setTimelineError(undefined);
    void loadServerTimeline()
      .then(() => setTimelineReady(true))
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "Could not load timeline.";
        setTimelineError(message);
        onToast(`Could not load timeline: ${message}`);
      });
  }

  async function searchStock(page = 1) {
    const query = stockQuery.trim();
    if (query.length < 2) {
      onToast("Enter at least two characters to search images.");
      return;
    }
    setIsSearchingStock(true);
    try {
      const response = await apiRequest<{ images: OpenverseImage[] }>(
        `/projects/${project.id}/stock?q=${encodeURIComponent(query)}&page=${page}`
      );
      setStockImages((current) => page === 1 ? response.images : [...current, ...response.images]);
      setStockPage(page);
      if (response.images.length === 0) {
        onToast(page === 1 ? "No matching Openverse images found." : "No more matching images found.");
      }
    } catch (error) {
      onToast(error instanceof Error ? `Stock search failed: ${error.message}` : "Stock search failed.");
    } finally {
      setIsSearchingStock(false);
    }
  }

  async function importStock(image: OpenverseImage) {
    if (!isApiBacked) {
      onToast("Create or open a saved project before importing images.");
      return;
    }
    setImportingStockId(image.id);
    try {
      const asset = await apiRequest<ApiAsset>(
        `/projects/${project.id}/stock/${encodeURIComponent(image.id)}/import`,
        { method: "POST" }
      );
      const item = mediaFromAssets([asset])[0];
      if (item) setMedia((items) => [item, ...items.filter((current) => current.id !== item.id)]);
      onToast("Openverse image imported.");
    } catch (error) {
      onToast(error instanceof Error ? `Could not import stock video: ${error.message}` : "Could not import stock video.");
    } finally {
      setImportingStockId(undefined);
    }
  }

  async function generateCaptions() {
    if (!isApiBacked) {
      onToast("Create or open a saved project to generate captions.");
      return;
    }
    if (!timelineReady || isSaving || pendingCount > 0) {
      onToast("Wait for timeline changes to save before generating captions.");
      return;
    }
    try {
      const response = await apiRequest<TimelineResponse>(
        `/projects/${project.id}/captions`,
        {
          method: "POST",
          body: JSON.stringify({ baseVersion: serverVersionRef.current })
        }
      );
      serverVersionRef.current = response.version;
      installTimeline(response.data, assetContextRef.current);
      setServerCanUndo(response.canUndo ?? true);
      setServerCanRedo(response.canRedo ?? false);
      onToast("Captions generated. This action can be undone.");
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await loadServerTimeline();
        onToast("Timeline changed before caption generation. The latest version has been loaded.");
        return;
      }
      onToast(error instanceof Error ? `Could not generate captions: ${error.message}` : "Could not generate captions.");
    }
  }

  function saveCaptionText() {
    if (selectedClip?.trackType !== "caption") return;
    commitOperations([
      updateCaption({
        clipId: selectedClip.clip.id,
        text: captionDraft,
        style: selectedClip.clip.style ?? {}
      })
    ], "Edit caption");
  }

  function setCaptionPreset(preset: string) {
    if (selectedClip?.trackType !== "caption") return;
    const style = captionStylePreset(
      preset,
      selectedClip.clip.style?.karaoke === true
    );
    commitOperations([
      updateCaption({
        clipId: selectedClip.clip.id,
        text: selectedClip.clip.text ?? captionDraft,
        style
      })
    ], "Change caption style");
  }

  function setCaptionKaraoke(enabled: boolean) {
    if (selectedClip?.trackType !== "caption") return;
    commitOperations([
      updateCaption({
        clipId: selectedClip.clip.id,
        text: selectedClip.clip.text ?? captionDraft,
        style: { ...(selectedClip.clip.style ?? {}), karaoke: enabled }
      })
    ], "Set caption highlight");
  }

  function setMusicAutoDuck(enabled: boolean) {
    if (selectedClip?.trackType !== "music") return;
    commitOperations([
      setAutoDuck({
        clipId: selectedClip.clip.id,
        enabled,
        duckVolume: selectedClip.clip.duckVolume ?? 0.25
      })
    ], enabled ? "Enable music auto-ducking" : "Disable music auto-ducking");
  }

  function saveCropX(cropX: number) {
    if (selectedClip?.trackType !== "video") return;
    commitOperations([
      setCropX(selectedClip.clip.id, cropX)
    ], "Adjust horizontal framing");
  }

  async function startRender() {
    if (!isApiBacked) {
      onToast("Create or open a saved project before exporting.");
      return;
    }
    if (!timelineReady || isSaving || pendingCount > 0) {
      onToast("Wait for timeline changes to save before exporting.");
      return;
    }
    try {
      const response = await apiRequest<{ renderJobId: string }>("/api/jobs/render", {
        method: "POST",
        body: JSON.stringify({
          projectId: project.id,
          version: serverVersionRef.current,
          resolution: renderResolution,
          format: renderFormat
        })
      });
      setRenderJob({
        renderJobId: response.renderJobId,
        status: "queued",
        progress: 0
      });
      onToast(`Export queued for timeline version ${serverVersionRef.current}.`);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await loadServerTimeline();
        onToast("Timeline changed before export. The latest version has been loaded.");
        return;
      }
      onToast(error instanceof Error ? `Could not start export: ${error.message}` : "Could not start export.");
    }
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) {
      return;
    }
    if (!isApiBacked) {
      onToast("Create or open a saved project to use the AI editor.");
      return;
    }
    if (!timelineReady || isSaving || pendingCount > 0 || agentRequestIdRef.current) {
      onToast("Wait for the timeline to finish saving before asking the AI to edit.");
      return;
    }

    const requestId = crypto.randomUUID();
    agentRequestIdRef.current = requestId;
    const userMessageId = Date.now();
    setMessages((items) => [...items, { id: userMessageId, role: "user", text }]);
    setDraft("");
    setAgentStep("analyzing");
    try {
      const result = await apiRequest<AgentResponse>(`/projects/${project.id}/agent`, {
        method: "POST",
        body: JSON.stringify({
          requestId,
          baseVersion: serverVersionRef.current,
          prompt: text
        })
      });
      serverVersionRef.current = result.version;
      setServerCanUndo(result.canUndo ?? false);
      setServerCanRedo(result.canRedo ?? false);
      if (result.ops.length > 0) {
        installTimeline(result.data, assetContextRef.current);
      }
      const assistantText = result.ops.length > 0
        ? `${result.plan}\n\nApplied ${result.ops.length} timeline ${result.ops.length === 1 ? "operation" : "operations"} as one undoable edit.`
        : result.plan;
      setMessages((items) => [
        ...items,
        {
          id: userMessageId + 1,
          role: "assistant",
          text: assistantText,
          ...(result.ops.length > 0 ? { undoVersion: result.version } : {})
        }
      ]);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await loadServerTimeline().catch((refreshError: unknown) => {
          onToast(refreshError instanceof Error ? refreshError.message : "Could not reload the timeline.");
        });
      }
      const message = error instanceof Error ? error.message : "The AI edit failed.";
      setMessages((items) => [
        ...items,
        { id: userMessageId + 1, role: "assistant", text: `I couldn't apply that edit: ${message}` }
      ]);
      onToast(`AI edit failed: ${message}`);
    } finally {
      agentRequestIdRef.current = undefined;
      setAgentStep(undefined);
    }
  }

  async function undoAgentAction(messageId: number, version: number) {
    if (
      serverVersionRef.current !== version ||
      isSaving ||
      pendingCount > 0 ||
      undoingMessageId !== undefined
    ) {
      onToast("This AI edit can only be undone before another timeline change.");
      return;
    }
    setUndoingMessageId(messageId);
    try {
      const result = await apiRequest<TimelineResponse>(`/projects/${project.id}/undo`, {
        method: "POST",
        body: JSON.stringify({ baseVersion: version })
      });
      installTimeline(result.data, assetContextRef.current);
      serverVersionRef.current = result.version;
      setServerCanUndo(result.canUndo ?? false);
      setServerCanRedo(result.canRedo ?? false);
      setMessages((items) => items.map((message) =>
        message.id === messageId ? { ...message, undone: true } : message
      ));
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await loadServerTimeline().catch((refreshError: unknown) => {
          onToast(refreshError instanceof Error ? refreshError.message : "Could not reload the timeline.");
        });
      }
      onToast(error instanceof Error ? `Could not undo this AI edit: ${error.message}` : "Could not undo this AI edit.");
    } finally {
      setUndoingMessageId(undefined);
    }
  }

  return (
    <div className="editor-shell">
      <header className="editor-topbar">
        <div className="editor-brand-group">
          <button className="editor-back" type="button" onClick={onBack} aria-label="Back to projects">
            <ChevronLeft size={18} />
          </button>
          <button className="editor-brand" type="button" onClick={onBack} aria-label="ReelCraft home">
            <span className="brand-mark small"><Clapperboard size={15} /></span>
          </button>
          <span className="topbar-separator" />
          <button className="project-breadcrumb" type="button" onClick={() => onToast("Project details are coming soon.")}>
            <span>{project.name}</span>
            <ChevronDown size={14} />
          </button>
          <span className={`saved-status ${isSaving ? "is-saving" : ""}`}>
            <span /> {isSaving ? `Saving${pendingCount > 1 ? ` · ${pendingCount} edits` : ""}` : "All changes saved"}
          </span>
        </div>

        <div className="editor-actions">
          <div className="history-actions">
            <button
              className={`toolbar-icon-button ${canUndo || serverCanUndo ? "" : "is-disabled"}`}
              type="button"
              title="Undo"
              aria-label="Undo"
              disabled={!canUndo && !serverCanUndo}
              onClick={undo}
            >
              <Undo2 size={16} />
            </button>
            <button
              className={`toolbar-icon-button ${canRedo || serverCanRedo ? "" : "is-disabled"}`}
              type="button"
              title="Redo"
              aria-label="Redo"
              disabled={!canRedo && !serverCanRedo}
              onClick={redo}
            >
              <Redo2 size={16} />
            </button>
          </div>
          <span className="topbar-separator history-separator" />
          <button className="collaborator-avatar" type="button" aria-label="Project collaborators">AP</button>
          <Button
            className="export-button"
            onClick={() => setIsExportOpen(true)}
          >
            Export <span className="export-arrow">↗</span>
          </Button>
          {isApiBacked && (
            <Button
              variant="outline"
              className="generate-shorts-button"
              onClick={() => setShowShorts(true)}
            >
              <Sparkles size={14} /> Shorts
            </Button>
          )}
          <button
            type="button"
            className="toolbar-icon-button shortcuts-help-button"
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            onClick={() => setShowShortcuts(true)}
          >
            <CircleHelp size={17} />
          </button>
          <div className="mobile-panel-actions">
            <button
              type="button"
              className={`toolbar-icon-button ${mobilePanel === "media" ? "selected" : ""}`}
              onClick={() => setMobilePanel(mobilePanel === "media" ? null : "media")}
              aria-label="Toggle media panel"
            >
              <FileVideo2 size={17} />
            </button>
            <button
              type="button"
              className={`toolbar-icon-button ${mobilePanel === "chat" ? "selected" : ""}`}
              onClick={() => setMobilePanel(mobilePanel === "chat" ? null : "chat")}
              aria-label="Toggle AI chat"
            >
              <MessageCircle size={17} />
            </button>
          </div>
        </div>
      </header>

      <Group orientation="horizontal" className="editor-workspace">
        <Panel defaultSize={20} minSize={15} className="editor-resizable-panel">
        <aside className={`media-sidebar ${mobilePanel === "media" ? "is-mobile-open" : ""}`}>
          <div className="panel-heading">
            <div>
              <div className="panel-title">Media library</div>
              <div className="panel-subtitle">Your project assets</div>
            </div>
            <button
              className="toolbar-icon-button"
              type="button"
              aria-label="Media options"
              onClick={() => onToast("Media options are coming soon.")}
            >
              <MoreHorizontal size={17} />
            </button>
          </div>
          <div className="media-search">
            <Search size={14} />
            <input
              aria-label="Search media"
              placeholder="Search media"
              value={mediaSearch}
              onChange={(event) => setMediaSearch(event.target.value)}
            />
            <button type="button" aria-label="Filter media" onClick={() => onToast("Media filters are coming soon.")}>
              <SlidersHorizontal size={14} />
            </button>
          </div>
          <div className="media-tabs" role="tablist" aria-label="Media type">
            {["All media", "Videos", "Music", "Stock"].map((filter) => (
              <button
                key={filter}
                type="button"
                role="tab"
                aria-selected={mediaFilter === filter}
                className={mediaFilter === filter ? "active" : ""}
                onClick={() => setMediaFilter(filter)}
              >
                {filter}
              </button>
            ))}
          </div>
          <Button
            variant="outline"
            className="upload-media-button"
            onClick={() => {
              if (isApiBacked) {
                setUploadSourceType(mediaFilter === "Music" ? "music" : "upload");
                setShowUploader(true);
              } else {
                uploadInput.current?.click();
              }
            }}
          >
            <Plus size={15} /> {mediaFilter === "Music" ? "Add music" : "Add media"}
          </Button>
          <input
            ref={uploadInput}
            className="visually-hidden"
            type="file"
            multiple
            accept="video/*,audio/*,image/*"
            onChange={(event) => addFiles(event.target.files)}
          />

          <div className="media-list">
            {visibleMedia.length === 0 ? (
              <div className="media-empty-state">
                <FileVideo2 size={20} />
                <strong>{media.length === 0 ? "Your library is empty" : "No media matches"}</strong>
                <span>{media.length === 0 ? "Upload a video or audio file to begin." : "Try another search or media tab."}</span>
              </div>
            ) : visibleMedia.map((item) => (
              <button
                className="media-item"
                key={item.id}
                type="button"
                draggable={item.status === "ready" && Boolean(item.assetId && item.durationSeconds)}
                onDragStart={(event) => {
                  if (item.assetId) {
                    event.dataTransfer.setData("application/x-clipforge-asset", item.assetId);
                    event.dataTransfer.effectAllowed = "copy";
                  }
                }}
                onClick={() => onToast(`${item.name} selected.`)}
              >
                <span className={`media-thumb media-${item.kind}`}>
                  {item.cover ? <img src={item.cover} alt="" /> : <AudioLines size={20} />}
                  {item.status === "processing" && (
                    <span className="media-processing-overlay"><span /></span>
                  )}
                  {item.kind === "audio" && <span className="audio-wave-mini" />}
                </span>
                <span className="media-item-copy">
                  <strong title={item.name}>{item.name}</strong>
                  <span>
                    {item.status === "processing" ? (
                      <>
                        <span className="processing-dot" /> Processing {item.progress}%
                      </>
                    ) : item.status === "failed" ? (
                      <span title={item.error ?? "Media processing failed"}>
                        {item.error ?? "Processing failed"}
                      </span>
                    ) : (
                      `${item.kind === "audio" ? "Audio" : item.kind === "image" ? "Image" : "Video"} · ${item.duration}`
                    )}
                  </span>
                </span>
                <span className={`media-status ${item.status}`}>
                  {item.status === "ready"
                    ? <Check size={12} />
                    : item.status === "failed"
                      ? <CircleAlert size={13} />
                      : <span className="spinner" />}
                </span>
              </button>
            ))}
          </div>
          {mediaFilter === "Stock" && (
            <>
                      <form className="stock-search-form" onSubmit={(event) => {
                event.preventDefault();
                        setStockImages([]);
                        void searchStock(1);
              }}>
                <input
                          aria-label="Search Openverse images"
                          placeholder="Search Openverse images"
                  value={stockQuery}
                  onChange={(event) => setStockQuery(event.target.value)}
                />
                <button type="submit" disabled={isSearchingStock}>
                  {isSearchingStock ? "Searching…" : "Search"}
                </button>
              </form>
              <div className="stock-results">
                {stockImages.map((image) => (
                  <article className="stock-card" key={image.id}>
                    <img src={image.thumbnailUrl} alt={image.title} loading="lazy" />
                    <div className="stock-card-copy">
                      <strong>{image.title}</strong>
                      <small>
                        {image.creator && <>by {image.creatorUrl ? <a href={image.creatorUrl} target="_blank" rel="noreferrer">{image.creator}</a> : image.creator}. </>}
                        {image.license && (image.licenseUrl ? <a href={image.licenseUrl} target="_blank" rel="noreferrer">{image.license}</a> : image.license)}
                        {image.sourceUrl && <> · <a href={image.sourceUrl} target="_blank" rel="noreferrer">Source</a></>}
                      </small>
                      <button
                        type="button"
                        disabled={importingStockId === image.id}
                        onClick={() => void importStock(image)}
                      >
                        {importingStockId === image.id ? "Importing…" : "Import"}
                      </button>
                    </div>
                  </article>
                ))}
                {stockImages.length === 0 && (
                  <p className="stock-empty">Search Openverse images. Check each result's license and attribution before commercial use.</p>
                )}
                {stockImages.length > 0 && (
                  <button type="button" disabled={isSearchingStock} onClick={() => void searchStock(stockPage + 1)}>
                    {isSearchingStock ? "Loading…" : "Load more"}
                  </button>
                )}
              </div>
            </>
          )}

          <div className="sidebar-upload-drop">
            <div className="drop-icon"><Upload size={15} /></div>
            <strong>Bring in your footage</strong>
            <span>MP4, MOV, MP3 and more</span>
            <button type="button" onClick={() => isApiBacked ? setShowUploader(true) : uploadInput.current?.click()}>Browse files</button>
          </div>
        </aside>
        </Panel>
        <Separator className="editor-resize-handle" />
        <Panel defaultSize={58} minSize={35} className="editor-resizable-panel">
        <main className="preview-workspace">
          <div className="preview-toolbar">
            <div className="preview-tab">
              <span className="preview-tab-icon"><Clapperboard size={14} /></span>
              Preview
              <span className="preview-live-dot" />
            </div>
            <div className="preview-toolbar-right">
              <span className="resolution-chip">1080p <ChevronDown size={12} /></span>
              <button className="toolbar-icon-button" type="button" aria-label="Preview settings" onClick={() => onToast("Preview settings are coming soon.")}>
                <SlidersHorizontal size={15} />
              </button>
              <button className="toolbar-icon-button" type="button" aria-label="Fullscreen preview" onClick={() => onToast("Fullscreen preview is coming soon.")}>
                <Maximize2 size={15} />
              </button>
            </div>
          </div>

          <div className="preview-stage">
            <div
              className="video-frame"
              style={{ aspectRatio: `${timeline.width} / ${timeline.height}` }}
            >
              <PreviewPlayer
                timeline={timeline}
                media={media}
                time={playhead}
                playing={isPlaying}
                fallbackCover={project.cover}
                onSeek={setPlayhead}
                onPlaybackError={onToast}
              />
              <div className="video-frame-shade" />
              {activeCaption && (
                <div
                  className="timeline-caption-preview"
                  style={{
                    color: typeof activeCaption.style?.color === "string" &&
                      /^#[a-f\d]{6}$/i.test(activeCaption.style.color)
                      ? activeCaption.style.color
                      : "#FFFFFF",
                    fontSize: `clamp(14px, ${Math.min(4, captionFontSize / 12)}vw, ${captionFontSize}px)`,
                    fontWeight: activeCaption.style?.bold === true ? 700 : 500,
                    textAlign: Number(activeCaption.style?.alignment) === 1
                      ? "left"
                      : Number(activeCaption.style?.alignment) === 3
                        ? "right"
                        : "center"
                  }}
                >
                  {activeCaption.style?.karaoke === true && activeCaption.captionWords?.length
                    ? activeCaption.captionWords.map((word, index) => (
                        <span
                          key={`${word.start}-${index}`}
                          className={
                            playhead - activeCaption.start >= word.start &&
                            playhead - activeCaption.start < word.end
                              ? "is-karaoke-active"
                              : ""
                          }
                        >
                          {word.text}{" "}
                        </span>
                      ))
                    : activeCaption.text}
                </div>
              )}
              <div className="preview-watermark"><span className="brand-mark tiny"><Clapperboard size={11} /></span> CLIPFORGE</div>
              <button className="preview-center-play" type="button" onClick={() => setIsPlaying(!isPlaying)} aria-label={isPlaying ? "Pause preview" : "Play preview"}>
                {isPlaying ? <Pause size={21} fill="currentColor" /> : <Play size={21} fill="currentColor" />}
              </button>
              <div className="frame-counter">{minutes} <span>/ {durationTime}</span></div>
            </div>
            <div className="preview-playback">
              <button type="button" aria-label="Skip backward" onClick={() => setPlayhead(Math.max(0, playhead - 5))}><SkipBack size={16} /></button>
              <button className="playback-main" type="button" onClick={() => setIsPlaying(!isPlaying)} aria-label={isPlaying ? "Pause" : "Play"}>
                {isPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
              </button>
              <button type="button" aria-label="Skip forward" onClick={() => setPlayhead(Math.min(timelineDuration, playhead + 5))}><SkipForward size={16} /></button>
              <span className="playback-time">{minutes}<span> / {durationTime}</span></span>
              <input
                aria-label="Preview position"
                className="playback-range"
                type="range"
                min="0"
                max={timelineDuration}
                step="0.05"
                value={playhead}
                onChange={(event) => setPlayhead(Number(event.target.value))}
                style={{ "--range-progress": `${(playhead / timelineDuration) * 100}%` } as CSSProperties}
              />
              <button type="button" className="volume-control" aria-label="Volume"><Volume2 size={16} /></button>
            </div>
          </div>
          <div className="preview-footer">
            <div className="preview-footer-left"><span className="status-pulse" /> Preview is up to date</div>
            <div className="preview-footer-right">
              <span>{timeline.width < timeline.height ? "9:16" : "16:9"}</span>
              <span className="footer-dot">·</span><span>{timeline.fps} fps</span>
            </div>
          </div>
        </main>
        </Panel>
        <Separator className="editor-resize-handle" />
        <Panel defaultSize={22} minSize={18} className="editor-resizable-panel">
        <aside className={`ai-panel ${mobilePanel === "chat" ? "is-mobile-open" : ""}`}>
          <div className="ai-panel-heading">
            <div className="ai-heading-title">
              <span className="ai-heading-icon"><Sparkles size={15} /></span>
              <div>
                <strong>ReelCraft AI</strong>
                <span>Your creative co-pilot</span>
              </div>
            </div>
            <button className="toolbar-icon-button" type="button" aria-label="AI options" onClick={() => onToast("AI settings are coming soon.")}>
              <MoreHorizontal size={17} />
            </button>
          </div>
          <div className="ai-context">
            <span className="ai-context-icon"><Wand2 size={13} /></span>
            <span>Working with <strong>{project.name}</strong></span>
            <ChevronDown size={13} />
          </div>
          <section className="caption-inspector" aria-label="Timeline inspector">
            <div className="inspector-heading">
              <strong>Inspector</strong>
              <button
                type="button"
                disabled={!isApiBacked || isSaving || pendingCount > 0}
                onClick={() => void generateCaptions()}
              >
                Generate captions
              </button>
            </div>
            {selectedClip?.trackType === "caption" ? (
              <>
                <label>
                  <span>Caption text</span>
                  <textarea
                    value={captionDraft}
                    rows={2}
                    onChange={(event) => setCaptionDraft(event.target.value)}
                  />
                </label>
                <div className="inspector-controls">
                  <label>
                    <span>Style preset</span>
                    <select
                      value={String(selectedClip.clip.style?.preset ?? "default")}
                      onChange={(event) => setCaptionPreset(event.target.value)}
                    >
                      <option value="default">Default</option>
                      <option value="bold">Bold</option>
                      <option value="minimal">Minimal</option>
                    </select>
                  </label>
                  <label className="inspector-checkbox">
                    <input
                      type="checkbox"
                      checked={selectedClip.clip.style?.karaoke === true}
                      disabled={!selectedClip.clip.captionWords?.length}
                      onChange={(event) => setCaptionKaraoke(event.target.checked)}
                    />
                    Karaoke highlight
                  </label>
                </div>
                <button
                  className="inspector-save"
                  type="button"
                  disabled={captionDraft === (selectedClip.clip.text ?? "")}
                  onClick={saveCaptionText}
                >
                  Save caption
                </button>
              </>
            ) : selectedClip?.trackType === "music" ? (
              <label className="inspector-checkbox music-duck-control">
                <input
                  type="checkbox"
                  checked={selectedClip.clip.autoDuckEnabled === true}
                  onChange={(event) => setMusicAutoDuck(event.target.checked)}
                />
                Auto-duck music during speech
              </label>
            ) : selectedClip?.trackType === "video" ? (
              <label className="crop-inspector-control">
                <span>Horizontal framing</span>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  aria-label="Horizontal framing offset"
                  value={selectedClip.clip.cropX ?? 0.5}
                  onChange={(event) => {
                    const cropX = Number(event.target.value);
                    setSelectedClip((current) => current
                      ? { ...current, clip: { ...current.clip, cropX } }
                      : current);
                  }}
                  onPointerUp={(event) => saveCropX(Number(event.currentTarget.value))}
                  onKeyUp={(event) => {
                    if (event.key.startsWith("Arrow")) {
                      saveCropX(Number(event.currentTarget.value));
                    }
                  }}
                  disabled={isSaving || pendingCount > 0}
                />
                <small>0 = left edge · 0.5 = center · 1 = right edge</small>
              </label>
            ) : (
              <p>Select a video, caption, or music clip to edit its settings.</p>
            )}
          </section>

          <div className="chat-thread">
            <div className="chat-date-divider"><span>TODAY · 10:42 AM</span></div>
            <AnimatePresence initial={false}>
              {messages.map((message) => (
                <motion.div
                  key={message.id}
                  className={`chat-message ${message.role}`}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.18 }}
                >
                  {message.role === "assistant" && (
                    <span className="chat-avatar"><Sparkles size={13} /></span>
                  )}
                  <div className="chat-bubble">
                    {message.role === "assistant" && <span className="assistant-label">CLIPFORGE AI</span>}
                    <p>{message.text}</p>
                    {message.undoVersion !== undefined && (
                      <button
                        className={`agent-undo-button ${message.undone ? "is-undone" : ""}`}
                        type="button"
                        disabled={
                          message.undone ||
                          undoingMessageId === message.id ||
                          serverVersionRef.current !== message.undoVersion ||
                          isSaving ||
                          pendingCount > 0
                        }
                        onClick={() => void undoAgentAction(message.id, message.undoVersion!)}
                      >
                        <Undo2 size={11} />
                        {message.undone
                          ? "Edit undone"
                          : undoingMessageId === message.id
                            ? "Undoing…"
                            : "Undo this edit"}
                      </button>
                    )}
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
            {agentStep && (
              <div className="agent-thinking" aria-live="polite">
                <span className="agent-thinking-icon"><Sparkles size={12} /></span>
                <div className="agent-thinking-content">
                  <strong>AI is thinking</strong>
                  <ol>
                    {(["analyzing", "planning", "editing"] as const).map((step, index) => {
                      const currentIndex = ["analyzing", "planning", "editing"].indexOf(agentStep);
                      return (
                        <li
                          className={index < currentIndex ? "is-done" : index === currentIndex ? "is-active" : ""}
                          key={step}
                        >
                          {step.charAt(0).toUpperCase() + step.slice(1)}
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </div>
            )}
            <div className="suggestion-label">TRY ASKING</div>
            <div className="prompt-suggestions">
              {["Tighten the intro", "Remove repeated takes", "Make 3 Shorts"].map((prompt) => (
                <button
                  type="button"
                  key={prompt}
                  disabled={Boolean(agentStep)}
                  onClick={() => setDraft(prompt)}
                >
                  <Sparkles size={12} /> {prompt}
                </button>
              ))}
            </div>
            <div ref={chatEndRef} />
          </div>

          <form className="chat-composer" onSubmit={sendMessage}>
            <textarea
              aria-label="Message ReelCraft AI"
              placeholder="Ask me to make something..."
              value={draft}
              rows={2}
              disabled={Boolean(agentStep) || !isApiBacked}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <div className="composer-bottom">
              <div className="composer-tools">
                <button type="button" aria-label="Add context" onClick={() => onToast("Add context is coming soon.")}><Plus size={15} /></button>
                <span>AI can make mistakes</span>
              </div>
              <button className="send-button" type="submit" disabled={!draft.trim() || Boolean(agentStep) || !isApiBacked} aria-label="Send message">
                <Send size={14} />
              </button>
            </div>
          </form>
        </aside>
        </Panel>
      </Group>

      {timelineReady ? (
        <TimelineEditor
          timeline={timeline}
          media={media}
          playhead={playhead}
          onSeek={setPlayhead}
          onCommit={commitOperations}
          onToast={onToast}
          onSelectionChange={onTimelineSelectionChange}
        />
      ) : (
        <section className="timeline-panel timeline-loading">
          {timelineError ? (
            <div className="timeline-error">
              <span>Timeline unavailable: {timelineError}</span>
              <button type="button" onClick={retryTimelineLoad}>Retry</button>
            </div>
          ) : "Loading timeline…"}
        </section>
      )}
      {showUploader && isApiBacked && (
        <div className="uploader-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowUploader(false);
        }}>
          <div className="uploader-modal" role="dialog" aria-modal="true" aria-label="Upload media">
            <button type="button" className="uploader-modal-close" onClick={() => setShowUploader(false)}>
              Close
            </button>
            <Uploader projectId={project.id} sourceType={uploadSourceType} />
          </div>
        </div>
      )}
      {showShorts && isApiBacked && (
        <ShortsPanel
          projectId={project.id}
          onClose={() => setShowShorts(false)}
          onEdit={onOpenProject}
          onToast={onToast}
        />
      )}
      {showShortcuts && (
        <div className="shortcuts-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowShortcuts(false);
        }}>
          <section className="shortcuts-modal" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title">
            <div className="shortcuts-modal-heading">
              <div><span className="export-eyebrow">QUICK GUIDE</span><h2 id="shortcuts-title">Keyboard shortcuts</h2></div>
              <button type="button" aria-label="Close shortcuts" onClick={() => setShowShortcuts(false)}>×</button>
            </div>
            <dl className="shortcuts-list">
              <div><dt>Play / pause preview</dt><dd><kbd>Space</kbd></dd></div>
              <div><dt>Split selected clip at playhead</dt><dd><kbd>S</kbd></dd></div>
              <div><dt>Delete selected clip</dt><dd><kbd>Delete</kbd></dd></div>
              <div><dt>Undo</dt><dd><kbd>⌘ / Ctrl</kbd> + <kbd>Z</kbd></dd></div>
              <div><dt>Redo</dt><dd><kbd>⌘ / Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd></dd></div>
              <div><dt>Zoom timeline</dt><dd><kbd>Ctrl</kbd> + <kbd>Scroll</kbd></dd></div>
            </dl>
            <Button variant="outline" onClick={() => setShowShortcuts(false)}>Done</Button>
          </section>
        </div>
      )}
      {isExportOpen && (
        <div className="export-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setIsExportOpen(false);
        }}>
          <section className="export-modal" role="dialog" aria-modal="true" aria-labelledby="export-title">
            <div className="export-modal-heading">
              <div>
                <span className="export-eyebrow">FINAL RENDER</span>
                <h2 id="export-title">Export video</h2>
                <p>Render timeline version {timeline.version} from original media.</p>
              </div>
              <button type="button" aria-label="Close export dialog" onClick={() => setIsExportOpen(false)}>×</button>
            </div>
            <div className="export-settings">
              <label>
                Resolution
                <select
                  value={renderResolution}
                  onChange={(event) => setRenderResolution(event.target.value as RenderResolution)}
                >
                  <option value="720p">720p</option>
                  <option value="1080p">1080p</option>
                  <option value="1440p">1440p</option>
                </select>
              </label>
              <label>
                Format
                <select
                  value={renderFormat}
                  onChange={(event) => setRenderFormat(event.target.value as RenderFormat)}
                >
                  <option value="mp4">MP4 · H.264</option>
                  <option value="mov">MOV · H.264</option>
                </select>
              </label>
            </div>
            <p className="export-codec-note">H.264 video · AAC audio · original source files</p>
            {!isApiBacked && (
              <p className="export-warning">Demo projects are local-only. Create or open a saved project to render.</p>
            )}
            {renderJob && (
              <div className={`render-progress-card ${renderJob.status}`}>
                <div className="render-progress-copy">
                  <strong>
                    {renderJob.status === "queued" ? "Queued" :
                      renderJob.status === "processing" ? "Rendering" :
                        renderJob.status === "completed" ? "Export ready" : "Render failed"}
                  </strong>
                  <span>{renderJob.progress}%</span>
                </div>
                <div
                  className="render-progress-track"
                  role="progressbar"
                  aria-label="Render progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={renderJob.progress}
                >
                  <span style={{ width: `${renderJob.progress}%` }} />
                </div>
                {renderJob.error && <p className="render-error">{renderJob.error}</p>}
                {renderJob.downloadUrl && (
                  <a className="render-download-button" href={renderJob.downloadUrl} download>
                    Download {renderFormat.toUpperCase()}
                  </a>
                )}
              </div>
            )}
            <div className="export-modal-actions">
              <button className="export-cancel" type="button" onClick={() => setIsExportOpen(false)}>Close</button>
              <button
                className="export-start"
                type="button"
                disabled={!isApiBacked || !timelineReady || isSaving || pendingCount > 0}
                onClick={() => void startRender()}
              >
                {isSaving || pendingCount > 0 ? "Saving timeline…" : renderJob?.status === "processing" || renderJob?.status === "queued" ? "Render another" : "Start export"}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
