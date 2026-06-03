import type { RunRow } from "@agent-coordinator/sdk";
import { Check, FileText } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useParams } from "@void/react";
import { AppShell, PageBody } from "@/components/app-shell";
import { useRunsStore } from "@/store/runs-store";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { findRun, type DemoRun, type RunStatus } from "@/lib/demo-data";

const CHANGED_FILES = ["checkout/session.ts", "checkout.test.ts", "package.json"];

const AGENT_SUMMARY =
  "The checkout session expiry was being set in seconds while the Stripe SDK " +
  "expects milliseconds, so sessions expired almost immediately. This change " +
  "multiplies the value by 1000 and adds a regression test asserting the " +
  "computed expiry. No runtime control flow was altered.";

const TEST_PLAN = ["pnpm test checkout", "pnpm lint"];

const EVAL_RESULTS = [
  "Tests must pass",
  "No secret leaks",
  "Diff is minimal",
  "No unrelated files changed",
];

function CheckRow({ label }: { label: string }) {
  return (
    <li className="flex items-center gap-2 text-sm">
      <Check className="size-4 text-emerald-500" />
      <span>{label}</span>
    </li>
  );
}

function mapStatus(status: string): RunStatus {
  switch (status) {
    case "running":
      return "running";
    case "awaiting_approval":
      return "awaiting approval";
    case "pr_opened":
    case "pr_created":
      return "PR opened";
    case "passed":
      return "passed";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    default:
      return "completed";
  }
}

function adaptRunToDisplay(run: RunRow): DemoRun {
  const repoOwner = run.repoOwner ?? "unknown";
  const repoName = run.repoName ?? "unknown";
  const runtime = run.runtimeMs
    ? `${Math.floor(run.runtimeMs / 60000)}m ${Math.floor((run.runtimeMs % 60000) / 1000)}s`
    : "-";

  return {
    id: run.runId,
    time: new Date(run.createdAt).toLocaleTimeString(),
    task: run.repoName || "Unknown",
    repo: `${repoOwner}/${repoName}`,
    actor: run.actorUserId || "system",
    status: mapStatus(run.status),
    cost: run.modelSpendUsd ? `$${run.modelSpendUsd.toFixed(2)}` : "-",
    environment: run.sandboxProvider || "default",
    sandbox: run.sandboxProvider || "modal",
    modelMode: "default",
    runtime,
    results: [{ label: "Status", ok: run.status === "completed" || run.status === "passed" }],
    artifacts: run.traceId ? [run.traceId] : [],
  };
}

export default function RunReviewPage() {
  const { id } = useParams<{ id: string }>();
  const { items, fetchRun, loading } = useRunsStore();
  const [dialogOpen, setDialogOpen] = useState(false);
  const isRealMode = import.meta.env.VITE_CHAT_MODE === "real";

  useEffect(() => {
    if (!isRealMode || !id) return;
    void fetchRun(id);
  }, [fetchRun, id]);

  const run = useMemo(() => {
    if (!id) return undefined;
    if (!isRealMode) return findRun(id);

    const storeRun = items[id];
    return storeRun ? adaptRunToDisplay(storeRun) : undefined;
  }, [id, items]);

  const shouldShowNotFound = !run && (!isRealMode || !loading);

  if (shouldShowNotFound) {
    return (
      <AppShell active="runs" title="Draft PR review">
        <PageBody>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileText />
              </EmptyMedia>
              <EmptyTitle>Run not found</EmptyTitle>
              <EmptyDescription>
                No run matches id <span className="font-mono">{id}</span>.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button asChild variant="outline">
                <a href="/runs">Back to runs</a>
              </Button>
            </EmptyContent>
          </Empty>
        </PageBody>
      </AppShell>
    );
  }

  function sendToAgent() {
    setDialogOpen(false);
    toast.success("Sent to agent.");
  }

  return (
    <AppShell active="runs" title="Draft PR review">
      <PageBody>
        {/* Header card */}
        <Card>
          <CardHeader>
            <CardTitle>Draft PR: Fix checkout session expiry</CardTitle>
            <CardDescription>
              Run #{run?.id} · {run?.repo ?? '-'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
              <span className="flex items-center gap-2">
                <span className="text-muted-foreground">Status</span>
                <Badge variant="outline">Awaiting approval</Badge>
              </span>
              <span className="flex items-center gap-2">
                <span className="text-muted-foreground">Tests</span>
                <Badge variant="secondary" className="text-emerald-500">
                  Passed
                </Badge>
              </span>
              <span className="flex items-center gap-2">
                <span className="text-muted-foreground">Evals</span>
                <Badge variant="secondary" className="text-emerald-500">
                  Passed
                </Badge>
              </span>
            </div>
          </CardContent>
        </Card>

        {/* Two-column diff layout */}
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[220px_1fr]">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Changed Files</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1">
              {CHANGED_FILES.map((f) => (
                 <a
                   key={f}
                   href={`/runs/${run?.id ?? id}/review#${encodeURIComponent(f)}`}
                   className="rounded-md px-2 py-1.5 font-mono text-xs hover:bg-accent"
                 >
                  {f}
                </a>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Split Diff</CardTitle>
              <CardDescription className="font-mono text-xs">
                checkout/session.ts
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto rounded-md border font-mono text-xs">
                <pre className="bg-red-500/10 px-3 py-1 text-red-400">
                  - expiresIn: 3600
                </pre>
                <pre className="bg-emerald-500/10 px-3 py-1 text-emerald-400">
                  + expiresIn: 3600 * 1000
                </pre>
              </div>
              <p className="mt-3 text-sm text-muted-foreground">
                Stripe expects the session expiry in milliseconds, so the value
                is multiplied by 1000 to keep sessions alive for the full hour.
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Full-width detail cards */}
        <div className="mt-6 flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Agent Summary</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {AGENT_SUMMARY}
              </p>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Test Plan</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="flex flex-col gap-1.5">
                  {TEST_PLAN.map((t) => (
                    <CheckRow key={t} label={t} />
                  ))}
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Eval Results</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="flex flex-col gap-1.5">
                  {EVAL_RESULTS.map((e) => (
                    <CheckRow key={e} label={e} />
                  ))}
                </ul>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Risk</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Low. Test-only change. No runtime behavior changed.
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Action bar */}
        <div className="sticky bottom-0 mt-6 flex flex-wrap gap-2 border-t bg-background/95 py-4 backdrop-blur supports-[backdrop-filter]:bg-background/60">
          <Button>Approve Draft PR</Button>
          <Button variant="outline" onClick={() => setDialogOpen(true)}>
            Request Changes
          </Button>
          <Button variant="outline">Discard</Button>
          <Button variant="outline">Rerun Tests</Button>
        </div>
      </PageBody>

      {/* Request changes modal */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Request Changes</DialogTitle>
            <DialogDescription>
              Send feedback to the agent. It will revise the draft PR and re-run
              the checks.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="request-changes">Feedback</Label>
            <Textarea
              id="request-changes"
              defaultValue="Add a regression test for expired sessions too."
              rows={4}
            />
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button onClick={sendToAgent}>Send to Agent</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
