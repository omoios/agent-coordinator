import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import type { SecretSummary } from "@agent-coordinator/sdk";
import { useClient } from "../hooks/useClient.js";

/**
 * /secrets — per-org tenant secrets manager. Values are write-only; the
 * server returns a list of keys + timestamps, never plaintext. Secrets
 * flow into spawning sandboxes as env vars and are encrypted at rest
 * under a HKDF-derived per-tenant AES-GCM key.
 *
 * FOLLOW-UP (T5 gateway): raw model-provider keys (ANTHROPIC_API_KEY,
 * OPENAI_API_KEY, …) entered here are now STRIPPED from the sandbox env when the
 * LiteLLM gateway is configured — the sandbox gets a run-scoped virtual key
 * instead (see src/lib/litellm.ts). This page still *invites* raw provider keys;
 * once the gateway is the default everywhere, provider keys should move to a
 * gateway-managed "model provider keys" concept and be removed from this form.
 */
export function Secrets() {
  const client = useClient();
  const [rows, setRows] = useState<SecretSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    if (!client) return;
    try {
      const list = await client.secrets.list();
      setRows(list);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [client]);

  async function add() {
    if (!client || !newKey.trim() || !newValue) return;
    setSaving(true);
    setError(null);
    try {
      await client.secrets.set(newKey.trim(), newValue);
      setNewKey("");
      setNewValue("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function remove(key: string) {
    if (!client) return;
    if (!confirm(`Delete secret "${key}"?`)) return;
    try {
      await client.secrets.delete(key);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto px-6 py-8">
      <div className="mx-auto w-full max-w-2xl space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold">Secrets</h1>
            <p className="mt-1 text-xs text-zinc-500">
              Per-organization env vars injected into spawning sandboxes.
              Values are write-only — only keys and timestamps are listed.
            </p>
          </div>
          <Link
            to="/"
            className="text-xs text-zinc-400 hover:text-zinc-200"
          >
            ← Back
          </Link>
        </div>

        <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
          <p className="mb-3 text-xs font-medium uppercase tracking-wider text-zinc-400">
            Add new secret
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              placeholder="KEY (e.g. ANTHROPIC_API_KEY)"
              value={newKey}
              onChange={(e) => setNewKey(e.target.value.toUpperCase())}
              className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-mono outline-none focus:border-accent"
            />
            <input
              type="password"
              placeholder="value"
              value={newValue}
              onChange={(e) => setNewValue(e.target.value)}
              className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-accent"
            />
            <button
              disabled={!newKey.trim() || !newValue || saving}
              onClick={add}
              className="rounded bg-accent px-4 py-2 text-sm font-medium text-zinc-950 disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>

        {error && (
          <p className="rounded border border-red-900 bg-red-950/40 p-3 text-xs text-red-300">
            {error}
          </p>
        )}

        <div className="overflow-hidden rounded-lg border border-zinc-800">
          {loading && rows.length === 0 && (
            <p className="px-4 py-3 text-sm text-zinc-500">Loading…</p>
          )}
          {!loading && rows.length === 0 && (
            <p className="px-4 py-3 text-sm text-zinc-500">
              No secrets yet. The agent's environment will only contain the
              system-reserved variables.
            </p>
          )}
          {rows.map((row) => (
            <div
              key={row.key}
              className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5 last:border-b-0"
            >
              <div>
                <p className="font-mono text-sm text-zinc-100">{row.key}</p>
                <p className="text-[10px] text-zinc-500">
                  updated {new Date(row.updatedAt).toLocaleString()}
                </p>
              </div>
              <button
                onClick={() => remove(row.key)}
                className="text-xs text-red-400 hover:text-red-300"
              >
                Delete
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
