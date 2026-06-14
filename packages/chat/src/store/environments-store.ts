import { AgentCoordinator } from "@agent-coordinator/sdk";
import type {
  EnvironmentInput,
  EnvironmentProfile,
  EnvironmentSecretStatus,
} from "@agent-coordinator/sdk";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { requireSdkClient } from "../lib/sdk.js";
import { DEMO_ENVIRONMENT } from "../lib/demo-data.js";
import { detectEnvironment as cpDetectEnvironment } from "../lib/control-plane.js";

const DEMO_MODE = import.meta.env.VITE_CHAT_MODE !== "real";
const DEMO_REPO_OWNER = "autoworkz";
const DEMO_REPO_NAME = "background-agent-ui";

export interface EnvironmentsStoreState {
  profiles: EnvironmentProfile[];
  selectedProfile: EnvironmentProfile | null;
  loading: boolean;
  error: string | null;
  fetchProfiles: (opts?: { repo?: string }) => Promise<void>;
  fetchProfile: (id: string) => Promise<EnvironmentProfile | undefined>;
  createProfile: (input: EnvironmentInput) => Promise<void>;
  detectProfile: (
    repoOwner: string,
    repoName: string,
    profileId?: string | null,
  ) => Promise<{ ecosystems: string[]; confidence: number } | undefined>;
  updateProfile: (id: string, patch: Partial<EnvironmentInput>) => Promise<void>;
  deleteProfile: (id: string) => Promise<boolean>;
  fetchSecretStatus: (id: string) => Promise<EnvironmentSecretStatus>;
  clearError: () => void;
}

function createDemoProfile(): EnvironmentProfile {
  return {
    id: `${DEMO_REPO_OWNER}/${DEMO_REPO_NAME}:${DEMO_ENVIRONMENT.name}`,
    organizationId: "demo-org",
    teamId: null,
    repoOwner: DEMO_REPO_OWNER,
    repoName: DEMO_REPO_NAME,
    name: DEMO_ENVIRONMENT.name,
    baseImage: DEMO_ENVIRONMENT.baseImage,
    packageManager: "pnpm",
    installCommands: DEMO_ENVIRONMENT.commands.install,
    setupCommands: null,
    testCommands: DEMO_ENVIRONMENT.commands.test,
    lintCommands: DEMO_ENVIRONMENT.commands.lint,
    buildCommands: DEMO_ENVIRONMENT.commands.build,
    startCommands: null,
    servicesJson: JSON.stringify(DEMO_ENVIRONMENT.services),
    requiredSecrets: DEMO_ENVIRONMENT.requiredSecrets.map((secret) => secret.name),
    generatedFilesJson: null,
    networkPolicyJson: null,
    validationStatus: DEMO_ENVIRONMENT.validation.status,
    lastVerifiedCommit: DEMO_ENVIRONMENT.validation.commit,
    lastVerifiedAt: DEMO_ENVIRONMENT.validation.lastVerified,
    createdByUserId: "demo-user",
    createdAt: "",
    updatedAt: "",
  };
}

function getDemoProfiles(): EnvironmentProfile[] {
  return [createDemoProfile()];
}

function filterDemoProfiles(repo?: string): EnvironmentProfile[] {
  if (!repo) return getDemoProfiles();
  return getDemoProfiles().filter(
    (profile) => `${profile.repoOwner}/${profile.repoName}` === repo,
  );
}

function getSdkClient(): AgentCoordinator {
  return requireSdkClient("load environment profiles");
}

function mergeSelectedProfile(
  selectedProfile: EnvironmentProfile | null,
  profiles: EnvironmentProfile[],
): EnvironmentProfile | null {
  if (!selectedProfile) return null;
  return profiles.find((profile) => profile.id === selectedProfile.id) ?? null;
}

export const useEnvironmentsStore = create<EnvironmentsStoreState>()(
  persist(
    (set, get) => ({
      profiles: DEMO_MODE ? getDemoProfiles() : [],
      selectedProfile: DEMO_MODE ? createDemoProfile() : null,
      loading: false,
      error: null,

      async fetchProfiles(opts) {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            const profiles = filterDemoProfiles(opts?.repo);
            set((state) => ({
              profiles,
              selectedProfile: mergeSelectedProfile(state.selectedProfile, profiles),
              loading: false,
            }));
            return;
          }

          const profiles = await getSdkClient().environments.list(opts);
          set((state) => ({
            profiles,
            selectedProfile: mergeSelectedProfile(state.selectedProfile, profiles),
            loading: false,
          }));
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error
                ? error.message
                : "Could not load environment profiles",
          });
        }
      },

      async fetchProfile(id) {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            const profile = getDemoProfiles().find((entry) => entry.id === id);
            set({ selectedProfile: profile ?? null, loading: false });
            return profile;
          }

          const profile = await getSdkClient().environments.get(id);
          set((state) => ({
            profiles: state.profiles.some((entry) => entry.id === profile.id)
              ? state.profiles.map((entry) => (entry.id === profile.id ? profile : entry))
              : [...state.profiles, profile],
            selectedProfile: profile,
            loading: false,
          }));
          return profile;
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error
                ? error.message
                : "Could not load environment profile",
          });
          return undefined;
        }
      },

      async createProfile(input) {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            const profile: EnvironmentProfile = {
              id: `${input.repoOwner}/${input.repoName}:${input.name}`,
              organizationId: "demo-org",
              teamId: input.teamId ?? null,
              repoOwner: input.repoOwner,
              repoName: input.repoName,
              name: input.name,
              baseImage: input.baseImage ?? null,
              packageManager: input.packageManager ?? null,
              installCommands: input.installCommands ?? null,
              setupCommands: input.setupCommands ?? null,
              testCommands: input.testCommands ?? null,
              lintCommands: input.lintCommands ?? null,
              buildCommands: input.buildCommands ?? null,
              startCommands: input.startCommands ?? null,
              servicesJson: input.servicesJson ?? null,
              requiredSecrets: input.requiredSecrets ?? null,
              generatedFilesJson: input.generatedFilesJson ?? null,
              networkPolicyJson: input.networkPolicyJson ?? null,
              validationStatus: "pending",
              lastVerifiedCommit: null,
              lastVerifiedAt: null,
              createdByUserId: "demo-user",
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };
            set((state) => ({
              profiles: [...state.profiles, profile],
              selectedProfile: profile,
              loading: false,
            }));
            return;
          }

          const profile = await getSdkClient().environments.create(input);
          set((state) => ({
            profiles: [...state.profiles, profile],
            selectedProfile: profile,
            loading: false,
          }));
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error
                ? error.message
                : "Could not create environment profile",
          });
        }
      },

      async detectProfile(repoOwner, repoName, profileId) {
        if (DEMO_MODE) {
          set({ error: "Auto-detect needs a connected backend (real mode)." });
          return undefined;
        }
        set({ error: null });
        try {
          const { suggestion, ecosystems, confidence } = await cpDetectEnvironment(
            repoOwner,
            repoName,
          );
          const input: EnvironmentInput = {
            repoOwner,
            repoName,
            name: suggestion.name || "default",
            baseImage: suggestion.baseImage ?? undefined,
            packageManager: suggestion.packageManager ?? undefined,
            installCommands: suggestion.installCommands,
            setupCommands: suggestion.setupCommands,
            testCommands: suggestion.testCommands,
            lintCommands: suggestion.lintCommands,
            buildCommands: suggestion.buildCommands,
            servicesJson: suggestion.servicesJson ?? undefined,
            requiredSecrets: suggestion.requiredSecrets,
          };
          if (profileId) await get().updateProfile(profileId, input);
          else await get().createProfile(input);
          return { ecosystems, confidence };
        } catch (error) {
          set({
            error: error instanceof Error ? error.message : "Auto-detect failed",
          });
          throw error;
        }
      },

      async updateProfile(id, patch) {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            set((state) => {
              const profiles = state.profiles.map((profile) =>
                profile.id === id
                  ? {
                      ...profile,
                      repoOwner: patch.repoOwner ?? profile.repoOwner,
                      repoName: patch.repoName ?? profile.repoName,
                      name: patch.name ?? profile.name,
                      teamId: patch.teamId ?? profile.teamId,
                      baseImage: patch.baseImage ?? profile.baseImage,
                      packageManager: patch.packageManager ?? profile.packageManager,
                      installCommands: patch.installCommands ?? profile.installCommands,
                      setupCommands: patch.setupCommands ?? profile.setupCommands,
                      testCommands: patch.testCommands ?? profile.testCommands,
                      lintCommands: patch.lintCommands ?? profile.lintCommands,
                      buildCommands: patch.buildCommands ?? profile.buildCommands,
                      startCommands: patch.startCommands ?? profile.startCommands,
                      servicesJson: patch.servicesJson ?? profile.servicesJson,
                      requiredSecrets: patch.requiredSecrets ?? profile.requiredSecrets,
                      generatedFilesJson:
                        patch.generatedFilesJson ?? profile.generatedFilesJson,
                      networkPolicyJson:
                        patch.networkPolicyJson ?? profile.networkPolicyJson,
                      updatedAt: new Date().toISOString(),
                    }
                  : profile,
              );
              const selectedProfile = mergeSelectedProfile(state.selectedProfile, profiles);
              return { profiles, selectedProfile, loading: false };
            });
            return;
          }

          const profile = await getSdkClient().environments.update(id, patch);
          set((state) => {
            const profiles = state.profiles.map((entry) =>
              entry.id === id ? profile : entry,
            );
            return {
              profiles,
              selectedProfile:
                state.selectedProfile?.id === id ? profile : state.selectedProfile,
              loading: false,
            };
          });
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error
                ? error.message
                : "Could not update environment profile",
          });
        }
      },

      async deleteProfile(id) {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            let removed = false;
            set((state) => {
              const profiles = state.profiles.filter((profile) => {
                const keep = profile.id !== id;
                if (!keep) removed = true;
                return keep;
              });
              return {
                profiles,
                selectedProfile:
                  state.selectedProfile?.id === id ? null : state.selectedProfile,
                loading: false,
              };
            });
            return removed;
          }

          const removed = await getSdkClient().environments.delete(id);
          set((state) => ({
            profiles: removed
              ? state.profiles.filter((profile) => profile.id !== id)
              : state.profiles,
            selectedProfile:
              removed && state.selectedProfile?.id === id
                ? null
                : state.selectedProfile,
            loading: false,
          }));
          return removed;
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error
                ? error.message
                : "Could not delete environment profile",
          });
          return false;
        }
      },

      async fetchSecretStatus(id) {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            const required = DEMO_ENVIRONMENT.requiredSecrets.map((secret) => secret.name);
            const present = DEMO_ENVIRONMENT.requiredSecrets
              .filter((secret) => secret.state === "active")
              .map((secret) => secret.name);
            const missing = DEMO_ENVIRONMENT.requiredSecrets
              .filter((secret) => secret.state === "missing")
              .map((secret) => secret.name);
            const status = { environmentId: id, required, present, missing };
            set({ loading: false });
            return status;
          }

          const status = await getSdkClient().environments.secretStatus(id);
          set({ loading: false });
          return status;
        } catch (error) {
          const message =
            error instanceof Error
              ? error.message
              : "Could not load environment secret status";
          set({ loading: false, error: message });
          throw error instanceof Error ? error : new Error(message);
        }
      },

      clearError() {
        set({ error: null });
      },
    }),
    {
      name: "ac-environments",
      version: 1,
      partialize: (state) => ({
        profiles: state.profiles,
        selectedProfile: state.selectedProfile,
      }),
    },
  ),
);
