import { create } from "zustand";
import { persist } from "zustand/middleware";
import { controlPlaneUrl } from "../lib/control-plane.js";
import { DEMO_AUDIT } from "../lib/demo-data.js";

const DEMO_MODE = import.meta.env.VITE_CHAT_MODE !== "real";

export interface AuditEntry {
  id: string;
  time: string;
  actor: string;
  event: string;
  details: string;
  orgId?: string;
  sessionId?: string;
}

interface AuditApiEntry {
  id?: string;
  organizationId?: string;
  userId?: string;
  action?: string;
  targetType?: string;
  targetId?: string;
  metadata?: string | null;
  createdAt?: string | null;
}

export interface AuditStoreState {
  entries: AuditEntry[];
  loading: boolean;
  error: string | null;
  fetchEntries: () => Promise<void>;
  clearError: () => void;
}

function mapDemoEntries(): AuditEntry[] {
  return DEMO_AUDIT.map((entry, index) => ({
    id: `demo-audit-${index}`,
    time: entry.time,
    actor: entry.actor,
    event: entry.event,
    details: entry.details,
  }));
}

function mapAuditEntry(entry: AuditApiEntry, index: number): AuditEntry {
  const metadata = entry.metadata?.trim();
  const time = entry.createdAt ?? "";
  const details = metadata || [entry.targetType, entry.targetId].filter(Boolean).join(" ");
  return {
    id: entry.id ?? `audit-${index}`,
    time,
    actor: entry.userId ?? "Unknown actor",
    event: entry.action ?? "unknown",
    details,
    orgId: entry.organizationId,
    sessionId: entry.targetType === "session" ? entry.targetId : undefined,
  };
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    credentials: "include",
    headers: { Accept: "application/json" },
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

export const useAuditStore = create<AuditStoreState>()(
  persist(
    (set) => ({
      entries: DEMO_MODE ? mapDemoEntries() : [],
      loading: false,
      error: null,

      async fetchEntries() {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            set({ entries: mapDemoEntries(), loading: false });
            return;
          }

          const entries = await fetchJson<AuditApiEntry[]>(`${controlPlaneUrl()}/api/audit`);
          set({
            entries: entries.map(mapAuditEntry),
            loading: false,
          });
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error ? error.message : "Could not load audit entries",
          });
        }
      },

      clearError() {
        set({ error: null });
      },
    }),
    {
      name: "ac-audit",
      version: 1,
      partialize: (state) => ({
        entries: state.entries,
      }),
    },
  ),
);
