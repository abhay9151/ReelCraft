import { useEffect, useRef, useState } from "react";
import { FileVideo2, Pause, Play, Upload, X } from "lucide-react";
import { Button } from "./ui/button";
import { apiRequest } from "../lib/api";

const localStorageKey = "clipforge:multipart-uploads";
const parallelUploads = 3;

type UploadPartState = {
  partNumber: number;
  etag?: string;
};

type UploadSession = {
  assetId: string;
  uploadId: string;
  projectId: string;
  fileName: string;
  fileSize: number;
  lastModified: number;
  contentType: string;
  sourceType: "upload" | "music";
  partSize: number;
  parts: UploadPartState[];
  status: "uploading" | "paused" | "error";
  error?: string;
};

type PartUrl = {
  partNumber: number;
  url: string;
};

type UploadInitResponse = {
  assetId: string;
  uploadId: string;
  partSize: number;
  parts: PartUrl[];
};

type CloudinarySignResponse = {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  resourceType: "image" | "video";
};

type BundledTrack = {
  file: string;
  title: string;
  license: string;
};

function isBundledTrack(value: unknown): value is BundledTrack {
  if (typeof value !== "object" || value === null) return false;
  const track = value as Record<string, unknown>;
  return (
    typeof track.file === "string" &&
    /^[a-zA-Z0-9._-]+$/.test(track.file) &&
    typeof track.title === "string" &&
    typeof track.license === "string"
  );
}

function isUploadSession(value: unknown): value is UploadSession {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const session = value as Record<string, unknown>;
  return (
    typeof session.assetId === "string" &&
    typeof session.uploadId === "string" &&
    typeof session.projectId === "string" &&
    typeof session.fileName === "string" &&
    typeof session.fileSize === "number" &&
    typeof session.lastModified === "number" &&
    typeof session.contentType === "string" &&
    (session.sourceType === undefined ||
      session.sourceType === "upload" ||
      session.sourceType === "music") &&
    typeof session.partSize === "number" &&
    ["uploading", "paused", "error"].includes(String(session.status)) &&
    Array.isArray(session.parts) &&
    session.parts.every((part) => {
      if (typeof part !== "object" || part === null) {
        return false;
      }
      const uploadPart = part as Record<string, unknown>;
      return (
        typeof uploadPart.partNumber === "number" &&
        (uploadPart.etag === undefined || typeof uploadPart.etag === "string")
      );
    })
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Upload failed";
}

export function Uploader({
  projectId,
  sourceType = "upload"
}: {
  projectId: string;
  sourceType?: "upload" | "music";
}) {
  const [sessions, setSessions] = useState<UploadSession[]>([]);
  const [bundledTracks, setBundledTracks] = useState<BundledTrack[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>();
  const [isDragging, setIsDragging] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [notice, setNotice] = useState<string>();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingResumeIdRef = useRef<string | undefined>(undefined);
  const activeFileRef = useRef<File | undefined>(undefined);
  const sessionsRef = useRef<UploadSession[]>([]);
  const pausedRef = useRef(false);
  const runningRef = useRef(false);
  const startingRef = useRef(false);

  function persistSessions(next: UploadSession[]) {
    sessionsRef.current = next;
    setSessions(next);
    try {
      window.localStorage.setItem(localStorageKey, JSON.stringify(next));
    } catch (error) {
      console.error("Could not save multipart upload progress", error);
      setNotice("Upload progress could not be saved in this browser.");
    }
  }

  function updateSession(
    assetId: string,
    update: (session: UploadSession) => UploadSession
  ): UploadSession | undefined {
    let updatedSession: UploadSession | undefined;
    const next = sessionsRef.current.map((session) => {
      if (session.assetId !== assetId) {
        return session;
      }
      updatedSession = update(session);
      return updatedSession;
    });
    if (updatedSession) {
      persistSessions(next);
    }
    return updatedSession;
  }

  function removeSession(assetId: string) {
    persistSessions(
      sessionsRef.current.filter((session) => session.assetId !== assetId)
    );
  }

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(localStorageKey);
      if (!saved) {
        return;
      }
      const parsed: unknown = JSON.parse(saved);
      if (!Array.isArray(parsed) || !parsed.every(isUploadSession)) {
        throw new Error("Saved upload records have an unsupported format");
      }
      const restored = parsed.map((session) =>
        ({
          ...session,
          sourceType: session.sourceType ?? "upload",
          ...(session.status === "uploading" ? { status: "paused" as const } : {})
        })
      );
      sessionsRef.current = restored;
      setSessions(restored);
      if (restored.some((session, index) => session !== parsed[index])) {
        window.localStorage.setItem(localStorageKey, JSON.stringify(restored));
      }
    } catch (error) {
      console.error("Could not restore multipart upload progress", error);
      setNotice("Saved upload progress could not be restored.");
    }
  }, []);

  useEffect(() => {
    let active = true;
    void fetch("/music/manifest.json")
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Bundled music manifest failed (${response.status})`);
        }
        const value: unknown = await response.json();
        if (
          typeof value !== "object" ||
          value === null ||
          !("tracks" in value) ||
          !Array.isArray(value.tracks) ||
          !value.tracks.every(isBundledTrack)
        ) {
          throw new Error("Bundled music manifest has an invalid format");
        }
        if (active) setBundledTracks(value.tracks);
      })
      .catch((error: unknown) => {
        console.error("Could not load bundled royalty-free tracks", error);
        if (active) setNotice("Bundled music is unavailable. You can still upload an audio file.");
      });
    return () => {
      active = false;
    };
  }, []);

  async function runUpload(
    startingSession: UploadSession,
    file: File,
    initialUrls?: PartUrl[]
  ) {
    if (runningRef.current) {
      return;
    }

    runningRef.current = true;
    pausedRef.current = false;
    activeFileRef.current = file;
    setActiveSessionId(startingSession.assetId);
    setIsRunning(true);
    setNotice(undefined);
    updateSession(startingSession.assetId, (session) => ({
      ...session,
      status: "uploading",
      error: undefined
    }));

    try {
      const current = sessionsRef.current.find(
        (session) => session.assetId === startingSession.assetId
      );
      if (!current) {
        throw new Error("Upload session is no longer available");
      }

      const pendingParts = current.parts.filter((part) => !part.etag);
      const urls =
        initialUrls ??
        (pendingParts.length > 0
          ? (await apiRequest<{ parts: PartUrl[] }>("/uploads/parts", {
              method: "POST",
              body: JSON.stringify({
                assetId: current.assetId,
                uploadId: current.uploadId,
                partNumbers: pendingParts.map((part) => part.partNumber)
              })
            })).parts
          : []);
      const urlByPart = new Map(
        urls.map((part) => [part.partNumber, part.url])
      );
      let nextPartIndex = 0;
      let uploadFailed = false;
      let uploadFailure: unknown;

      const uploadWorker = async () => {
        while (!pausedRef.current && !uploadFailed) {
          const part = pendingParts[nextPartIndex];
          nextPartIndex += 1;
          if (!part) {
            return;
          }
          const url = urlByPart.get(part.partNumber);
          if (!url) {
            uploadFailed = true;
            uploadFailure = new Error(
              `No signed URL for part ${part.partNumber}`
            );
            return;
          }

          try {
            const start = (part.partNumber - 1) * current.partSize;
            const end = Math.min(start + current.partSize, file.size);
            const response = await fetch(url, {
              method: "PUT",
              headers: { "Content-Type": current.contentType },
              body: file.slice(start, end)
            });
            if (!response.ok) {
              throw new Error(
                `Part ${part.partNumber} upload failed (${response.status})`
              );
            }
            const etag = response.headers.get("ETag");
            if (!etag) {
              throw new Error(
                "The bucket did not expose the ETag response header; check its CORS configuration"
              );
            }
            updateSession(current.assetId, (session) => ({
              ...session,
              parts: session.parts.map((savedPart) =>
                savedPart.partNumber === part.partNumber
                  ? { ...savedPart, etag }
                  : savedPart
              )
            }));
          } catch (error) {
            uploadFailed = true;
            uploadFailure = error;
          }
        }
      };

      await Promise.all(
        Array.from(
          { length: Math.min(parallelUploads, pendingParts.length) },
          () => uploadWorker()
        )
      );

      if (uploadFailed) {
        throw uploadFailure;
      }
      if (pausedRef.current) {
        updateSession(current.assetId, (session) => ({
          ...session,
          status: "paused"
        }));
        return;
      }

      const completedSession = sessionsRef.current.find(
        (session) => session.assetId === current.assetId
      );
      if (
        !completedSession ||
        completedSession.parts.some((part) => !part.etag)
      ) {
        throw new Error("One or more upload parts are incomplete");
      }

      await apiRequest("/uploads/complete", {
        method: "POST",
        body: JSON.stringify({
          assetId: completedSession.assetId,
          uploadId: completedSession.uploadId,
          parts: completedSession.parts.map((part) => ({
            partNumber: part.partNumber,
            etag: part.etag
          }))
        })
      });
      removeSession(completedSession.assetId);
      setActiveSessionId(undefined);
      activeFileRef.current = undefined;
      setNotice(`${file.name} uploaded successfully.`);
    } catch (error) {
      const message = errorMessage(error);
      updateSession(startingSession.assetId, (session) => ({
        ...session,
        status: "error",
        error: message
      }));
      setNotice(message);
    } finally {
      runningRef.current = false;
      setIsRunning(false);
    }
  }

  async function startUpload(file: File) {
    if (startingRef.current || runningRef.current) {
      return;
    }
    startingRef.current = true;
    setIsStarting(true);
    setNotice(undefined);
    try {
      if (file.size <= 250 * 1024 * 1024) {
        let cloudinarySigned = false;
        try {
          const signed = await apiRequest<CloudinarySignResponse>("/uploads/cloudinary/sign", {
            method: "POST",
            body: JSON.stringify({
              projectId,
              fileName: file.name,
              contentType: file.type || "application/octet-stream",
              fileSize: file.size,
              sourceType
            })
          });
          cloudinarySigned = true;
          const form = new FormData();
          form.append("file", file);
          form.append("api_key", signed.apiKey);
          form.append("timestamp", String(signed.timestamp));
          form.append("signature", signed.signature);
          form.append("folder", signed.folder);
          const cloudinaryResponse = await fetch(
            `https://api.cloudinary.com/v1_1/${encodeURIComponent(signed.cloudName)}/${signed.resourceType}/upload`,
            { method: "POST", body: form }
          );
          if (!cloudinaryResponse.ok) {
            const body = await cloudinaryResponse.text();
            throw new Error(`Cloudinary upload failed (${cloudinaryResponse.status}): ${body.slice(0, 300)}`);
          }
          const uploaded = await cloudinaryResponse.json() as {
            public_id: string;
            secure_url: string;
            bytes: number;
            format?: string;
          };
          await apiRequest("/uploads/cloudinary/complete", {
            method: "POST",
            body: JSON.stringify({
              projectId,
              fileName: file.name,
              contentType: file.type || "application/octet-stream",
              fileSize: file.size,
              sourceType,
              publicId: uploaded.public_id,
              secureUrl: uploaded.secure_url,
              bytes: uploaded.bytes,
              format: uploaded.format
            })
          });
          setNotice("Upload complete.");
          return;
        } catch (error) {
          if (cloudinarySigned) throw error;
        }
      }
      const upload = await apiRequest<UploadInitResponse>("/uploads/init", {
        method: "POST",
        body: JSON.stringify({
          projectId,
          fileName: file.name,
          contentType: file.type || "application/octet-stream",
          fileSize: file.size,
          sourceType
        })
      });
      const session: UploadSession = {
        assetId: upload.assetId,
        uploadId: upload.uploadId,
        projectId,
        fileName: file.name,
        fileSize: file.size,
        lastModified: file.lastModified,
        contentType: file.type || "application/octet-stream",
        sourceType,
        partSize: upload.partSize,
        parts: upload.parts.map(({ partNumber }) => ({ partNumber })),
        status: "uploading"
      };
      persistSessions([...sessionsRef.current, session]);
      await runUpload(session, file, upload.parts);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      startingRef.current = false;
      setIsStarting(false);
    }
  }

  function handleFile(file?: File) {
    if (!file) {
      return;
    }
    const resumeId = pendingResumeIdRef.current;
    if (resumeId) {
      pendingResumeIdRef.current = undefined;
      const session = sessionsRef.current.find(
        (saved) => saved.assetId === resumeId
      );
      if (
        !session ||
        session.fileName !== file.name ||
        session.fileSize !== file.size ||
        session.lastModified !== file.lastModified
      ) {
        setNotice("Choose the same file to resume this upload.");
        return;
      }
      void runUpload(session, file);
      return;
    }
    void startUpload(file);
  }

  async function importBundledTrack(track: BundledTrack) {
    try {
      const response = await fetch(`/music/${encodeURIComponent(track.file)}`);
      if (!response.ok) {
        throw new Error(`Bundled track download failed (${response.status})`);
      }
      const file = new File([await response.blob()], track.file, {
        type: "audio/mpeg"
      });
      await startUpload(file);
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }

  function pauseUpload() {
    pausedRef.current = true;
    if (activeSessionId) {
      updateSession(activeSessionId, (session) => ({
        ...session,
        status: "paused"
      }));
    }
  }

  function resumeUpload(session: UploadSession) {
    if (runningRef.current || startingRef.current) {
      return;
    }
    if (
      activeSessionId === session.assetId &&
      activeFileRef.current
    ) {
      void runUpload(session, activeFileRef.current);
      return;
    }
    pendingResumeIdRef.current = session.assetId;
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
      fileInputRef.current.click();
    }
  }

  async function abortUpload(session: UploadSession) {
    try {
      await apiRequest<void>("/uploads/abort", {
        method: "POST",
        body: JSON.stringify({
          assetId: session.assetId,
          uploadId: session.uploadId
        })
      });
      removeSession(session.assetId);
      setNotice(`${session.fileName} upload was cancelled.`);
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }

  const visibleSessions = sessions.filter(
    (session) => session.projectId === projectId
  );

  return (
    <section className="w-full max-w-3xl rounded-xl border bg-muted/20 p-5 text-left">
      <div className="mb-4">
        <h2 className="text-lg font-semibold">
          {sourceType === "music" ? "Add music" : "Upload media"}
        </h2>
        <p className="text-sm text-muted-foreground">
          Large files upload in 10 MB parts. You can pause and resume later.
        </p>
      </div>

      <div
        className={`rounded-lg border border-dashed p-8 text-center transition-colors ${
          isDragging ? "border-primary bg-primary/10" : "border-border"
        }`}
        onDragOver={(event) => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setIsDragging(false);
          handleFile(event.dataTransfer.files[0]);
        }}
      >
        <Upload className="mx-auto mb-3 h-7 w-7 text-primary" aria-hidden="true" />
        <p className="mb-3 text-sm text-muted-foreground">
          {sourceType === "music"
            ? "Drag an audio file here, or choose a track."
            : "Drag a video or audio file here, or choose a file."}
        </p>
        <input
          ref={fileInputRef}
          className="hidden"
          type="file"
          accept={sourceType === "music" ? "audio/*" : "video/*,audio/*"}
          onChange={(event) => {
            handleFile(event.currentTarget.files?.[0]);
            event.currentTarget.value = "";
          }}
        />
        <Button
          type="button"
          variant="outline"
          disabled={isStarting || isRunning}
          onClick={() => fileInputRef.current?.click()}
        >
          Choose file
        </Button>
      </div>

      {sourceType === "music" && (
        <div className="mt-5">
          <h3 className="mb-2 text-sm font-medium">Bundled royalty-free tracks</h3>
          {bundledTracks.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No tracks are bundled yet. Add licensed audio to apps/web/public/music and list it in manifest.json.
            </p>
          ) : (
            <ul className="space-y-2">
              {bundledTracks.map((track) => (
                <li key={track.file} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                  <span className="min-w-0">
                    <strong className="block truncate text-xs">{track.title}</strong>
                    <small className="text-muted-foreground">{track.license}</small>
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isStarting || isRunning}
                    onClick={() => void importBundledTrack(track)}
                  >
                    Add
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {notice && (
        <p role="status" className="mt-4 text-sm text-muted-foreground">
          {notice}
        </p>
      )}

      {visibleSessions.length > 0 && (
        <ul className="mt-5 space-y-3">
          {visibleSessions.map((session) => {
            const completedParts = session.parts.filter((part) => part.etag).length;
            const uploadedBytes = session.parts.reduce((sum, part) => {
              if (!part.etag) {
                return sum;
              }
              const start = (part.partNumber - 1) * session.partSize;
              return sum + Math.min(session.partSize, session.fileSize - start);
            }, 0);
            const progress = Math.round((uploadedBytes / session.fileSize) * 100);
            const active = session.assetId === activeSessionId && isRunning;
            return (
              <li
                key={session.assetId}
                className="rounded-lg border bg-background p-4"
              >
                <div className="flex items-start gap-3">
                  <FileVideo2
                    className="mt-0.5 h-5 w-5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="truncate text-sm font-medium">
                        {session.fileName}
                      </p>
                      <span className="text-xs text-muted-foreground">
                        {formatBytes(session.fileSize)}
                      </span>
                    </div>
                    <div
                      className="mt-3 h-2 overflow-hidden rounded-full bg-muted"
                      role="progressbar"
                      aria-label={`${session.fileName} upload progress`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={progress}
                    >
                      <div
                        className="h-full bg-primary transition-[width]"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-muted-foreground">
                        {completedParts} / {session.parts.length} parts ·{" "}
                        {session.error ?? (active ? "Uploading" : "Paused")}
                      </p>
                      <div className="flex gap-2">
                        {active ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={pauseUpload}
                          >
                            <Pause className="h-4 w-4" aria-hidden="true" />
                            Pause
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isRunning || isStarting}
                            onClick={() => resumeUpload(session)}
                          >
                            <Play className="h-4 w-4" aria-hidden="true" />
                            Resume
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={isRunning || isStarting}
                          aria-label={`Cancel ${session.fileName} upload`}
                          onClick={() => void abortUpload(session)}
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                          Cancel
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
