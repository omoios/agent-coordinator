import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { AppShell, PageBody } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DEMO_REPOS, DEMO_RUNS, DEMO_SUGGESTED_TASKS, type RunStatus } from "@/lib/demo-data";

const ENVS = ["dev", "staging", "production"];
const MODES = ["read-only", "suggest patch", "draft PR"];

function statusBadge(status: RunStatus) {
  switch (status) {
    case "failed":
      return <Badge variant="destructive">{status}</Badge>;
    case "running":
    case "awaiting approval":
      return <Badge variant="outline">{status}</Badge>;
    default:
      return (
        <Badge variant="secondary" className="text-emerald-500">
          {status}
        </Badge>
      );
  }
}

export default function StartPage() {
  const [task, setTask] = useState("");
  const [repo, setRepo] = useState(DEMO_REPOS[0]?.fullName ?? "");
  const [env, setEnv] = useState("staging");
  const [mode, setMode] = useState("draft PR");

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
            placeholder="Fix failing tests, explain a repo, or open a PR..."
            className="min-h-32 text-base"
          />

          <div className="flex flex-wrap items-end justify-center gap-4 text-left">
            <div className="grid gap-1.5">
              <Label className="text-xs text-muted-foreground">Repo</Label>
              <Select value={repo} onValueChange={setRepo}>
                <SelectTrigger className="w-56">
                  <SelectValue placeholder="Select a repo" />
                </SelectTrigger>
                <SelectContent>
                  {DEMO_REPOS.map((r) => (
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

            <Button size="lg">Start task</Button>
          </div>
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
            {DEMO_REPOS.map((r) => (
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
              {DEMO_RUNS.map((run) => (
                <a
                  key={run.id}
                  href={`/runs/${run.id}/review`}
                  className="flex items-center gap-4 px-4 py-3 text-sm transition-colors hover:bg-muted/40"
                >
                  <span className="w-24 shrink-0 text-muted-foreground">{run.time}</span>
                  <span className="flex-1 truncate font-medium">{run.task}</span>
                  <span className="shrink-0">{statusBadge(run.status)}</span>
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
