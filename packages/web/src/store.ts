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

const DEFAULT_BASE_URL = "https://agent-coordinator.kevin-c73.workers.dev";
const DEFAULT_MODEL =
  "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo";
const DEFAULT_REPO = "octocat/Hello-World";

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      apiKey: "",
      baseUrl: DEFAULT_BASE_URL,
      repo: DEFAULT_REPO,
      branch: "master",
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
        set({ apiKey: "" });
      },
    }),
    {
      name: "agent-coordinator-web",
      version: 1,
    },
  ),
);
