import {
  realtimeEventSchema,
  type RealtimeEvent
} from "@clipforge/shared";

const apiBaseUrl = import.meta.env.VITE_API_URL
  ?? import.meta.env.VITE_API_BASE_URL
  ?? "http://localhost:3000";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function apiRequest<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const response = await fetch(new URL(path, apiBaseUrl), {
    ...init,
    credentials: "include",
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers
    }
  });
  const responseText = await response.text();
  let responseBody: unknown;
  if (responseText) {
    try {
      responseBody = JSON.parse(responseText) as unknown;
    } catch {
      responseBody = responseText;
    }
  }

  if (!response.ok) {
    const message =
      typeof responseBody === "object" &&
      responseBody !== null &&
      "error" in responseBody &&
      typeof responseBody.error === "string"
        ? responseBody.error
        : `Request failed with status ${response.status}`;
    throw new ApiError(response.status, message);
  }
  return responseBody as T;
}

export function connectProjectRealtime(
  projectId: string,
  onEvent: (event: RealtimeEvent) => void
): () => void {
  const url = new URL(apiBaseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/";
  url.search = "";
  url.hash = "";

  const socket = new WebSocket(url);
  socket.addEventListener("open", () => {
    socket.send(JSON.stringify({ type: "join", projectId }));
  });
  socket.addEventListener("message", (message) => {
    let decoded: unknown;
    try {
      decoded = JSON.parse(String(message.data)) as unknown;
    } catch (error) {
      console.error("Ignoring malformed realtime message", error);
      return;
    }

    if (
      typeof decoded === "object" &&
      decoded !== null &&
      "type" in decoded &&
      (decoded.type === "connected" || decoded.type === "error")
    ) {
      if (decoded.type === "error") {
        console.error("Realtime server error", decoded);
      }
      return;
    }
    const parsed = realtimeEventSchema.safeParse(decoded);
    if (!parsed.success) {
      console.error("Ignoring invalid realtime event", parsed.error.flatten());
      return;
    }
    onEvent(parsed.data);
  });
  socket.addEventListener("error", (error) => {
    console.error("Project realtime connection failed", error);
  });

  return () => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "leave", projectId }));
    }
    socket.close();
  };
}

export type ProjectSummary = {
  _id: string;
  name: string;
};

const activeProjectKey = "clipforge:active-project";
let activeProjectPromise: Promise<string> | undefined;

export function resolveActiveProject(): Promise<string> {
  if (!activeProjectPromise) {
    activeProjectPromise = (async () => {
      const savedId = window.localStorage.getItem(activeProjectKey);
      if (savedId) {
        try {
          await apiRequest(`/projects/${encodeURIComponent(savedId)}`);
          return savedId;
        } catch (error) {
          if (!(error instanceof ApiError) || error.status !== 404) {
            throw error;
          }
        }
      }

      const projects = await apiRequest<ProjectSummary[]>("/projects");
      const project = projects[0] ??
        await apiRequest<ProjectSummary>("/projects", {
          method: "POST",
          body: JSON.stringify({ name: "My ReelCraft Project" })
        });
      window.localStorage.setItem(activeProjectKey, project._id);
      return project._id;
    })().catch((error: unknown) => {
      activeProjectPromise = undefined;
      throw error;
    });
  }
  return activeProjectPromise;
}

export async function createProject(name: string): Promise<ProjectSummary> {
  const project = await apiRequest<ProjectSummary>("/projects", {
    method: "POST",
    body: JSON.stringify({ name })
  });
  window.localStorage.setItem(activeProjectKey, project._id);
  activeProjectPromise = Promise.resolve(project._id);
  return project;
}
