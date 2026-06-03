import type { RunRow } from "@agent-coordinator/sdk";
import { Check, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AppShell, PageBody } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetFooter,
	SheetHeader,
	SheetTitle,
} from "@/components/ui/sheet";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { DEMO_RUNS, type DemoRun, type RunStatus } from "@/lib/demo-data";
import { useRunsStore } from "@/store/runs-store";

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
		results: [
			{
				label: "Status",
				ok: run.status === "completed" || run.status === "passed",
			},
		],
		artifacts: run.traceId ? [run.traceId] : [],
	};
}

function StatusBadge({ status }: { status: RunStatus }) {
	if (status === "failed") return <Badge variant="destructive">{status}</Badge>;
	if (status === "running" || status === "awaiting approval")
		return <Badge variant="outline">{status}</Badge>;
	// passed / completed / PR opened -> success-ish
	return (
		<Badge variant="secondary" className="text-emerald-500">
			{status}
		</Badge>
	);
}

const FILTERS: { label: string; placeholder: string; options: string[] }[] = [
	{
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
		label: "Actor",
		placeholder: "All actors",
		options: ["All actors", "Kevin", "CI Repair Bot", "API key"],
	},
	{
		label: "Date",
		placeholder: "Any time",
		options: ["Any time", "Today", "This week", "This month"],
	},
];

export default function RunsPage() {
	const { runs: storeRuns, fetchRuns } = useRunsStore();
	const [selected, setSelected] = useState<DemoRun | null>(null);
	const isRealMode = import.meta.env.VITE_CHAT_MODE === "real";

	useEffect(() => {
		if (!isRealMode) return;
		void fetchRuns();
	}, [fetchRuns]);

	const displayRuns = useMemo(() => {
		if (!isRealMode) return DEMO_RUNS;
		if (storeRuns.length === 0) return [];
		return storeRuns.map(adaptRunToDisplay);
	}, [storeRuns]);

	return (
		<AppShell active="runs" title="Run History">
			<PageBody>
				{/* Filter bar (visual placeholders only) */}
				<div className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:flex-wrap sm:items-end">
					{FILTERS.map((f) => (
						<div key={f.label} className="flex flex-col gap-1.5">
							<Label className="text-xs text-muted-foreground">{f.label}</Label>
							<Select>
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
							className="w-full sm:min-w-[200px]"
						/>
					</div>
				</div>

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
									<TableCell className="whitespace-nowrap">
										{run.actor}
									</TableCell>
									<TableCell>
										<StatusBadge status={run.status} />
									</TableCell>
									<TableCell className="text-right font-mono">
										{run.cost}
									</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				</div>
			</PageBody>

			{/* Run detail drawer */}
			<Sheet
				open={selected !== null}
				onOpenChange={(open) => !open && setSelected(null)}
			>
				<SheetContent
					side="right"
					className="w-full overflow-y-auto sm:max-w-md"
				>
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
										<StatusBadge status={selected.status} />
									</dd>
									<dt className="text-muted-foreground">Cost</dt>
									<dd className="font-mono">{selected.cost}</dd>
									<dt className="text-muted-foreground">Runtime</dt>
									<dd className="font-mono">{selected.runtime}</dd>
								</dl>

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
												<span className={!r.ok ? "text-muted-foreground" : ""}>
													{r.label}
												</span>
											</li>
										))}
									</ul>
								</section>

								<Separator />

								<section>
									<h3 className="mb-2 text-sm font-semibold">Artifacts</h3>
									<div className="flex flex-wrap gap-2">
										{selected.artifacts.map((a) => (
											<a
												key={a}
												href={`/runs/${selected.id}/review#${encodeURIComponent(a)}`}
												className="rounded-md border bg-muted px-2 py-1 font-mono text-xs hover:bg-accent"
											>
												{a}
											</a>
										))}
									</div>
								</section>
							</div>

							<SheetFooter className="grid grid-cols-2 gap-2">
								<Button asChild variant="outline">
									<a href="/">Open thread</a>
								</Button>
								<Button asChild variant="outline">
									<a href={`/runs/${selected.id}/review`}>Open diff</a>
								</Button>
								<Button variant="outline">Export report</Button>
								<Button variant="outline">Fork run</Button>
							</SheetFooter>
						</>
					)}
				</SheetContent>
			</Sheet>
		</AppShell>
	);
}
