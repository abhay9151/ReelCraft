import { useEffect, useMemo, useRef } from "react";
import type { Timeline, TimelineClip } from "@clipforge/shared";
import type { TimelineMedia } from "./TimelineEditor";

type PreviewPlayerProps = {
  timeline: Timeline;
  media: TimelineMedia[];
  time: number;
  playing: boolean;
  fallbackCover: string;
  onSeek: (time: number) => void;
  onPlaybackError: (message: string) => void;
};

function clipEnd(clip: TimelineClip) {
  return clip.start + (clip.srcOut - clip.srcIn) / clip.speed;
}

export function PreviewPlayer({
  timeline,
  media,
  time,
  playing,
  fallbackCover,
  onSeek,
  onPlaybackError
}: PreviewPlayerProps) {
  const firstVideo = useRef<HTMLVideoElement>(null);
  const secondVideo = useRef<HTMLVideoElement>(null);
  const overlayVideos = useRef(new Map<string, HTMLVideoElement>());
  const reportedErrors = useRef(new Set<string>());
  const videoTracks = useMemo(
    () => timeline.tracks.filter((track) => track.type === "video"),
    [timeline.tracks]
  );
  const clips = useMemo(
    () => [...(videoTracks[0]?.clips ?? [])]
      .sort((left, right) => left.start - right.start),
    [videoTracks]
  );
  const mediaById = useMemo(
    () => new Map(media.filter((item) => item.assetId).map((item) => [item.assetId!, item])),
    [media]
  );
  const activeIndex = clips.findIndex((clip) => time >= clip.start && time < clipEnd(clip));
  const activeClip = activeIndex >= 0 ? clips[activeIndex] : undefined;
  const nextClip = activeIndex >= 0 ? clips[activeIndex + 1] : clips.find((clip) => clip.start > time);
  const activeUrl = activeClip ? mediaById.get(activeClip.assetId)?.proxyUrl : undefined;
  const nextUrl = nextClip ? mediaById.get(nextClip.assetId)?.proxyUrl : undefined;
  const activeSlot = activeIndex >= 0 ? activeIndex % 2 : 0;
  const urls = activeSlot === 0 ? [activeUrl, nextUrl] : [nextUrl, activeUrl];
  const activeElement = activeSlot === 0 ? firstVideo : secondVideo;
  const activeOverlays = useMemo(
    () => videoTracks.slice(1).flatMap((track) =>
      track.clips.filter((clip) => time >= clip.start && time < clipEnd(clip))
    ),
    [time, videoTracks]
  );

  useEffect(() => {
    const video = activeElement.current;
    if (!video || !activeClip || !activeUrl) return;
    const sourceTime = activeClip.srcIn + (time - activeClip.start) * activeClip.speed;
    if (Number.isFinite(sourceTime) && Math.abs(video.currentTime - sourceTime) > 0.35) {
      video.currentTime = sourceTime;
    }
    if (playing) {
      void video.play().catch((error: unknown) => {
        if (reportedErrors.current.has(activeUrl)) return;
        reportedErrors.current.add(activeUrl);
        onPlaybackError(error instanceof Error ? `Preview playback failed: ${error.message}` : "Preview playback failed.");
      });
    } else {
      video.pause();
    }
  }, [activeClip, activeElement, activeUrl, onPlaybackError, playing, time]);

  useEffect(() => {
    const activeIds = new Set(activeOverlays.map((clip) => clip.id));
    for (const [clipId, video] of overlayVideos.current) {
      if (!activeIds.has(clipId)) video.pause();
    }
    for (const clip of activeOverlays) {
      const video = overlayVideos.current.get(clip.id);
      const url = mediaById.get(clip.assetId)?.proxyUrl;
      if (!video || !url) continue;
      const sourceTime = clip.srcIn + (time - clip.start) * clip.speed;
      if (Math.abs(video.currentTime - sourceTime) > 0.35) {
        video.currentTime = sourceTime;
      }
      if (playing) {
        void video.play().catch((error: unknown) => {
          if (reportedErrors.current.has(url)) return;
          reportedErrors.current.add(url);
          onPlaybackError(error instanceof Error ? `Overlay preview failed: ${error.message}` : "Overlay preview failed.");
        });
      } else {
        video.pause();
      }
    }
  }, [activeOverlays, mediaById, onPlaybackError, playing, time]);

  function overlayOpacity(clip: TimelineClip): number {
    const end = clipEnd(clip);
    const fadeIn = clip.fadeIn ?? 0;
    const fadeOut = clip.fadeOut ?? 0;
    const fadeInOpacity = fadeIn > 0 ? Math.min(1, (time - clip.start) / fadeIn) : 1;
    const fadeOutOpacity = fadeOut > 0 ? Math.min(1, (end - time) / fadeOut) : 1;
    return Math.max(0, Math.min(fadeInOpacity, fadeOutOpacity));
  }

  function updateFromVideo(video: HTMLVideoElement) {
    if (!activeClip || !Number.isFinite(video.currentTime)) return;
    const timelineTime = activeClip.start + (video.currentTime - activeClip.srcIn) / activeClip.speed;
    if (Math.abs(timelineTime - time) > 0.12) {
      onSeek(Math.max(activeClip.start, Math.min(clipEnd(activeClip), timelineTime)));
    }
    if (video.currentTime >= activeClip.srcOut - 0.04) {
      const next = clips[activeIndex + 1];
      if (next) onSeek(next.start);
    }
  }

  return (
    <div className="preview-media-stack">
      {!activeUrl && (
        <img className="preview-fallback-image" src={fallbackCover} alt="" />
      )}
      {[firstVideo, secondVideo].map((ref, index) => (
        <video
          key={index}
          ref={ref}
          className={`preview-video ${index === activeSlot && activeUrl ? "is-active" : ""}`}
          src={urls[index] || undefined}
          preload="auto"
          playsInline
          style={timeline.height > timeline.width || (index === activeSlot ? activeClip?.cropX : nextClip?.cropX) !== undefined
            ? {
                objectFit: "cover",
                objectPosition: `${((index === activeSlot ? activeClip?.cropX : nextClip?.cropX) ?? 0.5) * 100}% center`
              }
            : undefined}
          onTimeUpdate={(event) => {
            if (index === activeSlot) updateFromVideo(event.currentTarget);
          }}
          onEnded={() => {
            const next = clips[activeIndex + 1];
            if (next) onSeek(next.start);
          }}
          onError={() => {
            if (!urls[index] || reportedErrors.current.has(urls[index]!)) return;
            reportedErrors.current.add(urls[index]!);
            onPlaybackError("Could not load this proxy video.");
          }}
        />
      ))}
      {videoTracks.slice(1).flatMap((track) => track.clips).map((clip) => {
        const url = mediaById.get(clip.assetId)?.proxyUrl;
        if (!url) return null;
        return (
          <video
            key={clip.id}
            ref={(element) => {
              if (element) overlayVideos.current.set(clip.id, element);
              else overlayVideos.current.delete(clip.id);
            }}
            className="preview-video preview-overlay-video"
            src={url}
            preload="auto"
            playsInline
            muted
            style={{ opacity: activeOverlays.some((active) => active.id === clip.id)
              ? overlayOpacity(clip)
              : 0,
            ...(timeline.height > timeline.width || clip.cropX !== undefined
              ? {
                  objectFit: "cover",
                  objectPosition: `${(clip.cropX ?? 0.5) * 100}% center`
                }
              : {}) }}
          />
        );
      })}
    </div>
  );
}
