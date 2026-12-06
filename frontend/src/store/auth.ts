import { create } from "zustand";

export type AuthUser = {
  _id: string;
  name: string;
  email: string;
  avatarUrl?: string;
};

type AuthState = {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  signup: (name: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  fetchMe: () => Promise<void>;
};

const apiUrl = import.meta.env.VITE_API_URL
  ?? import.meta.env.VITE_API_BASE_URL
  ?? "http://localhost:3000";

async function readAuthResponse(response: Response): Promise<{ user: AuthUser }> {
  const body = await response.json().catch(() => null) as { user?: AuthUser; error?: string } | null;
  if (!response.ok) {
    throw new Error(body?.error || "Authentication request failed");
  }
  if (!body?.user) {
    throw new Error("Authentication response did not include a user");
  }
  return { user: body.user };
}

async function authFetch(path: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 20_000);
  try {
    return await fetch(`${apiUrl}${path}`, {
      ...init,
      credentials: "include",
      signal: controller.signal
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("The request took too long. Please try again.");
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  loading: false,
  login: async (email, password) => {
    set({ loading: true });
    try {
      const response = await authFetch("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
      });
      const result = await readAuthResponse(response);
      set({ user: result.user, loading: false });
    } catch (error) {
      set({ loading: false });
      throw error;
    }
  },
  signup: async (name, email, password) => {
    set({ loading: true });
    try {
      const response = await authFetch("/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password })
      });
      const result = await readAuthResponse(response);
      set({ user: result.user, loading: false });
    } catch (error) {
      set({ loading: false });
      throw error;
    }
  },
  logout: async () => {
    await fetch(`${apiUrl}/auth/logout`, {
      method: "POST",
      credentials: "include"
    });
    set({ user: null, loading: false });
  },
  fetchMe: async () => {
    set({ loading: true });
    try {
      const response = await fetch(`${apiUrl}/auth/me`, { credentials: "include" });
      if (!response.ok) {
        set({ user: null, loading: false });
        return;
      }
      const body = await response.json() as { user: AuthUser };
      set({ user: body.user, loading: false });
    } catch {
      set({ user: null, loading: false });
    }
  }
}));
