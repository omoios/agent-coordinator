import { create } from "zustand";
import { persist } from "zustand/middleware";
import { createRepo, getGithubStatus, listRepos } from "../lib/control-plane.js";
import type { GithubStatus, UserRepo } from "../lib/control-plane.js";
import { DEMO_REPOS } from "../lib/demo-data.js";

const DEMO_MODE = import.meta.env.VITE_CHAT_MODE !== "real";

export interface ReposStoreState {
  repos: UserRepo[];
  githubStatus: GithubStatus | null;
  loading: boolean;
  error: string | null;
  fetchRepos: () => Promise<void>;
  createRepo: (input: { name: string; private?: boolean }) => Promise<void>;
  fetchGithubStatus: () => Promise<void>;
  clearError: () => void;
}

function mapDemoRepos(): UserRepo[] {
  return DEMO_REPOS.map((repo, index) => ({
    id: index + 1,
    name: repo.id,
    fullName: repo.fullName,
    private: false,
    htmlUrl: `https://github.com/${repo.fullName}`,
    description: repo.note ?? repo.lastTask ?? null,
    defaultBranch: repo.branch,
    updatedAt: null,
  }));
}

function getDemoGithubStatus(): GithubStatus {
  return {
    linked: true,
    accountId: "demo-account",
    scope: "repo",
    expiresAt: null,
  };
}

export const useReposStore = create<ReposStoreState>()(
  persist(
    (set) => ({
      repos: DEMO_MODE ? mapDemoRepos() : [],
      githubStatus: DEMO_MODE ? getDemoGithubStatus() : null,
      loading: false,
      error: null,

      async fetchRepos() {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            set({ repos: mapDemoRepos(), loading: false });
            return;
          }

          const { repos } = await listRepos();
          set({ repos, loading: false });
        } catch (error) {
          set({
            loading: false,
            error: error instanceof Error ? error.message : "Could not load repositories",
          });
        }
      },

      async createRepo(input) {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            const repo: UserRepo = {
              id: Date.now(),
              name: input.name,
              fullName: `${getDemoGithubStatus().accountId}/${input.name}`,
              private: input.private ?? true,
              htmlUrl: `https://github.com/${getDemoGithubStatus().accountId}/${input.name}`,
              description: null,
              defaultBranch: "main",
              updatedAt: new Date().toISOString(),
            };
            set((state) => ({
              repos: [repo, ...state.repos],
              loading: false,
            }));
            return;
          }

          const { repo } = await createRepo(input);
          set((state) => ({
            repos: [repo, ...state.repos],
            loading: false,
          }));
        } catch (error) {
          set({
            loading: false,
            error: error instanceof Error ? error.message : "Could not create repository",
          });
        }
      },

      async fetchGithubStatus() {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            set({ githubStatus: getDemoGithubStatus(), loading: false });
            return;
          }

          const githubStatus = await getGithubStatus();
          set({ githubStatus, loading: false });
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error ? error.message : "Could not load GitHub status",
          });
        }
      },

      clearError() {
        set({ error: null });
      },
    }),
    {
      name: "ac-repos",
      version: 1,
      partialize: (state) => ({
        repos: state.repos,
        githubStatus: state.githubStatus,
      }),
    },
  ),
);
