import { create } from "zustand";
import { persist } from "zustand/middleware";
import { createRepo, getGithubStatus, listInstallations } from "../lib/control-plane.js";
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
      // Real mode starts in `loading` so the persisted-empty repo list never reads
      // as a finished "no repos" fetch before the first live load completes.
      loading: !DEMO_MODE,
      error: null,

      async fetchRepos() {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            set({ repos: mapDemoRepos(), loading: false });
            return;
          }

          // Connected repos come from the org's GitHub App INSTALLATION (live),
          // not the per-user OAuth token — works for repository_selection="all"
          // and needs no separate GitHub OAuth handshake.
          const { installations } = await listInstallations();
          const repos: UserRepo[] = installations.flatMap((inst) =>
            inst.repos.map((r) => ({
              id: r.githubRepoId ?? 0,
              name: r.name,
              fullName: r.fullName,
              private: true,
              htmlUrl: `https://github.com/${r.fullName}`,
              description: null,
              defaultBranch: r.defaultBranch ?? "main",
              updatedAt: null,
            })),
          );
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
