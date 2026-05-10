import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useClient } from "../hooks/useClient.js";
import { useAppStore } from "../store.js";

export function NewSession() {
  const client = useClient();
  const navigate = useNavigate();
  const defaultRepo = useAppStore((s) => s.repo);
  const defaultBranch = useAppStore((s) => s.branch);
  const defaultModel = useAppStore((s) => s.model);

  const [title, setTitle] = useState("untitled");
  const [repo, setRepo] = useState(defaultRepo);
  const [branch, setBranch] = useState(defaultBranch);
  const [model, setModel] = useState(defaultModel);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!client) return;
    setCreating(true);
    setError(null);
    try {
      const session = await client.sessions.create({
        title,
        repo: { owner: repo.split("/")[0]!, name: repo.split("/")[1]!, branch },
        model,
      });
      // Fire-and-forget — the chat view will poll/observe status.
      void session.start().catch(() => {
        // The user is about to navigate; log silently. Errors will surface
        // when they try to send the first message.
      });
      navigate({ to: "/sessions/$id", params: { id: session.id } });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="flex h-full flex-col items-center justify-center px-6">
      <div className="w-full max-w-md space-y-4">
        <h2 className="text-lg font-medium">New session</h2>

        <Field label="Title">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
            className="input"
          />
        </Field>

        <Field label="Repo (owner/name)">
          <input
            type="text"
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
            className="input"
          />
        </Field>

        <Field label="Branch">
          <input
            type="text"
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            className="input"
          />
        </Field>

        <Field label="Model">
          <input
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="input font-mono text-xs"
          />
        </Field>

        <div className="flex gap-3">
          <button
            disabled={creating || !title.trim() || !repo.includes("/")}
            onClick={submit}
            className="rounded bg-accent px-4 py-2 text-sm font-medium text-zinc-950 disabled:opacity-50"
          >
            {creating ? "Creating…" : "Create + spawn"}
          </button>
        </div>

        {error && (
          <p className="rounded border border-red-900 bg-red-950/40 p-3 text-xs text-red-300">
            {error}
          </p>
        )}

        <style>{`
          .input {
            width: 100%;
            padding: 0.5rem 0.75rem;
            background-color: rgb(24 24 27);
            border: 1px solid rgb(63 63 70);
            border-radius: 0.5rem;
            font-size: 0.875rem;
            color: rgb(244 244 245);
            outline: none;
          }
          .input:focus { border-color: var(--color-accent); }
        `}</style>
      </div>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium uppercase tracking-wider text-zinc-400">
        {label}
      </span>
      {children}
    </label>
  );
}
