import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import type { EnvironmentProfile } from "@agent-coordinator/sdk";
import { useClient } from "../hooks/useClient.js";

/**
 * /environments — per-organization environment profiles: repo-bound execution
 * configs (base image, package manager, command sets, declared required
 * secrets). The id is the scope an environment-scoped secret binds to.
 */
export function Environments() {
  const client = useClient();
  const [rows, setRows] = useState<EnvironmentProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [repoOwner, setRepoOwner] = useState("");
  const [repoName, setRepoName] = useState("");
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    if (!client) return;
    try {
      const list = await client.environments.list();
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
    if (!client || !repoOwner.trim() || !repoName.trim() || !name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await client.environments.create({
        repoOwner: repoOwner.trim(),
        repoName: repoName.trim(),
        name: name.trim(),
      });
      setRepoOwner("");
      setRepoName("");
      setName("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function remove(env: EnvironmentProfile) {
    if (!client) return;
    if (!confirm(`Delete environment "${env.name}" for ${env.repoOwner}/${env.repoName}?`)) {
      return;
    }
    try {
      await client.environments.delete(env.id);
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
            <h1 className="text-xl font-semibold">Environments</h1>
            <p className="mt-1 text-xs text-zinc-500">
              Repo-bound execution profiles (base image, commands, required
              secrets) reused across runs.
            </p>
          </div>
          <Link to="/" className="text-xs text-zinc-400 hover:text-zinc-200">
            ← Back
          </Link>
        </div>

        <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
          <p className="mb-3 text-xs font-medium uppercase tracking-wider text-zinc-400">
            Add new environment
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              placeholder="repo owner"
              value={repoOwner}
              onChange={(e) => setRepoOwner(e.target.value)}
              className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-mono outline-none focus:border-accent"
            />
            <input
              type="text"
              placeholder="repo name"
              value={repoName}
              onChange={(e) => setRepoName(e.target.value)}
              className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-mono outline-none focus:border-accent"
            />
            <input
              type="text"
              placeholder="name (e.g. staging)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-accent"
            />
            <button
              disabled={!repoOwner.trim() || !repoName.trim() || !name.trim() || saving}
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
              No environments yet. Create one to declare a repo's build/run
              configuration and required secrets.
            </p>
          )}
          {rows.map((env) => (
            <div
              key={env.id}
              className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5 last:border-b-0"
            >
              <div>
                <p className="text-sm text-zinc-100">
                  {env.name}
                  <span className="ml-2 font-mono text-[10px] text-zinc-500">
                    {env.repoOwner}/{env.repoName}
                  </span>
                </p>
                <p className="text-[10px] text-zinc-500">
                  {env.validationStatus} · updated{" "}
                  {new Date(env.updatedAt).toLocaleString()}
                </p>
              </div>
              <button
                onClick={() => remove(env)}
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
