import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { AgentCoordinator } from "@agent-coordinator/sdk";
import { useAppStore } from "../store.js";

type Status =
  | { kind: "idle" }
  | { kind: "verifying" }
  | { kind: "ok"; userId: string; organizationId: string }
  | { kind: "error"; message: string };

export function Settings() {
  const apiKey = useAppStore((s) => s.apiKey);
  const baseUrl = useAppStore((s) => s.baseUrl);
  const repo = useAppStore((s) => s.repo);
  const branch = useAppStore((s) => s.branch);
  const model = useAppStore((s) => s.model);
  const setApiKey = useAppStore((s) => s.setApiKey);
  const setBaseUrl = useAppStore((s) => s.setBaseUrl);
  const setRepo = useAppStore((s) => s.setRepo);
  const setBranch = useAppStore((s) => s.setBranch);
  const setModel = useAppStore((s) => s.setModel);
  const signOut = useAppStore((s) => s.signOut);
  const navigate = useNavigate();

  const [draftKey, setDraftKey] = useState(apiKey);
  const [draftUrl, setDraftUrl] = useState(baseUrl);
  const [draftRepo, setDraftRepo] = useState(repo);
  const [draftBranch, setDraftBranch] = useState(branch);
  const [draftModel, setDraftModel] = useState(model);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  // Keep drafts in sync if the store changes elsewhere (e.g. sign-out).
  useEffect(() => setDraftKey(apiKey), [apiKey]);
  useEffect(() => setDraftUrl(baseUrl), [baseUrl]);

  async function verify() {
    if (!draftKey) {
      setStatus({ kind: "error", message: "api-key is required" });
      return;
    }
    setStatus({ kind: "verifying" });
    try {
      const client = new AgentCoordinator({ apiKey: draftKey, url: draftUrl });
      const me = await client.me();
      setApiKey(draftKey);
      setBaseUrl(draftUrl);
      setRepo(draftRepo);
      setBranch(draftBranch);
      setModel(draftModel);
      setStatus({
        kind: "ok",
        userId: me.userId,
        organizationId: me.organizationId,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setStatus({ kind: "error", message });
    }
  }

  function continueToApp() {
    navigate({ to: "/" });
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-2xl flex-col gap-8 px-6 py-12">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-sm text-zinc-400">
          Paste an api-key minted via{" "}
          <code className="rounded bg-zinc-900 px-1.5 py-0.5 text-xs">
            /api/auth/api-key/create
          </code>
          . Stored in <code>localStorage</code>; nothing leaves your browser
          besides requests to the worker.
        </p>
      </header>

      <Field label="API key">
        <input
          type="password"
          value={draftKey}
          onChange={(e) => setDraftKey(e.target.value)}
          placeholder="sk-…"
          autoFocus
          className="input"
        />
      </Field>

      <Field label="Base URL">
        <input
          type="text"
          value={draftUrl}
          onChange={(e) => setDraftUrl(e.target.value)}
          placeholder="http://localhost:8787"
          className="input"
        />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Default repo">
          <input
            type="text"
            value={draftRepo}
            onChange={(e) => setDraftRepo(e.target.value)}
            placeholder="octocat/Hello-World"
            className="input"
          />
        </Field>

        <Field label="Default branch">
          <input
            type="text"
            value={draftBranch}
            onChange={(e) => setDraftBranch(e.target.value)}
            className="input"
          />
        </Field>
      </div>

      <Field label="Default model">
        <input
          type="text"
          value={draftModel}
          onChange={(e) => setDraftModel(e.target.value)}
          className="input font-mono text-xs"
        />
      </Field>

      <div className="flex items-center gap-3">
        <button
          onClick={verify}
          disabled={status.kind === "verifying"}
          className="rounded bg-accent px-4 py-2 text-sm font-medium text-zinc-950 disabled:opacity-50"
        >
          {status.kind === "verifying" ? "Verifying…" : "Verify + save"}
        </button>
        {apiKey && (
          <>
            <button
              onClick={continueToApp}
              className="rounded border border-zinc-700 px-4 py-2 text-sm text-zinc-200 hover:bg-zinc-900"
            >
              Continue
            </button>
            <button
              onClick={signOut}
              className="ml-auto rounded border border-red-900 px-4 py-2 text-sm text-red-300 hover:bg-red-950/40"
            >
              Sign out
            </button>
          </>
        )}
      </div>

      <StatusBanner status={status} />

      <style>{`
        .input {
          width: 100%;
          padding: 0.625rem 0.75rem;
          background-color: rgb(24 24 27);
          border: 1px solid rgb(63 63 70);
          border-radius: 0.5rem;
          font-size: 0.875rem;
          color: rgb(244 244 245);
          outline: none;
        }
        .input:focus {
          border-color: var(--color-accent);
        }
      `}</style>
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
    <label className="flex flex-col gap-2">
      <span className="text-xs font-medium uppercase tracking-wider text-zinc-400">
        {label}
      </span>
      {children}
    </label>
  );
}

function StatusBanner({ status }: { status: Status }) {
  if (status.kind === "idle") return null;
  if (status.kind === "verifying") {
    return (
      <p className="text-sm text-zinc-400">Calling /api/me…</p>
    );
  }
  if (status.kind === "ok") {
    return (
      <div className="rounded border border-emerald-900 bg-emerald-950/40 p-3 text-sm">
        <p className="font-medium text-emerald-200">Logged in</p>
        <p className="mt-1 text-xs text-emerald-300/80">
          userId: <code>{status.userId}</code>
          <br />
          organizationId: <code>{status.organizationId}</code>
        </p>
      </div>
    );
  }
  return (
    <div className="rounded border border-red-900 bg-red-950/40 p-3 text-sm">
      <p className="font-medium text-red-200">Verification failed</p>
      <p className="mt-1 text-xs text-red-300/80">{status.message}</p>
    </div>
  );
}
