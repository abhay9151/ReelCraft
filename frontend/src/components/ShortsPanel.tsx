import { useEffect, useState } from "react";
import { Download, Film, LoaderCircle, Sparkles, X } from "lucide-react";
import type { MockProject } from "../data/mock";
import { apiRequest } from "../lib/api";
import { Button } from "./ui/button";

type ShortItem = {
  projectId: string;
  name: string;
  title: string;
  hook?: string;
  score: number;
  reason: string;
  sourceStart?: number;
  sourceEnd?: number;
  timelineVersion: number;
  previewUrl?: string;
};
type TimelineResponse = { version: number };
type ExportStatus = "queued" | "processing" | "completed" | "failed";
type ExportJob = {
  renderJobId: string;
  status: ExportStatus;
  progress: number;
  downloadUrl?: string;
  error?: string;
};
type RenderResponse = {
  renderJobId: string;
  status: ExportStatus;
  progress: number;
  downloadUrl?: string;
  error?: string;
};

function durationLabel(start?: number, end?: number): string {
  if (start === undefined || end === undefined) return "Vertical · 9:16";
  const duration = Math.max(0, Math.round(end - start));
  return `${String(Math.floor(duration / 60)).padStart(2, "0")}:${String(duration % 60).padStart(2, "0")}`;
}

export function ShortsPanel({
  projectId,
  onClose,
  onEdit,
  onToast
}: {
  projectId: string;
  onClose: () => void;
  onEdit: (project: MockProject) => void;
  onToast: (message: string) => void;
}) {
  const [shorts, setShorts] = useState<ShortItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string>();
  const [exports, setExports] = useState<Record<string, ExportJob>>({});
  const [exporting, setExporting] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(undefined);
    void apiRequest<ShortItem[]>(`/projects/${projectId}/shorts`)
      .then((items) => {
        if (active) setShorts(items);
      })
      .catch((requestError: unknown) => {
        if (active) {
          setError(requestError instanceof Error ? requestError.message : "Could not load generated Shorts.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const activeExports = Object.entries(exports).filter(([, job]) =>
      job.status === "queued" || job.status === "processing"
    );
    if (activeExports.length === 0) return;
    let active = true;
    const timers = activeExports.map(([shortId, job]) => {
      const poll = async () => {
        try {
          const status = await apiRequest<RenderResponse>(
            `/api/jobs/render/${encodeURIComponent(job.renderJobId)}`
          );
          if (!active) return;
          setExports((current) => ({
            ...current,
            [shortId]: {
              renderJobId: status.renderJobId,
              status: status.status,
              progress: status.progress,
              ...(status.downloadUrl ? { downloadUrl: status.downloadUrl } : {}),
              ...(status.error ? { error: status.error } : {})
            }
          }));
        } catch (requestError) {
          if (!active) return;
          const message = requestError instanceof Error ? requestError.message : "Could not check export progress.";
          setExports((current) => ({
            ...current,
            [shortId]: { ...job, status: "failed", error: message }
          }));
        }
      };
      void poll();
      return window.setInterval(() => void poll(), 1200);
    });
    return () => {
      active = false;
      timers.forEach(window.clearInterval);
    };
  }, [exports]);

  async function generateShorts() {
    setGenerating(true);
    setError(undefined);
    try {
      const response = await apiRequest<{ shorts: ShortItem[] }>(
        `/projects/${projectId}/shorts/generate`,
        { method: "POST", body: JSON.stringify({}) }
      );
      setShorts(response.shorts);
      onToast("Three Shorts are ready to edit or export.");
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : "Short generation failed.";
      setError(message);
      onToast(`Could not generate Shorts: ${message}`);
    } finally {
      setGenerating(false);
    }
  }

  async function exportShort(short: ShortItem) {
    setExporting((current) => [...new Set([...current, short.projectId])]);
    try {
      const timeline = await apiRequest<TimelineResponse>(
        `/projects/${short.projectId}/timeline`
      );
      const job = await apiRequest<{ renderJobId: string }>("/api/jobs/render", {
        method: "POST",
        body: JSON.stringify({
          projectId: short.projectId,
          version: timeline.version,
          resolution: "1080p",
          format: "mp4"
        })
      });
      setExports((current) => ({
        ...current,
        [short.projectId]: {
          renderJobId: job.renderJobId,
          status: "queued",
          progress: 0
        }
      }));
      onToast(`Export started for "${short.title}".`);
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : "Could not start the Short export.";
      setExports((current) => ({
        ...current,
        [short.projectId]: {
          renderJobId: "",
          status: "failed",
          progress: 0,
          error: message
        }
      }));
      onToast(`Export failed: ${message}`);
    } finally {
      setExporting((current) => current.filter((id) => id !== short.projectId));
    }
  }

  function editShort(short: ShortItem) {
    onEdit({
      id: short.projectId,
      name: short.title,
      updated: "Generated just now",
      duration: durationLabel(0, short.sourceEnd === undefined || short.sourceStart === undefined
        ? undefined
        : short.sourceEnd - short.sourceStart),
      clips: 1,
      cover: short.previewUrl ?? "",
      accent: "violet"
    });
    onClose();
  }

  return (
    <div className="shorts-modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="shorts-modal" role="dialog" aria-modal="true" aria-labelledby="shorts-title">
        <header className="shorts-modal-header">
          <div className="shorts-heading-mark"><Sparkles size={18} /></div>
          <div>
            <div className="section-kicker">AI STORY CUTS</div>
            <h2 id="shorts-title">Generate Shorts</h2>
            <p>Three vertical highlights, ready for captions, reframing, and export.</p>
          </div>
          <button type="button" className="icon-button" aria-label="Close Shorts" onClick={onClose}>
            <X size={18} />
          </button>
        </header>

        <div className="shorts-modal-actions">
          <span><Film size={14} /> 20–45 seconds · 9:16 · 1080 × 1920</span>
          <Button onClick={() => void generateShorts()} disabled={generating}>
            {generating ? <LoaderCircle className="spin" size={15} /> : <Sparkles size={15} />}
            {generating ? "Finding highlights…" : "Generate 3 Shorts"}
          </Button>
        </div>

        {error && <div className="shorts-error" role="alert">{error}</div>}
        {loading ? (
          <div className="shorts-empty"><LoaderCircle className="spin" size={22} /> Loading generated Shorts…</div>
        ) : shorts.length === 0 ? (
          <div className="shorts-empty">
            <Sparkles size={26} />
            <strong>Find the moments worth sharing</strong>
            <span>ReelCraft will score transcript highlights and build each as an editable vertical project.</span>
          </div>
        ) : (
          <div className="shorts-card-grid">
            {shorts.map((short, index) => {
              const exportJob = exports[short.projectId];
              return (
                <article className="short-card" key={short.projectId}>
                  <div className="short-card-preview">
                    {short.previewUrl ? (
                      <video
                        src={short.previewUrl}
                        muted
                        playsInline
                        autoPlay
                        preload="metadata"
                        onLoadedMetadata={(event) => {
                          event.currentTarget.currentTime = short.sourceStart ?? 0;
                        }}
                        onTimeUpdate={(event) => {
                          if (short.sourceEnd !== undefined && event.currentTarget.currentTime >= short.sourceEnd) {
                            event.currentTarget.currentTime = short.sourceStart ?? 0;
                          }
                        }}
                      />
                    ) : (
                      <div className="short-preview-placeholder"><Film size={24} /></div>
                    )}
                    <span className="short-number">SHORT {String(index + 1).padStart(2, "0")}</span>
                    <span className="short-duration">{durationLabel(short.sourceStart, short.sourceEnd)}</span>
                    <span className="short-preview-title">{short.title}</span>
                    {short.hook && <span className="short-preview-caption">{short.hook}</span>}
                  </div>
                  <div className="short-card-copy">
                    <div className="short-score"><Sparkles size={13} /> {short.score}<span> / 100</span></div>
                    <h3>{short.title}</h3>
                    <p>{short.reason}</p>
                  </div>
                  {exportJob && (exportJob.status === "queued" || exportJob.status === "processing") && (
                    <div className="short-export-progress" aria-live="polite">
                      <span>{exportJob.status === "queued" ? "Queued" : `Rendering ${exportJob.progress}%`}</span>
                      <div><i style={{ width: `${exportJob.progress}%` }} /></div>
                    </div>
                  )}
                  {exportJob?.error && <p className="short-export-error">{exportJob.error}</p>}
                  <div className="short-card-actions">
                    <Button variant="outline" onClick={() => editShort(short)}>Edit</Button>
                    {exportJob?.downloadUrl ? (
                      <a className="button-primary short-download" href={exportJob.downloadUrl} download>
                        <Download size={14} /> Download
                      </a>
                    ) : (
                      <Button
                        onClick={() => void exportShort(short)}
                          disabled={exporting.includes(short.projectId) || exportJob?.status === "queued" || exportJob?.status === "processing"}
                      >
                          {exporting.includes(short.projectId)
                            ? <LoaderCircle className="spin" size={14} />
                            : <Download size={14} />}
                          {exportJob?.status === "failed" ? "Retry export" : "Export"}
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
