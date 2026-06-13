import {
  listApiKeys,
  mintApiKey,
  revokeApiKey,
  type ApiKeyRecord,
} from "../lib/control-plane.js";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { DEMO_API_KEYS } from "../lib/demo-data.js";

const DEMO_MODE = import.meta.env.VITE_CHAT_MODE !== "real";

export interface ApiKeyEntry {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  status: "active" | "revoked";
  scope?: string;
}

export interface CreateApiKeyInput {
  name?: string;
  expiresInDays?: number | null;
  restrictions?: Record<string, unknown>;
  limits?: Record<string, unknown>;
}

export interface ApiKeysStoreState {
  keys: ApiKeyEntry[];
  loading: boolean;
  error: string | null;
  fetchKeys: () => Promise<void>;
  createKey: (input: CreateApiKeyInput) => Promise<{ id: string; key: string }>;
  revokeKey: (id: string) => Promise<void>;
  clearError: () => void;
}

const DEMO_CREATED_KEY = "aw_live_demo_0000000000000000000000000000";

function demoKeyId(name: string, index: number): string {
  return `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${index}`;
}

function mapDemoKeys(): ApiKeyEntry[] {
  return DEMO_API_KEYS.map((key, index) => ({
    id: demoKeyId(key.name, index),
    name: key.name,
    prefix: key.template,
    createdAt: "",
    lastUsedAt: key.lastUsed === "never" ? null : key.lastUsed,
    expiresAt: null,
    status: key.status,
    scope: key.scope,
  }));
}

function normalizeApiKey(entry: ApiKeyRecord, index: number): ApiKeyEntry {
  const prefix = entry.prefix ?? entry.start ?? "";
  const metadataScope = entry.metadata?.scope;
  return {
    id: entry.id ?? entry.configId ?? `api-key-${index}`,
    name: entry.name ?? "Untitled key",
    prefix,
    createdAt: entry.createdAt ?? "",
    lastUsedAt: entry.lastUsedAt ?? entry.lastRequest ?? null,
    expiresAt: entry.expiresAt ?? null,
    status: entry.revokedAt || entry.enabled === false ? "revoked" : "active",
    scope: typeof metadataScope === "string" ? metadataScope : undefined,
  };
}

/** Convert the dialog's `expiresInDays` into the SDK's `expiresIn` seconds. */
function toExpiresIn(
  expiresInDays: number | null | undefined,
): number | null | undefined {
  if (expiresInDays === null) return null;
  if (typeof expiresInDays === "number" && expiresInDays > 0) {
    return expiresInDays * 24 * 3600;
  }
  return undefined;
}

export const useApiKeysStore = create<ApiKeysStoreState>()(
  persist(
    (set, get) => ({
      keys: DEMO_MODE ? mapDemoKeys() : [],
      loading: false,
      error: null,

      async fetchKeys() {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            set({ keys: mapDemoKeys(), loading: false });
            return;
          }

          // list is SESSION-authed (Better Auth apiKey plugin) — use the cookie
          // control-plane client, not the SDK's x-api-key transport (401s here).
          const apiKeys = await listApiKeys();
          set({
            keys: apiKeys.map(normalizeApiKey),
            loading: false,
          });
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error ? error.message : "Could not load API keys",
          });
        }
      },

      async createKey(input) {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            set({ loading: false });
            return { id: "demo-key", key: DEMO_CREATED_KEY };
          }

          const expiresIn = toExpiresIn(input.expiresInDays);
          // Mint via the SESSION cookie (full-scope human principal), NOT the
          // SDK's x-api-key transport: a self-minted key lacks `keys:mint` and
          // the mint 403s `insufficient_scope`. Mirrors fetchKeys/revokeKey.
          const result = await mintApiKey({
            ...(input.name ? { name: input.name } : {}),
            ...(expiresIn !== undefined ? { expiresIn } : {}),
            ...(input.restrictions ? { restrictions: input.restrictions } : {}),
            ...(input.limits ? { limits: input.limits } : {}),
          });

          // Refresh the list so the new key shows up immediately.
          await get().fetchKeys();
          set({ loading: false });
          return { id: result.id, key: result.key };
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error ? error.message : "Could not create API key",
          });
          throw error;
        }
      },

      async revokeKey(id) {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            set((state) => ({
              keys: state.keys.map((key) =>
                key.id === id ? { ...key, status: "revoked" } : key,
              ),
              loading: false,
            }));
            return;
          }

          // revoke is SESSION-authed — cookie client, not the SDK x-api-key path.
          await revokeApiKey(id);
          set((state) => ({
            keys: state.keys.map((key) =>
              key.id === id ? { ...key, status: "revoked" } : key,
            ),
            loading: false,
          }));
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error ? error.message : "Could not revoke API key",
          });
        }
      },

      clearError() {
        set({ error: null });
      },
    }),
    {
      name: "ac-api-keys",
      version: 1,
      partialize: (state) => ({
        keys: state.keys,
      }),
    },
  ),
);
