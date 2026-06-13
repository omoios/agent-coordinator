import type { RunRow } from "@agent-coordinator/sdk";
import { Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AppShell, PageBody } from "@/components/app-shell";
import { RunStatusBadge, mapRunStatus } from "@/components/run-status-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { setChatMode } from "@/lib/config";
import {
  DEMO_REPOS,
  DEMO_RUNS,
  DEMO_SUGGESTED_TASKS,
} from "@/lib/demo-data";
import { useReposStore } from "@/store/repos-store";
import { useRunsStore } from "@/store/runs-store";
import { useSessionsStore } from "@/store/sessions-store";
import { useModelsStore } from "@/store/models-store";

const ENVS = ["dev", "staging", "production"];
const MODES = ["read-only", "suggest patch", "draft PR"];

export default function StartPage() {
  const { runs: storeRuns, fetchRuns } = useRunsStore();
  const { repos: storeRepos, fetchRepos, loading: reposLoading } = useReposStore();
  const {
    models: storeModels,
    defaults: modelDefaults,
    fetchModels,
    fetchDefaults,
  } = useModelsStore();
  const [task, setTask] = useState("");
  const [repo, setRepo] = useState("");
  const [env, setEnv] = useState("staging");
  const [mode, setMode] = useState("draft PR");
  const [model, setModel] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    fetchRuns();
    fetchRepos();
    // The org's used models + default feed the model picker below.
    fetchModels();
    fetchDefaults();
  }, [fetchRuns, fetchRepos, fetchModels, fetchDefaults]);

  // Default the run's model to the org default once it loads, unless the user
  // already picked one. Leaving it empty is fine — the control plane resolves
  // the org default on create and fails loudly if none is configured.
  useEffect(() => {
    if (!model && modelDefaults?.defaultModel) setModel(modelDefaults.defaultModel);
  }, [modelDefaults, model]);

  // Honest fork fallback: when a run can't be re-run inline (its original task
  // couldn't be recovered) the Runs page sends the user here with `?repo=` so
  // the repo is preselected and they only need to (re)type the task.
  // Preselect from query params: `?repo=` (from Runs fork fallback) and `?task=`
  // (from the bare chat composer routing here when it has no repo-bound session).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const preselectRepo = params.get("repo");
    if (preselectRepo) setRepo(preselectRepo);
    const preselectTask = params.get("task");
    if (preselectTask) setTask(preselectTask);
  }, []);

  const handleStart = useCallback(async () => {
    if (!task.trim()) {
      setSubmitError("Please describe what the agent should do");
      return;
    }
    setSubmitting(true);
    setSubmitError(null);

    try {
      const isReal = import.meta.env.VITE_CHAT_MODE === "real";
      const titleSuffix = mode !== "draft PR" ? ` [${mode}]` : "";
      const envSuffix = env !== "staging" ? ` (${env})` : "";
      const fullTitle = `${task}${envSuffix}${titleSuffix}`;

      if (isReal) {
        if (!repo) {
          setSubmitError("Please select a repository");
          setSubmitting(false);
          return;
        }
        const session = await useSessionsStore
          .getState()
          .createSession({ title: fullTitle, repo, model: model || undefined });
        await session.start();
        // Hand the typed task to the chat across the full-page navigation. The
        // chat reads + clears this on mount and auto-sends it as the first turn.
        window.sessionStorage.setItem(`ac:start-prompt:${session.id}`, task.trim());
        setChatMode("real", { sessionId: session.id, title: fullTitle, repo });
        window.location.href = `/?sessionId=${session.id}`;
      } else {
        const session = await useSessionsStore
          .getState()
          .createSession({ title: fullTitle });
        window.location.href = `/?sessionId=${session.id}`;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to start task";
      setSubmitError(message);
      setSubmitting(false);
    }
  }, [task, repo, env, mode, model]);

  const displayRepos = useMemo(() => {
    const isReal = import.meta.env.VITE_CHAT_MODE === "real";
    if (!isReal) return DEMO_REPOS;
    if (storeRepos.length === 0) return [];
    return storeRepos.map((r) => ({
      id: r.fullName || r.name,
      fullName: r.fullName,
      branch: r.defaultBranch || "main",
      note: undefined,
      runsToday: undefined,
      lastTask: undefined,
    }));
  }, [storeRepos]);

  // Picker options: the org default plus any models the org has actually used
  // (deduped). Empty for a brand-new org with no default — the picker hides and
  // the control plane resolves/​fails-loud on create.
  const modelOptions = useMemo(() => {
    const ids = new Set<string>();
    if (modelDefaults?.defaultModel) ids.add(modelDefaults.defaultModel);
    for (const m of storeModels) ids.add(m.id);
    return [...ids];
  }, [storeModels, modelDefaults]);

  // Real mode with no connected repos: the repo select would be an empty,
  // dead-end dropdown that fails submit. Surface a path to onboarding instead.
  // Only declare "no repos" once the live fetch has actually finished — otherwise
  // a persisted-empty store flashes the empty state before the repos load in.
  const noRepos = useMemo(
    () =>
      import.meta.env.VITE_CHAT_MODE === "real" &&
      !reposLoading &&
      displayRepos.length === 0,
    [displayRepos, reposLoading],
  );

  const displayRuns = useMemo(() => {
    const isReal = import.meta.env.VITE_CHAT_MODE === "real";
    if (!isReal) return DEMO_RUNS;
    if (storeRuns.length === 0) return [];
    return storeRuns.slice(0, 5).map((run: RunRow) => ({
      id: run.runId,
      time: new Date(run.createdAt).toLocaleDateString(),
      task: run.repoName || "Run",
      repo: `${run.repoOwner}/${run.repoName}`,
      actor: run.actorUserId || "system",
      status: mapRunStatus(run.status),
      cost: run.modelSpendUsd ? `$${run.modelSpendUsd.toFixed(2)}` : "-",
      environment: run.sandboxProvider || "default",
      sandbox: run.sandboxProvider || "modal",
      modelMode: "default",
      runtime: run.runtimeMs ? `${Math.floor(run.runtimeMs / 60000)}m` : "-",
      results: [],
      artifacts: [],
    }));
  }, [storeRuns]);

  return (
    <AppShell active="start" title="Start">
      <PageBody className="space-y-10">
        <section className="mx-auto max-w-3xl space-y-6 text-center">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            What should the agent do?
          </h1>
          <Textarea
            value={task}
            onChange={(e) => setTask(e.target.value)}
            onKeyDown={(e) => {
              // Enter starts the task (chat-composer UX); Shift+Enter = newline.
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (!submitting) void handleStart();
              }
            }}
            placeholder="Fix failing tests, explain a repo, or open a PR..."
            className="min-h-32 text-base"
          />
          <p className="text-xs text-muted-foreground">
            Press <kbd className="rounded bg-muted px-1 py-0.5">Enter</kbd> to start
            {" · "}
            <kbd className="rounded bg-muted px-1 py-0.5">Shift</kbd>+
            <kbd className="rounded bg-muted px-1 py-0.5">Enter</kbd> for a new line
          </p>

          {reposLoading && displayRepos.length === 0 ? (
            <div className="flex items-center justify-center gap-2 rounded-md border border-border/60 bg-muted/30 p-6 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Loading connected repositories…
            </div>
          ) : noRepos ? (
            <div className="rounded-md border border-border/60 bg-muted/30 p-6 text-left">
              <p className="text-sm font-medium">No connected repositories</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Connect a GitHub repository before the agent can start working.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button asChild>
                  <a href="/onboarding/github">Connect GitHub</a>
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => fetchRepos()}
                  disabled={reposLoading}
                >
                  <RefreshCw
                    className={`mr-2 size-4 ${reposLoading ? "animate-spin" : ""}`}
                  />
                  Refresh
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-end justify-center gap-4 text-left">
              <div className="grid gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs text-muted-foreground">Repo</Label>
                  <button
                    type="button"
                    onClick={() => fetchRepos()}
                    disabled={reposLoading}
                    title="Refresh repositories"
                    className="text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`size-3.5 ${reposLoading ? "animate-spin" : ""}`}
                    />
                  </button>
                </div>
                <Select value={repo} onValueChange={setRepo}>
                  <SelectTrigger className="w-56">
                    <SelectValue placeholder="Select a repo" />
                  </SelectTrigger>
                  <SelectContent>
                    {displayRepos.map((r) => (
                      <SelectItem key={r.id} value={r.fullName}>
                        {r.fullName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-1.5">
                <Label className="text-xs text-muted-foreground">Env</Label>
                <Select value={env} onValueChange={setEnv}>
                  <SelectTrigger className="w-40">
                    <SelectValue placeholder="Select env" />
                  </SelectTrigger>
                  <SelectContent>
                    {ENVS.map((e) => (
                      <SelectItem key={e} value={e}>
                        {e}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-1.5">
                <Label className="text-xs text-muted-foreground">Mode</Label>
                <Select value={mode} onValueChange={setMode}>
                  <SelectTrigger className="w-44">
                    <SelectValue placeholder="Select mode" />
                  </SelectTrigger>
                  <SelectContent>
                    {MODES.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {modelOptions.length > 0 && (
                <div className="grid gap-1.5">
                  <Label className="text-xs text-muted-foreground">Model</Label>
                  <Select value={model} onValueChange={setModel}>
                    <SelectTrigger className="w-56">
                      <SelectValue placeholder="Org default" />
                    </SelectTrigger>
                    <SelectContent>
                      {modelOptions.map((id) => (
                        <SelectItem key={id} value={id}>
                          {id}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div className="flex flex-col items-center gap-2">
                <Button
                  size="lg"
                  onClick={handleStart}
                  disabled={submitting || !task.trim()}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Starting…
                    </>
                  ) : (
                    "Start task"
                  )}
                </Button>
                {submitError && (
                  <p className="text-sm text-destructive">{submitError}</p>
                )}
              </div>
            </div>
          )}
        </section>

        <section className="space-y-3">
          <h2 className="text-sm font-medium text-muted-foreground">Suggested tasks</h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {DEMO_SUGGESTED_TASKS.map((suggestion) => (
              <Card
                key={suggestion}
                role="button"
                tabIndex={0}
                onClick={() => setTask(suggestion)}
                className="cursor-pointer transition-colors hover:border-primary/50 hover:bg-muted/40"
              >
                <CardContent className="py-4 text-sm font-medium">{suggestion}</CardContent>
              </Card>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-sm font-medium text-muted-foreground">Recent workspaces</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {displayRepos.map((r) => (
              <Card key={r.id}>
                <CardHeader>
                  <CardTitle className="text-base">{r.fullName}</CardTitle>
                  <CardDescription>
                    {r.note ?? `${r.runsToday ?? 0} runs today`}
                  </CardDescription>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground">
                  Last: {r.lastTask ?? "—"}
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-sm font-medium text-muted-foreground">Recent runs</h2>
          <div className="overflow-x-auto rounded-md border border-border/60">
            <div className="min-w-[32rem] divide-y divide-border/60">
              {displayRuns.map((run) => (
                <a
                  key={run.id}
                  href={`/runs/${run.id}/review`}
                  className="flex items-center gap-4 px-4 py-3 text-sm transition-colors hover:bg-muted/40"
                >
                  <span className="w-24 shrink-0 text-muted-foreground">{run.time}</span>
                  <span className="flex-1 truncate font-medium">{run.task}</span>
                  <span className="shrink-0">
                    <RunStatusBadge status={run.status} />
                  </span>
                  <span className="w-16 shrink-0 text-right tabular-nums text-muted-foreground">
                    {run.cost}
                  </span>
                </a>
              ))}
            </div>
          </div>
        </section>
      </PageBody>
    </AppShell>
  );
}
