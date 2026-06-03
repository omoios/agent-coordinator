import { create } from "zustand";
import { persist } from "zustand/middleware";
import { controlPlaneUrl } from "../lib/control-plane.js";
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

interface ApiKeyListItem {
  id?: string;
  name?: string | null;
  prefix?: string | null;
  start?: string | null;
  key?: string | null;
  createdAt?: string | null;
  lastUsedAt?: string | null;
  expiresAt?: string | null;
  revokedAt?: string | null;
  enabled?: boolean;
  metadata?: Record<string, unknown> | null;
}

interface ApiKeysListResponse {
  keys?: ApiKeyListItem[];
  apiKeys?: ApiKeyListItem[];
  data?: ApiKeyListItem[];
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

function normalizeApiKey(entry: ApiKeyListItem, index: number): ApiKeyEntry {
  const prefix = entry.prefix ?? entry.start ?? entry.key ?? "";
  return {
    id: entry.id ?? `api-key-${index}`,
    name: entry.name ?? "Untitled key",
    prefix,
    createdAt: entry.createdAt ?? "",
    lastUsedAt: entry.lastUsedAt ?? null,
    expiresAt: entry.expiresAt ?? null,
    status:
      entry.revokedAt || entry.enabled === false ? "revoked" : "active",
    scope:
      typeof entry.metadata?.scope === "string" ? entry.metadata.scope : undefined,
  };
}

function getApiKeys(payload: ApiKeysListResponse | ApiKeyListItem[]): ApiKeyListItem[] {
  if (Array.isArray(payload)) return payload;
  return payload.keys ?? payload.apiKeys ?? payload.data ?? [];
}

async function fetchJson<T>(input: string, init?: RequestInit): Promise<T> {
  const response = await fetch(input, {
    ...init,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  const text = await response.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (!response.ok) {
    const message =
      data && typeof data === "object" && data !== null
        ? ((data as Record<string, unknown>).error ??
            (data as Record<string, unknown>).message ??
            `Request failed (${response.status})`)
        : `Request failed (${response.status})`;
    throw new Error(String(message));
  }

  return data as T;
}

async function revokeRemoteKey(id: string): Promise<void> {
  const url = `${controlPlaneUrl()}/api/auth/api-key/revoke`;
  const payloads = [{ keyId: id }, { id }];

  let lastError: unknown;
  for (const payload of payloads) {
    try {
      await fetchJson(url, { method: "POST", body: JSON.stringify(payload) });
      return;
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Could not revoke API key");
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

          const data = await fetchJson<ApiKeysListResponse | ApiKeyListItem[]>(
            `${controlPlaneUrl()}/api/auth/api-key/list`,
          );
          set({
            keys: getApiKeys(data).map(normalizeApiKey),
            loading: false,
          });
        } catch (error) {
          set({
            loading: false,
            error: error instanceof Error ? error.message : "Could not load API keys",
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

          const expiresIn =
            input.expiresInDays === null
              ? null
              : typeof input.expiresInDays === "number" && input.expiresInDays > 0
                ? input.expiresInDays * 24 * 3600
                : undefined;

          const result = await fetchJson<{ id: string; key: string }>(
            `${controlPlaneUrl()}/api/me/api-key`,
            {
              method: "POST",
              body: JSON.stringify({
                name: input.name,
                ...(expiresIn !== undefined ? { expiresIn } : {}),
                ...(input.restrictions ? { restrictions: input.restrictions } : {}),
                ...(input.limits ? { limits: input.limits } : {}),
              }),
            },
          );

          // Refresh the list so the new key shows up immediately.
          await get().fetchKeys();
          set({ loading: false });
          return result;
        } catch (error) {
          set({
            loading: false,
            error: error instanceof Error ? error.message : "Could not create API key",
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

          await revokeRemoteKey(id);
          set((state) => ({
            keys: state.keys.map((key) =>
              key.id === id ? { ...key, status: "revoked" } : key,
            ),
            loading: false,
          }));
        } catch (error) {
          set({
            loading: false,
            error: error instanceof Error ? error.message : "Could not revoke API key",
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
