import type { RunRow } from "@agent-coordinator/sdk";
import { Check, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AppShell, PageBody } from "@/components/app-shell";
import { RunStatusBadge, mapRunStatus } from "@/components/run-status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { setChatMode } from "@/lib/config";
import { DEMO_RUNS, type DemoRun } from "@/lib/demo-data";
import { deriveRunActivity, type RunActivity } from "@/lib/run-activity";
import { buildRunReport } from "@/lib/run-report";
import { getSdkClient } from "@/lib/sdk";
import { cn } from "@/lib/utils";
import { useRunsStore } from "@/store/runs-store";
import { useSessionsStore } from "@/store/sessions-store";

// Unified display shape rendered by both the table and the detail sheet.
// In mock mode this is the `DemoRun` itself; in real mode each `RunRow` is
// mapped into the same shape (with placeholders for fields the SDK lacks).
type DisplayRun = DemoRun;

function mapRunRow(run: RunRow): DisplayRun {
  const repo = `${run.repoOwner ?? "unknown"}/${run.repoName ?? "repo"}`;
  return {
    id: run.runId,
    time: run.createdAt ? new Date(run.createdAt).toLocaleDateString() : "—",
    task: run.repoName || "Run",
    repo,
    actor: run.actorUserId || "system",
    status: mapRunStatus(run.status),
    cost: run.modelSpendUsd ? `$${run.modelSpendUsd.toFixed(2)}` : "-",
    environment: run.sandboxProvider || "default",
    sandbox: run.sandboxProvider || "modal",
    modelMode: "default",
    runtime: run.runtimeMs
      ? `${Math.floor(run.runtimeMs / 60000)}m`
      : "-",
    results: [],
    artifacts: [],
  };
}

const FILTERS = [
  {
    key: "repo" as const,
    label: "Repo",
    placeholder: "All repos",
    options: [
      "All repos",
      "background-agent-ui",
      "api-server",
      "resume-builder",
      "job-board",
    ],
  },
  {
    key: "status" as const,
    label: "Status",
    placeholder: "All statuses",
    options: [
      "All statuses",
      "running",
      "awaiting approval",
      "PR opened",
      "passed",
      "completed",
      "failed",
    ],
  },
  {
    key: "actor" as const,
    label: "Actor",
    placeholder: "All actors",
    options: ["All actors", "Kevin", "CI Repair Bot", "API key"],
  },
  {
    key: "date" as const,
    label: "Date",
    placeholder: "Any time",
    options: ["Any time", "Today", "This week", "This month"],
  },
];

interface RunsFilters {
  search: string;
  repo: string | null;
  status: string | null;
  actor: string | null;
  date: string | null;
}

const DEFAULT_FILTERS: RunsFilters = {
  search: "",
  repo: null,
  status: null,
  actor: null,
  date: null,
};

const FILTER_RESET = new Set([
  "All repos",
  "All statuses",
  "All actors",
  "Any time",
]);

// Trigger a client-side download of text content as a file (no backend). Builds
// a Blob, clicks a transient <a download>, then revokes the object URL.
function downloadTextFile(filename: string, content: string, mime = "text/markdown"): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// The original task of a run = the first non-empty inbound message's content.
// `messages()` (and thus history) returns oldest-first, so the first user
// message is the task that started the run.
async function fetchOriginalTask(runId: string): Promise<string | undefined> {
  const client = getSdkClient();
  if (!client) return undefined;
  const history = await client.sessions.get(runId).history();
  for (const { message } of history) {
    const content = message.content.trim();
    if (content.length > 0) return content;
  }
  return undefined;
}

// Best-effort derivation of a run's real activity for the exported report.
// Returns undefined when history can't be fetched so the report stays honest
// (metadata only) rather than fabricating activity.
async function fetchActivity(runId: string): Promise<RunActivity | undefined> {
  const client = getSdkClient();
  if (!client) return undefined;
  try {
    return deriveRunActivity(await client.sessions.get(runId).history());
  } catch {
    return undefined;
  }
}

export default function RunsPage() {
  const { runs: storeRuns, loading, error, fetchRuns } = useRunsStore();
  const [selected, setSelected] = useState<DisplayRun | null>(null);
  const [filters, setFilters] = useState<RunsFilters>(DEFAULT_FILTERS);

  useEffect(() => {
    fetchRuns();
  }, [fetchRuns]);

  const displayRuns = useMemo<DisplayRun[]>(() => {
    const isReal = import.meta.env.VITE_CHAT_MODE === "real";
    const base: DisplayRun[] = isReal ? storeRuns.map(mapRunRow) : DEMO_RUNS;

    return base.filter((run) => {
      if (filters.repo && !run.repo.toLowerCase().includes(filters.repo.toLowerCase()))
        return false;
      if (filters.status && run.status !== filters.status) return false;
      if (filters.actor && run.actor !== filters.actor) return false;
      if (filters.search) {
        const q = filters.search.toLowerCase();
        const haystack = `${run.task} ${run.repo} ${run.actor} ${run.status}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [storeRuns, filters]);

  const isReal = import.meta.env.VITE_CHAT_MODE === "real";

  // Export report: build a markdown report from the run's REAL metadata (the
  // backing RunRow) plus its best-effort derived activity, then download it
  // client-side. Mock/demo keeps its "coming soon" toast (no real run data).
  const handleExport = useCallback(
    async (run: DisplayRun) => {
      if (!isReal) {
        toast.info("Report export coming soon.");
        return;
      }
      const runRow = storeRuns.find((r) => r.runId === run.id);
      if (!runRow) {
        toast.error("Run data is unavailable for export.");
        return;
      }
      try {
        const activity = await fetchActivity(run.id);
        downloadTextFile(`run-${run.id}.md`, buildRunReport(runRow, activity));
        toast.success(`Exported run-${run.id}.md`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to export report.");
      }
    },
    [isReal, storeRuns],
  );

  // Fork run: re-run with the SAME inputs. Recover the original task (first user
  // message of the run's history), create a NEW session on the same repo, stash
  // the task for the chat runtime to auto-send, and navigate into it. If the
  // task can't be recovered, fall back honestly to the Start page with the repo
  // preselected. Mock/demo keeps its "coming soon" toast.
  const handleFork = useCallback(
    async (run: DisplayRun) => {
      if (!isReal) {
        toast.info("Run forking coming soon.");
        return;
      }
      const runRow = storeRuns.find((r) => r.runId === run.id);
      const repo =
        runRow?.repoOwner && runRow.repoName
          ? `${runRow.repoOwner}/${runRow.repoName}`
          : undefined;
      try {
        const task = await fetchOriginalTask(run.id);
        if (!task) {
          // Honest fallback: no recoverable task → Start page, repo preselected.
          toast.info("Original task unavailable — opening Start with the repo preselected.");
          const query = repo ? `?repo=${encodeURIComponent(repo)}` : "";
          window.location.href = `/start${query}`;
          return;
        }
        const title = `Fork of ${run.id}`;
        const session = await useSessionsStore
          .getState()
          .createSession({ title, ...(repo ? { repo } : {}) });
        await session.start();
        window.sessionStorage.setItem(`ac:start-prompt:${session.id}`, task);
        setChatMode("real", { sessionId: session.id, title, ...(repo ? { repo } : {}) });
        window.location.href = `/?sessionId=${session.id}`;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to fork run.");
      }
    },
    [isReal, storeRuns],
  );

  return (
    <AppShell active="runs" title="Run History">
      <PageBody>
        {/* Filter bar */}
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:flex-wrap sm:items-end">
          {FILTERS.map((f) => (
            <div key={f.label} className="flex flex-col gap-1.5">
              <Label className="text-xs text-muted-foreground">{f.label}</Label>
              <Select
                value={filters[f.key] ?? ""}
                onValueChange={(v) =>
                  setFilters((prev) => ({
                    ...prev,
                    [f.key]: FILTER_RESET.has(v) ? null : v,
                  }))
                }
              >
                <SelectTrigger className="w-full sm:w-[170px]">
                  <SelectValue placeholder={f.placeholder} />
                </SelectTrigger>
                <SelectContent>
                  {f.options.map((o) => (
                    <SelectItem key={o} value={o}>
                      {o}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ))}
          <div className="flex flex-1 flex-col gap-1.5">
            <Label className="text-xs text-muted-foreground">Search</Label>
            <Input
              placeholder="Search runs…"
              value={filters.search}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, search: e.target.value }))
              }
              className="w-full sm:min-w-[200px]"
            />
          </div>
        </div>

        {loading && (
          <div className="mt-6 flex justify-center py-8">
            <span className="text-sm text-muted-foreground">Loading runs…</span>
          </div>
        )}
        {error && (
          <div className="mt-6 rounded-md bg-destructive/10 p-4 text-sm text-destructive">
            {error}
          </div>
        )}

        {/* Runs table */}
        <div className="mt-6 overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Task</TableHead>
                <TableHead>Repo</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {displayRuns.map((run) => (
                <TableRow
                  key={run.id}
                  onClick={() => setSelected(run)}
                  className="cursor-pointer"
                >
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {run.time}
                  </TableCell>
                  <TableCell className="font-medium">{run.task}</TableCell>
                  <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                    {run.repo}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{run.actor}</TableCell>
                  <TableCell>
                    <RunStatusBadge status={run.status} />
                  </TableCell>
                  <TableCell className="text-right font-mono">{run.cost}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </PageBody>

      {/* Run detail drawer */}
      <Sheet open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle>Run #{selected.id}</SheetTitle>
                <SheetDescription>{selected.task}</SheetDescription>
              </SheetHeader>

              <div className="flex flex-col gap-4 px-4">
                <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-2 text-sm">
                  <dt className="text-muted-foreground">Repo</dt>
                  <dd className="font-mono text-xs">{selected.repo}</dd>
                  <dt className="text-muted-foreground">Environment</dt>
                  <dd>{selected.environment}</dd>
                  <dt className="text-muted-foreground">Started by</dt>
                  <dd>{selected.actor}</dd>
                  <dt className="text-muted-foreground">Sandbox</dt>
                  <dd>{selected.sandbox}</dd>
                  <dt className="text-muted-foreground">Model mode</dt>
                  <dd>{selected.modelMode}</dd>
                  <dt className="text-muted-foreground">Status</dt>
                  <dd>
                    <RunStatusBadge status={selected.status} />
                  </dd>
                  <dt className="text-muted-foreground">Cost</dt>
                  <dd className="font-mono">{selected.cost}</dd>
                  <dt className="text-muted-foreground">Runtime</dt>
                  <dd className="font-mono">{selected.runtime}</dd>
                </dl>

                {selected.results.length > 0 && (
                  <>
                    <Separator />
                    <section>
                      <h3 className="mb-2 text-sm font-semibold">Results</h3>
                      <ul className="flex flex-col gap-1.5 text-sm">
                        {selected.results.map((r) => (
                          <li key={r.label} className="flex items-center gap-2">
                            {r.ok ? (
                              <Check className="size-4 text-emerald-500" />
                            ) : (
                              <X className="size-4 text-destructive" />
                            )}
                            <span className={cn(!r.ok && "text-muted-foreground")}>
                              {r.label}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  </>
                )}

                {selected.artifacts.length > 0 && (
                  <>
                    <Separator />
                    <section>
                      <h3 className="mb-2 text-sm font-semibold">Artifacts</h3>
                      <div className="flex flex-wrap gap-2">
                        {selected.artifacts.map((a) => (
                          <button
                            key={a}
                            type="button"
                            onClick={() =>
                              toast.info(
                                "Artifact downloads are not available in demo mode.",
                              )
                            }
                            className="rounded-md border bg-muted px-2 py-1 font-mono text-xs hover:bg-accent"
                          >
                            {a}
                          </button>
                        ))}
                      </div>
                    </section>
                  </>
                )}
              </div>

              <SheetFooter className="grid grid-cols-2 gap-2">
                <Button asChild variant="outline">
                  <a href={`/?sessionId=${encodeURIComponent(selected.id)}`}>
                    Open thread
                  </a>
                </Button>
                <Button asChild variant="outline">
                  <a href={`/runs/${selected.id}/review`}>Open diff</a>
                </Button>
                <Button variant="outline" onClick={() => void handleExport(selected)}>
                  Export report
                </Button>
                <Button variant="outline" onClick={() => void handleFork(selected)}>
                  Fork run
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </AppShell>
  );
}
