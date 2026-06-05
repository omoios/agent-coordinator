import { useEffect, useState } from "react";
import { useParams } from "@void/react";
import { toast } from "sonner";
import { Check, FileText } from "lucide-react";
import { AppShell, PageBody } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useRunsStore } from "@/store/runs-store";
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
import { findRun } from "@/lib/demo-data";
import { getSdkClient } from "@/lib/sdk";
import { deriveRunActivity, type RunActivity } from "@/lib/run-activity";

// Demo-only illustrative content for the platform walkthrough. These render
// ONLY in mock/demo mode (i.e. when a matching DEMO_RUNS entry exists and we are
// not in real mode). Real runs NEVER show this fabricated content: RunRow/
// RunDetail have no diff / changed-files / summary / test-plan / eval-results
// columns yet (they need new backend columns + a DO flush enrichment — see
// docs/gaps-and-issues/details/run-review.md Phase 0), so for real runs those
// panels render honest "not available" empty states. The header status/tests
// badges and the approve/request-changes/discard actions ARE wired to real run
// data via the runs-store below.
const DEMO_CHANGED_FILES = [
  "checkout/session.ts",
  "checkout.test.ts",
  "package.json",
];

const DEMO_AGENT_SUMMARY =
  "The checkout session expiry was being set in seconds while the Stripe SDK " +
  "expects milliseconds, so sessions expired almost immediately. This change " +
  "multiplies the value by 1000 and adds a regression test asserting the " +
  "computed expiry. No runtime control flow was altered.";

const DEMO_TEST_PLAN = ["pnpm test checkout", "pnpm lint"];

const DEMO_EVAL_RESULTS = [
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

function PanelEmpty({ message }: { message: string }) {
  return <p className="text-sm text-muted-foreground">{message}</p>;
}

export default function RunReviewPage() {
  const { id } = useParams<{ id: string }>();
  const { items, approveRun, fetchRun } = useRunsStore();
  const demoRun = findRun(id);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [feedback, setFeedback] = useState(
    "Add a regression test for expired sessions too.",
  );
  const [submitting, setSubmitting] = useState(false);
  // Real run activity derived from the persisted session event log (runId ===
  // sessionId). Best-effort: a fetch/derive failure leaves panels honest-empty.
  const [activity, setActivity] = useState<RunActivity | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState<string | null>(null);

  const isReal = import.meta.env.VITE_CHAT_MODE === "real";
  // Real-mode header data comes from the run record (status + tests). Demo mode
  // falls back to the static demo run. The run is found if either source has it.
  const runRow = items[id];

  useEffect(() => {
    if (isReal) {
      void fetchRun(id);
    }
  }, [isReal, id, fetchRun]);

  useEffect(() => {
    if (!isReal) return;
    const client = getSdkClient();
    if (!client) return;
    let cancelled = false;
    setActivityLoading(true);
    setActivityError(null);
    client.sessions
      .get(id)
      .history()
      .then((history) => {
        if (cancelled) return;
        setActivity(deriveRunActivity(history));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setActivityError(
          err instanceof Error ? err.message : "Failed to load run activity",
        );
      })
      .finally(() => {
        if (!cancelled) setActivityLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isReal, id]);

  // The page renders if we have *any* run reference: a demo run (mock mode) or a
  // fetched run record (real mode). In real mode the record may still be loading,
  // so we don't hard-fail on a missing record until both sources are empty.
  const run = demoRun ?? (runRow ? { id: runRow.runId } : undefined);
  // Real edits whose tool call actually carried inline change content (old→new,
  // write content, or a patch body). Drives the Split Diff panel honestly — no
  // fabricated unified diffs.
  const activityEdits =
    activity?.actions.filter(
      (a) =>
        a.removed !== undefined || a.added !== undefined || a.content !== undefined,
    ) ?? [];

  async function recordDecision(
    decision: "approved" | "changes_requested" | "discarded",
    successMessage: string,
    comment?: string,
  ) {
    setSubmitting(true);
    try {
      await approveRun(id, { decision, ...(comment ? { comment } : {}) });
      toast.success(successMessage);
      if (isReal) void fetchRun(id);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to record decision",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const statusLabel = (() => {
    if (!runRow) return "Awaiting approval";
    switch (runRow.status) {
      case "approved":
        return "Approved";
      case "changes_requested":
        return "Changes requested";
      case "discarded":
        return "Discarded";
      default:
        return "Awaiting approval";
    }
  })();
  const testsStatus = runRow?.testsStatus ?? null;
  // 'failing' -> Failed; any present non-failing status -> Passed; null/empty -> Not run
  // (never claim "Passed" for a real run whose tests never reported).
  const testsBadge: "passed" | "failed" | "none" =
    testsStatus === "failing" ? "failed" : testsStatus ? "passed" : "none";

  if (!run) {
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

  async function sendToAgent() {
    await recordDecision(
      "changes_requested",
      "Changes requested. Agent will revise.",
      feedback,
    );
    setDialogOpen(false);
  }

  const repoLabel = demoRun
    ? demoRun.repo
    : runRow
      ? `${runRow.repoOwner ?? "unknown"}/${runRow.repoName ?? "repo"}`
      : "";

  return (
    <AppShell active="runs" title="Draft PR review">
      <PageBody>
        {/* Header card */}
        <Card>
          <CardHeader>
            <CardTitle>
              {demoRun && !isReal
                ? `Draft PR: ${demoRun.task}`
                : "Run review"}
            </CardTitle>
            <CardDescription>
              Run #{run.id}
              {repoLabel ? ` · ${repoLabel}` : ""}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
              <span className="flex items-center gap-2">
                <span className="text-muted-foreground">Status</span>
                <Badge variant="outline">{statusLabel}</Badge>
              </span>
              <span className="flex items-center gap-2">
                <span className="text-muted-foreground">Tests</span>
                <Badge
                  variant="secondary"
                  className={
                    testsBadge === "passed"
                      ? "text-emerald-500"
                      : testsBadge === "failed"
                        ? "text-destructive"
                        : "text-muted-foreground"
                  }
                >
                  {testsBadge === "passed"
                    ? "Passed"
                    : testsBadge === "failed"
                      ? "Failed"
                      : "Not run"}
                </Badge>
              </span>
              <span className="flex items-center gap-2">
                <span className="text-muted-foreground">Evals</span>
                {demoRun && !isReal ? (
                  <Badge variant="secondary" className="text-emerald-500">
                    Passed
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-muted-foreground">
                    Not available
                  </Badge>
                )}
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
              {demoRun && !isReal ? (
                DEMO_CHANGED_FILES.map((f) => (
                  <a
                    key={f}
                    href="#diff"
                    onClick={(e) => {
                      e.preventDefault();
                      document
                        .getElementById("diff")
                        ?.scrollIntoView({ behavior: "smooth" });
                    }}
                    className="rounded-md px-2 py-1.5 font-mono text-xs hover:bg-accent"
                  >
                    {f}
                  </a>
                ))
              ) : activityLoading ? (
                <PanelEmpty message="Loading run activity…" />
              ) : activityError ? (
                <PanelEmpty message={`Run activity unavailable: ${activityError}`} />
              ) : activity && activity.changedFiles.length > 0 ? (
                activity.changedFiles.map((f) => (
                  <a
                    key={f}
                    href="#diff"
                    onClick={(e) => {
                      e.preventDefault();
                      document
                        .getElementById("diff")
                        ?.scrollIntoView({ behavior: "smooth" });
                    }}
                    className="rounded-md px-2 py-1.5 font-mono text-xs hover:bg-accent"
                  >
                    {f}
                  </a>
                ))
              ) : (
                <PanelEmpty message="No file list available for this run yet." />
              )}
            </CardContent>
          </Card>

          <Card id="diff">
            <CardHeader>
              <CardTitle className="text-base">Split Diff</CardTitle>
              {demoRun && !isReal ? (
                <CardDescription className="font-mono text-xs">
                  checkout/session.ts
                </CardDescription>
              ) : null}
            </CardHeader>
            <CardContent>
              {demoRun && !isReal ? (
                <>
                  <div className="overflow-x-auto rounded-md border font-mono text-xs">
                    <pre className="bg-red-500/10 px-3 py-1 text-red-400">
                      - expiresIn: 3600
                    </pre>
                    <pre className="bg-emerald-500/10 px-3 py-1 text-emerald-400">
                      + expiresIn: 3600 * 1000
                    </pre>
                  </div>
                  <p className="mt-3 text-sm text-muted-foreground">
                    Stripe expects the session expiry in milliseconds, so the
                    value is multiplied by 1000 to keep sessions alive for the
                    full hour.
                  </p>
                </>
              ) : activityLoading ? (
                <PanelEmpty message="Loading run activity…" />
              ) : activityError ? (
                <PanelEmpty message={`Run activity unavailable: ${activityError}`} />
              ) : activityEdits.length > 0 ? (
                <div className="flex flex-col gap-4">
                  {activityEdits.map((a, i) => (
                    <div key={`${a.file ?? a.tool}-${i}`}>
                      <p className="mb-1 font-mono text-xs text-muted-foreground">
                        {a.file ?? a.tool}
                      </p>
                      <div className="overflow-x-auto rounded-md border font-mono text-xs">
                        {a.removed !== undefined &&
                          a.removed.split("\n").map((line, j) => (
                            <pre
                              key={`r${j}`}
                              className="bg-red-500/10 px-3 py-1 text-red-400"
                            >
                              {`- ${line}`}
                            </pre>
                          ))}
                        {a.added !== undefined &&
                          a.added.split("\n").map((line, j) => (
                            <pre
                              key={`a${j}`}
                              className="bg-emerald-500/10 px-3 py-1 text-emerald-400"
                            >
                              {`+ ${line}`}
                            </pre>
                          ))}
                        {a.content !== undefined &&
                          a.content.split("\n").map((line, j) => (
                            <pre
                              key={`c${j}`}
                              className="px-3 py-1 text-muted-foreground"
                            >
                              {line}
                            </pre>
                          ))}
                      </div>
                    </div>
                  ))}
                  <p className="text-xs text-muted-foreground">
                    Actual edit content from the agent&apos;s tool calls — not a
                    reconstructed PR diff.
                  </p>
                </div>
              ) : activity && activity.changedFiles.length > 0 ? (
                <PanelEmpty message="Files were edited, but the tool calls did not carry inline diff content." />
              ) : (
                <PanelEmpty message="No diff available for this run yet." />
              )}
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
              {demoRun && !isReal ? (
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {DEMO_AGENT_SUMMARY}
                </p>
              ) : activityLoading ? (
                <PanelEmpty message="Loading run activity…" />
              ) : activityError ? (
                <PanelEmpty message={`Run activity unavailable: ${activityError}`} />
              ) : activity?.summary ? (
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                  {activity.summary}
                </p>
              ) : (
                <PanelEmpty message="No summary available for this run yet." />
              )}
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Test Plan</CardTitle>
              </CardHeader>
              <CardContent>
                {demoRun && !isReal ? (
                  <ul className="flex flex-col gap-1.5">
                    {DEMO_TEST_PLAN.map((t) => (
                      <CheckRow key={t} label={t} />
                    ))}
                  </ul>
                ) : (
                  <PanelEmpty message="No test plan available for this run yet." />
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Eval Results</CardTitle>
              </CardHeader>
              <CardContent>
                {demoRun && !isReal ? (
                  <ul className="flex flex-col gap-1.5">
                    {DEMO_EVAL_RESULTS.map((e) => (
                      <CheckRow key={e} label={e} />
                    ))}
                  </ul>
                ) : (
                  <PanelEmpty message="No eval results available for this run yet." />
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Risk</CardTitle>
            </CardHeader>
            <CardContent>
              {demoRun && !isReal ? (
                <p className="text-sm text-muted-foreground">
                  Low. Test-only change. No runtime behavior changed.
                </p>
              ) : (
                <PanelEmpty message="No risk assessment available for this run yet." />
              )}
            </CardContent>
          </Card>
        </div>

        {/* Action bar */}
        <div className="sticky bottom-0 mt-6 flex flex-wrap gap-2 border-t bg-background/95 py-4 backdrop-blur supports-[backdrop-filter]:bg-background/60">
          <Button
            disabled={submitting}
            onClick={() =>
              recordDecision("approved", "Draft PR approved")
            }
          >
            Approve Draft PR
          </Button>
          <Button
            variant="outline"
            disabled={submitting}
            onClick={() => setDialogOpen(true)}
          >
            Request Changes
          </Button>
          <Button
            variant="outline"
            disabled={submitting}
            onClick={() => recordDecision("discarded", "Run discarded")}
          >
            Discard
          </Button>
          {/* TODO(run-review PARTIAL): no rerun endpoint exists yet. */}
          <Button
            variant="outline"
            onClick={() =>
              toast.info("Rerun Tests — endpoint not yet available.")
            }
          >
            Rerun Tests
          </Button>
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
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              rows={4}
            />
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button onClick={sendToAgent} disabled={submitting}>
              Send to Agent
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
