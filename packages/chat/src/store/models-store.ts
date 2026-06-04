import { AgentCoordinator } from "@agent-coordinator/sdk";
import type {
  ModelDefaults,
  ModelInfo,
  ProviderKeyInfo,
} from "@agent-coordinator/sdk";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { getChatConfig } from "../lib/config.js";
import { controlPlaneUrl } from "../lib/control-plane.js";
import { DEMO_MODEL_DEFAULTS, DEMO_PROVIDER_KEYS } from "../lib/demo-data.js";

const DEMO_MODE = import.meta.env.VITE_CHAT_MODE !== "real";

export interface ModelsStoreState {
  models: ModelInfo[];
  providerKeys: ProviderKeyInfo[];
  defaults: ModelDefaults | null;
  loading: boolean;
  error: string | null;
  fetchAll: () => Promise<void>;
  fetchModels: () => Promise<void>;
  fetchProviderKeys: () => Promise<void>;
  fetchDefaults: () => Promise<void>;
  addProviderKey: (input: {
    provider: string;
    apiKey: string;
  }) => Promise<void>;
  saveDefaultModel: (defaultModel: string) => Promise<void>;
  clearError: () => void;
}

// Mock provider keys mirror the SDK's loose ProviderKeyInfo shape so the page
// renders identically in mock and real mode. The raw key value is never present.
function mapDemoProviderKeys(): ProviderKeyInfo[] {
  return DEMO_PROVIDER_KEYS.map((key) => ({
    provider: key.provider,
    label: key.label,
    status: key.status,
    detail: key.detail,
  }));
}

function getDemoDefaults(): ModelDefaults {
  // Surface the first demo default as the org's default model string.
  return { defaultModel: DEMO_MODEL_DEFAULTS[0]?.value ?? null };
}

function getSdkClient(): AgentCoordinator {
  const { real } = getChatConfig();
  if (!real.apiKey) {
    throw new Error("Real mode requires VITE_API_KEY to load model settings");
  }
  return new AgentCoordinator({
    apiKey: real.apiKey,
    url: real.baseUrl ?? controlPlaneUrl(),
  });
}

export const useModelsStore = create<ModelsStoreState>()(
  persist(
    (set, get) => ({
      models: [],
      providerKeys: DEMO_MODE ? mapDemoProviderKeys() : [],
      defaults: DEMO_MODE ? getDemoDefaults() : null,
      loading: false,
      error: null,

      async fetchAll() {
        await Promise.all([
          get().fetchModels(),
          get().fetchProviderKeys(),
          get().fetchDefaults(),
        ]);
      },

      async fetchModels() {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            set({ models: [], loading: false });
            return;
          }
          const { models } = await getSdkClient().models.list();
          set({ models, loading: false });
        } catch (error) {
          set({
            loading: false,
            error: error instanceof Error ? error.message : "Could not load models",
          });
        }
      },

      async fetchProviderKeys() {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            set({ providerKeys: mapDemoProviderKeys(), loading: false });
            return;
          }
          const { providerKeys } = await getSdkClient().models.providerKeys.list();
          set({ providerKeys, loading: false });
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error
                ? error.message
                : "Could not load provider keys",
          });
        }
      },

      async fetchDefaults() {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            set({ defaults: getDemoDefaults(), loading: false });
            return;
          }
          const defaults = await getSdkClient().models.defaults.get();
          set({ defaults, loading: false });
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error
                ? error.message
                : "Could not load model defaults",
          });
        }
      },

      async addProviderKey(input) {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            const key: ProviderKeyInfo = {
              provider: input.provider,
              label: "new-key",
              status: "active",
              detail: "just added",
            };
            set((state) => ({
              providerKeys: [...state.providerKeys, key],
              loading: false,
            }));
            return;
          }
          const key = await getSdkClient().models.providerKeys.create(input);
          set((state) => ({
            providerKeys: [...state.providerKeys, key],
            loading: false,
          }));
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error
                ? error.message
                : "Could not add provider key",
          });
        }
      },

      async saveDefaultModel(defaultModel) {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            set({ defaults: { defaultModel }, loading: false });
            return;
          }
          const defaults = await getSdkClient().models.defaults.set(defaultModel);
          set({ defaults, loading: false });
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error
                ? error.message
                : "Could not save model defaults",
          });
        }
      },

      clearError() {
        set({ error: null });
      },
    }),
    {
      name: "ac-models",
      version: 1,
      partialize: (state) => ({
        providerKeys: state.providerKeys,
        defaults: state.defaults,
      }),
    },
  ),
);
