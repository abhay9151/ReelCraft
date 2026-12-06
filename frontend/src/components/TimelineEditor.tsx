import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent,
  type WheelEvent
} from "react";
import {
  addClip,
  addTrack as createTrack,
  deleteClip,
  moveClip,
  splitClip,
  trimClip,
  type Timeline,
  type TimelineClip,
  type TimelineOperation,
  type TimelineTrack
} from "@clipforge/shared";
import { AudioLines, FileVideo2, Music2, Plus, Scissors } from "lucide-react";

const LABEL_WIDTH = 150;
const MIN_ZOOM = 8;
const MAX_ZOOM = 100;
const DEFAULT_ZOOM = 28;
const SNAP_PIXELS = 9;
const OVERSCAN_SECONDS = 12;

export type TimelineMedia = {
  id: string;
  assetId?: string;
  sourceType?: "upload" | "stock" | "music";
  name: string;
  kind: "video" | "audio" | "image";
  duration: string;
  durationSeconds?: number;
  cover: string;
  proxyUrl?: string;
  status: "ready" | "processing" | "failed";
  progress: number;
  error?: string;
};

type TimelineEditorProps = {
  timeline: Timeline;
  media: TimelineMedia[];
  playhead: number;
  onSeek: (time: number) => void;
  onCommit: (operations: TimelineOperation[], label: string) => void;
  onToast: (message: string) => void;
  onSelectionChange?: (
    selection: { clip: TimelineClip; trackType: TimelineTrack["type"] } | undefined
  ) => void;
};

type DragState = {
  clip: TimelineClip;
  trackId: string;
  mode: "move" | "trim-left" | "trim-right";
  startX: number;
  initialStart: number;
  initialSrcIn: number;
  initialSrcOut: number;
  previewStart: number;
  previewSrcIn: number;
  previewSrcOut: number;
  previewTrackId: string;
};

function clipDuration(clip: TimelineClip) {
  return (clip.srcOut - clip.srcIn) / clip.speed;
}

function timeLabel(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
}

function trackIcon(type: TimelineTrack["type"]) {
  if (type === "video") return <FileVideo2 size={14} />;
  if (type === "music" || type === "audio") return <Music2 size={14} />;
  return <Scissors size={14} />;
}

function trackName(track: TimelineTrack, index: number) {
  const prefix = track.type === "video"
    ? "Video"
    : track.type === "audio"
      ? "Audio"
      : track.type === "music"
        ? "Music"
        : "Caption";
  const short = track.type === "video"
    ? "V"
    : track.type === "audio"
      ? "A"
      : track.type === "music"
        ? "M"
        : "C";
  return { name: `${prefix} ${index + 1}`, short: `${short}${index + 1}` };
}

function snapStart(
  proposedStart: number,
  duration: number,
  clips: TimelineClip[],
  activeClipId: string,
  playhead: number,
  pixelsPerSecond: number
) {
  const snapPoints = [playhead];
  for (const clip of clips) {
    if (clip.id === activeClipId) continue;
    snapPoints.push(clip.start, clip.start + clipDuration(clip));
  }
  let closest = proposedStart;
  let distance = SNAP_PIXELS / pixelsPerSecond;
  for (const point of snapPoints) {
    for (const candidate of [point, point - duration]) {
      const currentDistance = Math.abs(candidate - proposedStart);
      if (currentDistance < distance) {
        closest = candidate;
        distance = currentDistance;
      }
    }
  }
  return Math.max(0, closest);
}

export function TimelineEditor({
  timeline,
  media,
  playhead,
  onSeek,
  onCommit,
  onToast,
  onSelectionChange
}: TimelineEditorProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pixelsPerSecond, setPixelsPerSecond] = useState(DEFAULT_ZOOM);
  const [viewport, setViewport] = useState({ left: 0, width: 900 });
  const [selectedClipId, setSelectedClipId] = useState<string>();
  const [drag, setDrag] = useState<DragState>();
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [newTrackType, setNewTrackType] = useState<TimelineTrack["type"]>("video");

  const allClips = useMemo(
    () => timeline.tracks.flatMap((track) => track.clips),
    [timeline.tracks]
  );
  useEffect(() => {
    if (!selectedClipId) {
      onSelectionChange?.(undefined);
      return;
    }
    const track = timeline.tracks.find((candidate) =>
      candidate.clips.some((clip) => clip.id === selectedClipId)
    );
    const clip = track?.clips.find((candidate) => candidate.id === selectedClipId);
    onSelectionChange?.(clip && track ? { clip, trackType: track.type } : undefined);
  }, [onSelectionChange, selectedClipId, timeline.tracks]);
  const mediaById = useMemo(
    () => new Map(media.filter((item) => item.assetId).map((item) => [item.assetId!, item])),
    [media]
  );
  const endTime = allClips.reduce(
    (end, clip) => Math.max(end, clip.start + clipDuration(clip)),
    60
  );
  const contentWidth = Math.max(
    1200,
    Math.ceil((endTime + 20) * pixelsPerSecond)
  );
  const tickSeconds = pixelsPerSecond >= 36 ? 5 : pixelsPerSecond >= 16 ? 10 : 30;
  const ticks = Array.from(
    { length: Math.floor(endTime / tickSeconds) + 2 },
    (_, index) => index * tickSeconds
  );
  const visibleStart = Math.max(0, (viewport.left - LABEL_WIDTH) / pixelsPerSecond - OVERSCAN_SECONDS);
  const visibleEnd = (viewport.left + viewport.width) / pixelsPerSecond + OVERSCAN_SECONDS;

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const updateViewport = () =>
      setViewport({ left: element.scrollLeft, width: element.clientWidth });
    updateViewport();
    element.addEventListener("scroll", updateViewport, { passive: true });
    const observer = new ResizeObserver(updateViewport);
    observer.observe(element);
    return () => {
      element.removeEventListener("scroll", updateViewport);
      observer.disconnect();
    };
  }, []);

  function timeFromPointer(clientX: number, element: HTMLElement) {
    return Math.max(0, (clientX - element.getBoundingClientRect().left) / pixelsPerSecond);
  }

  function finishDrag(state: DragState) {
    const operations: TimelineOperation[] = [];
    if (state.mode === "move") {
      if (
        state.previewStart !== state.initialStart ||
        state.previewTrackId !== state.trackId
      ) {
        operations.push(moveClip(state.clip.id, {
          start: state.previewStart,
          trackId: state.previewTrackId
        }));
      }
    } else if (state.mode === "trim-left") {
      if (state.previewSrcIn !== state.initialSrcIn) {
        operations.push(
          trimClip(state.clip.id, { srcIn: state.previewSrcIn }),
          moveClip(state.clip.id, {
            start: state.previewStart,
            trackId: state.trackId
          })
        );
      }
    } else if (state.previewSrcOut !== state.initialSrcOut) {
      operations.push(trimClip(state.clip.id, { srcOut: state.previewSrcOut }));
    }
    if (operations.length > 0) {
      onCommit(operations, state.mode === "move" ? "Move clip" : "Trim clip");
    }
    setDrag(undefined);
  }

  function updateDrag(event: PointerEvent<HTMLDivElement>) {
    if (!drag) return;
    const delta = (event.clientX - drag.startX) / pixelsPerSecond;
    const allDuration = clipDuration(drag.clip);
    if (drag.mode === "move") {
      const rawStart = drag.initialStart + delta;
      const snappedStart = snapStart(
        rawStart,
        allDuration,
        allClips,
        drag.clip.id,
        playhead,
        pixelsPerSecond
      );
      const row = document.elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("[data-track-id]");
      const targetTrackId = row?.dataset.trackId ?? drag.trackId;
      setDrag({ ...drag, previewStart: snappedStart, previewTrackId: targetTrackId });
      return;
    }

    if (drag.mode === "trim-left") {
      let nextSrcIn = Math.max(
        0,
        Math.min(drag.initialSrcOut - 0.05, drag.initialSrcIn + delta * drag.clip.speed)
      );
      const proposedStart = drag.initialStart + (nextSrcIn - drag.initialSrcIn) / drag.clip.speed;
      const snappedStart = snapStart(
        proposedStart,
        (drag.initialSrcOut - nextSrcIn) / drag.clip.speed,
        allClips,
        drag.clip.id,
        playhead,
        pixelsPerSecond
      );
      nextSrcIn = Math.max(
        0,
        Math.min(drag.initialSrcOut - 0.05, drag.initialSrcIn + (snappedStart - drag.initialStart) * drag.clip.speed)
      );
      setDrag({
        ...drag,
        previewStart: drag.initialStart + (nextSrcIn - drag.initialSrcIn) / drag.clip.speed,
        previewSrcIn: nextSrcIn
      });
      return;
    }

    const rawEnd = drag.initialStart + allDuration + delta;
    const points = [playhead, ...allClips
      .filter((clip) => clip.id !== drag.clip.id)
      .flatMap((clip) => [clip.start, clip.start + clipDuration(clip)])];
    let snappedEnd = rawEnd;
    for (const point of points) {
      if (Math.abs(point - rawEnd) < SNAP_PIXELS / pixelsPerSecond) {
        snappedEnd = point;
      }
    }
    const maxSourceDuration = mediaById.get(drag.clip.assetId)?.durationSeconds ?? Number.POSITIVE_INFINITY;
    const nextSrcOut = Math.min(maxSourceDuration, Math.max(
      drag.initialSrcIn + 0.05,
      (Math.max(drag.initialStart, snappedEnd) - drag.initialStart) * drag.clip.speed + drag.initialSrcIn
    ));
    setDrag({ ...drag, previewSrcOut: nextSrcOut });
  }

  function beginDrag(
    event: PointerEvent<HTMLElement>,
    trackId: string,
    clip: TimelineClip,
    mode: DragState["mode"]
  ) {
    event.preventDefault();
    event.stopPropagation();
    setSelectedClipId(clip.id);
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({
      clip,
      trackId,
      mode,
      startX: event.clientX,
      initialStart: clip.start,
      initialSrcIn: clip.srcIn,
      initialSrcOut: clip.srcOut,
      previewStart: clip.start,
      previewSrcIn: clip.srcIn,
      previewSrcOut: clip.srcOut,
      previewTrackId: trackId
    });
  }

  function splitSelected() {
    if (!selectedClipId) return;
    try {
      onCommit(
        [splitClip(selectedClipId, playhead, `clip-${crypto.randomUUID()}`)],
        "Split clip"
      );
    } catch (error) {
      onToast(error instanceof Error ? error.message : "Could not split clip.");
    }
  }

  function deleteSelected() {
    if (!selectedClipId) return;
    onCommit([deleteClip(selectedClipId)], "Delete clip");
    setSelectedClipId(undefined);
  }

  function addTrack() {
    onCommit(
      [createTrack({
        id: `${newTrackType}-${crypto.randomUUID()}`,
        type: newTrackType,
        clips: []
      })],
      `Add ${newTrackType} track`
    );
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (
        target?.isContentEditable ||
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "BUTTON" ||
        target?.tagName === "SELECT"
      ) return;
      if (event.key.toLowerCase() === "s" && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        splitSelected();
      } else if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        deleteSelected();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  function handleWheel(event: WheelEvent<HTMLDivElement>) {
    if (!event.ctrlKey) return;
    event.preventDefault();
    const element = scrollRef.current;
    if (!element) return;
    const previousZoom = pixelsPerSecond;
    const nextZoom = Math.max(
      MIN_ZOOM,
      Math.min(MAX_ZOOM, previousZoom * (event.deltaY < 0 ? 1.12 : 0.89))
    );
    const localX = event.clientX - element.getBoundingClientRect().left;
    const timeAtCursor = (element.scrollLeft + localX - LABEL_WIDTH) / previousZoom;
    setPixelsPerSecond(nextZoom);
    requestAnimationFrame(() => {
      element.scrollLeft = Math.max(0, timeAtCursor * nextZoom + LABEL_WIDTH - localX);
    });
  }

  function addDraggedAsset(event: DragEvent<HTMLDivElement>, track: TimelineTrack) {
    event.preventDefault();
    const assetId = event.dataTransfer.getData("application/x-clipforge-asset");
    const asset = mediaById.get(assetId);
    if (!asset || asset.status !== "ready" || !asset.durationSeconds) {
      onToast("This asset is not ready to add to the timeline.");
      return;
    }
    const content = event.currentTarget;
    const start = timeFromPointer(event.clientX, content);
    const clipTypeMatches = track.type === "video"
      ? asset.kind === "video"
      : track.type === "caption"
        ? false
        : asset.kind === "audio";
    if (!clipTypeMatches) {
      onToast(`Drop ${asset.kind === "video" ? "video" : "audio"} media on a matching track.`);
      return;
    }
    const clip: TimelineClip = {
      id: `clip-${crypto.randomUUID()}`,
      assetId,
      srcIn: 0,
      srcOut: asset.durationSeconds,
      start: snapStart(start, asset.durationSeconds, allClips, "", playhead, pixelsPerSecond),
      speed: 1,
      volume: 1
    };
    onCommit([addClip({ trackId: track.id, clip })], "Add clip");
  }

  return (
    <section className="timeline-panel">
      <div className="timeline-header">
        <div className="timeline-title-group">
          <div className="timeline-title"><Scissors size={15} /> Timeline</div>
          <span className="timeline-divider" />
          <span className="timeline-mode">Sequence 01</span>
          <span className="timeline-save-dot" />
        </div>
        <div className="timeline-tools">
          <span className="timeline-key-hint">S split · Del remove</span>
          <label className="timeline-zoom-label" htmlFor="timeline-zoom">Zoom</label>
          <input
            id="timeline-zoom"
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            value={pixelsPerSecond}
            onChange={(event) => setPixelsPerSecond(Number(event.target.value))}
            aria-label="Timeline zoom"
          />
          <select
            value={newTrackType}
            aria-label="Track type"
            onChange={(event) => setNewTrackType(event.target.value as TimelineTrack["type"])}
          >
            <option value="video">Video</option>
            <option value="audio">Audio</option>
            <option value="caption">Caption</option>
            <option value="music">Music</option>
          </select>
          <button className="timeline-add-track" type="button" onClick={addTrack}>
            <Plus size={13} /> Track
          </button>
        </div>
      </div>

      <div
        className="timeline-scroll"
        ref={scrollRef}
        onWheel={handleWheel}
      >
        <div
          className="timeline-canvas"
          style={{ width: LABEL_WIDTH + contentWidth }}
        >
          <div className="timeline-ruler">
            <div className="ruler-corner">Time</div>
            <div
              className="ruler-track"
              style={{
                width: contentWidth,
                backgroundSize: `${tickSeconds * pixelsPerSecond}px 100%`
              }}
              onPointerDown={(event) => {
                setIsScrubbing(true);
                event.currentTarget.setPointerCapture(event.pointerId);
                onSeek(timeFromPointer(event.clientX, event.currentTarget));
              }}
              onPointerMove={(event) => {
                if (isScrubbing) onSeek(timeFromPointer(event.clientX, event.currentTarget));
              }}
              onPointerUp={() => setIsScrubbing(false)}
              onPointerCancel={() => setIsScrubbing(false)}
            >
              {ticks.map((tick) => (
                <span key={tick} style={{ left: tick * pixelsPerSecond }}>{timeLabel(tick)}</span>
              ))}
              <div className="timeline-playhead-ruler" style={{ left: playhead * pixelsPerSecond }} />
            </div>
          </div>

          {timeline.tracks.map((track, trackIndex) => {
            const sameTypeIndex = timeline.tracks
              .slice(0, trackIndex + 1)
              .filter((candidate) => candidate.type === track.type).length - 1;
            const label = trackName(track, sameTypeIndex);
            return (
              <div className="timeline-track-row" key={track.id} data-track-id={track.id}>
                <div className="track-label">
                  <span className={`track-type-icon ${track.type}-track`}>{trackIcon(track.type)}</span>
                  <div><strong>{label.name}</strong><small>{label.short}</small></div>
                  <span className="track-clip-count">{track.clips.length}</span>
                </div>
                <div
                  className={`track-content ${track.type}-content`}
                  style={{
                    width: contentWidth,
                    backgroundSize: `${tickSeconds * pixelsPerSecond}px 100%`
                  }}
                  onClick={(event) => {
                    if (event.target === event.currentTarget) {
                      onSeek(timeFromPointer(event.clientX, event.currentTarget));
                    }
                  }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => addDraggedAsset(event, track)}
                >
                  {[
                    ...track.clips.filter((clip) =>
                      !(drag?.mode === "move" && drag.clip.id === clip.id && drag.previewTrackId !== track.id)
                    ),
                    ...(drag?.mode === "move" &&
                    drag.previewTrackId === track.id &&
                    drag.trackId !== track.id
                      ? [drag.clip]
                      : [])
                  ]
                    .filter((clip) => {
                      const duration = clipDuration(clip);
                      return clip.start + duration >= visibleStart && clip.start <= visibleEnd;
                    })
                    .map((clip) => {
                      const activeDrag = drag?.clip.id === clip.id ? drag : undefined;
                      const start = activeDrag?.previewStart ?? clip.start;
                      const srcIn = activeDrag?.previewSrcIn ?? clip.srcIn;
                      const srcOut = activeDrag?.previewSrcOut ?? clip.srcOut;
                      const width = Math.max(18, ((srcOut - srcIn) / clip.speed) * pixelsPerSecond);
                      const item = mediaById.get(clip.assetId);
                      const caption = track.type === "caption";
                      return (
                        <div
                          key={clip.id}
                          className={`timeline-clip ${track.type}-clip ${selectedClipId === clip.id ? "is-selected" : ""}`}
                          style={{
                            left: start * pixelsPerSecond,
                            width,
                            ...(item?.cover ? { backgroundImage: `linear-gradient(180deg,rgba(17,12,30,.08),rgba(17,12,30,.58)),url("${item.cover}")` } : {})
                          }}
                          onPointerDown={(event) => beginDrag(event, track.id, clip, "move")}
                          onPointerMove={updateDrag}
                          onPointerUp={() => drag && finishDrag(drag)}
                          onPointerCancel={() => setDrag(undefined)}
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedClipId(clip.id);
                          }}
                          title={`${item?.name ?? clip.text ?? clip.assetId} · ${timeLabel(start)} · ${timeLabel(width / pixelsPerSecond)}`}
                        >
                          <span
                            className="clip-handle left"
                            onPointerDown={(event) => beginDrag(event, track.id, clip, "trim-left")}
                          />
                          {track.type === "audio" || track.type === "music" ? (
                            <span className="clip-waveform" aria-hidden="true">
                              {Array.from({ length: Math.min(64, Math.max(12, Math.floor(width / 5))) }, (_, index) => (
                                <i key={index} style={{ height: `${18 + ((index * 29 + clip.id.length * 7) % 76)}%` }} />
                              ))}
                            </span>
                          ) : item?.cover && track.type === "video" ? (
                            <span className="clip-thumbnail-strip" style={{ backgroundImage: `url("${item.cover}")` }} />
                          ) : null}
                          <span className="clip-name">
                            {caption ? clip.text : item?.name ?? clip.assetId}
                          </span>
                          <span
                            className="clip-handle right"
                            onPointerDown={(event) => beginDrag(event, track.id, clip, "trim-right")}
                          />
                        </div>
                      );
                    })}
                  <div
                    className="timeline-playhead"
                    style={{ left: playhead * pixelsPerSecond }}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      onSeek(timeFromPointer(event.clientX, event.currentTarget.parentElement!));
                    }}
                  >
                    <span />
                  </div>
                </div>
              </div>
            );
          })}
          {timeline.tracks.length === 0 && (
            <div className="timeline-empty">
              <AudioLines size={17} /> Add a track, then drag media from the library onto it.
            </div>
          )}
        </div>
      </div>
      <div className="timeline-statusbar">
        <span><span className="status-pulse" /> {media.filter((item) => item.status === "ready").length} media assets ready</span>
        <span className="timeline-status-right">{timeLabel(playhead)} <span className="footer-dot">·</span> {timeline.fps} fps</span>
      </div>
    </section>
  );
}

