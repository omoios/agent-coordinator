import { create } from "zustand";
import { persist } from "zustand/middleware";
import { controlPlaneUrl } from "../lib/control-plane.js";
import { DEMO_AUDIT } from "../lib/demo-data.js";

const DEMO_MODE = import.meta.env.VITE_CHAT_MODE !== "real";

export interface AuditEntry {
  id: string;
  time: string;
  /** Human-readable actor name (or raw UUID / "Unknown actor" fallback). */
  actor: string;
  /** Raw user id (UUID) backing `actor` — used as the actor filter value. */
  actorId?: string;
  event: string;
  details: string;
  /** Resource type backing the entry (audit_log.target_type). */
  resource?: string;
  orgId?: string;
  sessionId?: string;
}

interface AuditApiEntry {
  id?: string;
  organizationId?: string;
  userId?: string;
  /** Resolved display name from the server-side LEFT JOIN on user.name. */
  actorName?: string | null;
  action?: string;
  targetType?: string;
  targetId?: string;
  metadata?: string | null;
  createdAt?: string | null;
}

/**
 * Server-side filters accepted by `GET /api/audit`. All optional; blank values
 * are dropped before the request is built. `actor` is a user id (UUID), not a
 * display name — the backend matches it against `audit_log.user_id`.
 */
export interface AuditFilters {
  actor?: string;
  resource?: string;
  event?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
}

export interface AuditStoreState {
  entries: AuditEntry[];
  loading: boolean;
  error: string | null;
  fetchEntries: (filters?: AuditFilters) => Promise<void>;
  clearError: () => void;
}

function mapDemoEntries(): AuditEntry[] {
  return DEMO_AUDIT.map((entry, index) => ({
    id: `demo-audit-${index}`,
    time: entry.time,
    actor: entry.actor,
    actorId: entry.actor,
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
    // Prefer the joined display name; fall back to the raw id, then a label.
    actor: entry.actorName ?? entry.userId ?? "Unknown actor",
    actorId: entry.userId ?? undefined,
    event: entry.action ?? "unknown",
    details,
    resource: entry.targetType ?? undefined,
    orgId: entry.organizationId,
    sessionId: entry.targetType === "session" ? entry.targetId : undefined,
  };
}

/**
 * Drop blank filter values and serialize the rest as a query string. Returns an
 * empty string when no filter is active so callers can request the bare URL.
 */
function buildAuditQuery(filters?: AuditFilters): string {
  if (!filters) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (trimmed) params.set(key, trimmed);
  }
  return params.toString();
}

/**
 * Client-side mirror of the server filters, used in demo mode where there is no
 * backend to query. Matching mirrors the backend: `actor`/`event` are exact,
 * `resource`/`search` are substring, case-insensitive.
 */
function applyDemoFilters(
  entries: AuditEntry[],
  filters?: AuditFilters,
): AuditEntry[] {
  if (!filters) return entries;
  let result = entries;
  if (filters.actor) {
    result = result.filter((e) => e.actor === filters.actor || e.actorId === filters.actor);
  }
  if (filters.resource) {
    const needle = filters.resource.toLowerCase();
    result = result.filter(
      (e) =>
        e.resource?.toLowerCase().includes(needle) ||
        e.details.toLowerCase().includes(needle),
    );
  }
  if (filters.event) {
    result = result.filter((e) => e.event === filters.event);
  }
  if (filters.search) {
    const needle = filters.search.toLowerCase();
    result = result.filter(
      (e) =>
        e.actor.toLowerCase().includes(needle) ||
        e.event.toLowerCase().includes(needle) ||
        e.details.toLowerCase().includes(needle),
    );
  }
  return result;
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

      async fetchEntries(filters) {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            set({
              entries: applyDemoFilters(mapDemoEntries(), filters),
              loading: false,
            });
            return;
          }

          const query = buildAuditQuery(filters);
          const url = query
            ? `${controlPlaneUrl()}/api/audit?${query}`
            : `${controlPlaneUrl()}/api/audit`;
          const entries = await fetchJson<AuditApiEntry[]>(url);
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
