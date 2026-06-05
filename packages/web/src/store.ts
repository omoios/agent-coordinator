import { create } from "zustand";
import { persist } from "zustand/middleware";

interface AppState {
  apiKey: string;
  baseUrl: string;
  repo: string;
  branch: string;
  model: string;
  setApiKey(key: string): void;
  setBaseUrl(url: string): void;
  setRepo(repo: string): void;
  setBranch(branch: string): void;
  setModel(model: string): void;
  signOut(): void;
}

// Environment-aware defaults — all overridable via VITE_* env vars at build
// time. Local dev gets the local worker; production deployments configure via
// a .env file or CI. No hardcoded personal worker URL or provider bias.
const DEFAULT_BASE_URL =
  (import.meta.env.VITE_BASE_URL as string | undefined) ??
  "http://localhost:8789";
const DEFAULT_MODEL = (import.meta.env.VITE_MODEL as string | undefined) ?? "";
const DEFAULT_REPO = (import.meta.env.VITE_REPO as string | undefined) ?? "";
const DEFAULT_BRANCH =
  (import.meta.env.VITE_BRANCH as string | undefined) ?? "master";

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      apiKey: "",
      baseUrl: DEFAULT_BASE_URL,
      repo: DEFAULT_REPO,
      branch: DEFAULT_BRANCH,
      model: DEFAULT_MODEL,
      setApiKey(apiKey) {
        set({ apiKey });
      },
      setBaseUrl(baseUrl) {
        set({ baseUrl });
      },
      setRepo(repo) {
        set({ repo });
      },
      setBranch(branch) {
        set({ branch });
      },
      setModel(model) {
        set({ model });
      },
      signOut() {
        // Reset every persisted field to its default so no stale tenant
        // config (baseUrl/repo/branch/model) leaks into the next session.
        set({
          apiKey: "",
          baseUrl: DEFAULT_BASE_URL,
          repo: DEFAULT_REPO,
          branch: DEFAULT_BRANCH,
          model: DEFAULT_MODEL,
        });
      },
    }),
    {
      // Persist key is web-specific so it never collides with packages/chat
      // even when both SPAs are served from the same origin.
      name: "agent-coordinator-web",
      // Bumped 1 → 2 because the old defaults pointed at a personal prod
      // worker URL. The migrate hook preserves any user-chosen values.
      version: 2,
      migrate: (persistedState) => persistedState as AppState,
    },
  ),
);
