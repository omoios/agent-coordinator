import { useEffect, useMemo } from "react";
import { AppShell, PageBody } from "@/components/app-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { DEMO_USAGE } from "@/lib/demo-data";
import { useRunsStore } from "@/store/runs-store";

export default function UsagePage() {
	const { runs: storeRuns, fetchRuns } = useRunsStore();

	useEffect(() => {
		fetchRuns();
	}, [fetchRuns]);

	const display = useMemo(() => {
		const isReal = import.meta.env.VITE_CHAT_MODE === "real";
		if (!isReal) return DEMO_USAGE;
		if (storeRuns.length === 0) {
			return {
				month: "Current month",
				totals: [],
				byRepo: [],
				byKey: [],
			};
		}
		
		const totalSpend = storeRuns.reduce((s, r) => s + r.modelSpendUsd, 0);
		const totalRuntime = storeRuns.reduce((s, r) => s + (r.runtimeMs ?? 0), 0);
		const repoMap = new Map<string, { spend: number; runs: number }>();
		for (const r of storeRuns) {
			const repo = `${r.repoOwner}/${r.repoName}`;
			const entry = repoMap.get(repo) ?? { spend: 0, runs: 0 };
			entry.spend += r.modelSpendUsd;
			entry.runs += 1;
			repoMap.set(repo, entry);
		}
		return {
			month: "Current month",
			totals: [
				{ label: "Agent runs", value: String(storeRuns.length) },
				{ label: "Sandbox runtime", value: `${Math.round(totalRuntime / 60000)}m` },
				{ label: "Estimated model spend", value: `$${totalSpend.toFixed(2)}` },
			],
			byRepo: Array.from(repoMap.entries()).map(([name, v]) => ({
				name,
				spend: `$${v.spend.toFixed(2)}`,
				runs: v.runs,
			})),
			byKey: [],
		};
	}, [storeRuns]);

	return (
		<AppShell active="usage" title="Usage">
			<PageBody className="space-y-6">
				<section className="space-y-3">
					<h2 className="text-sm font-medium text-muted-foreground">
						{display.month}
					</h2>
					<div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-5">
						{display.totals.map((total) => (
							<Card key={total.label}>
								<CardHeader className="pb-2">
									<CardTitle className="text-xs font-medium text-muted-foreground">
										{total.label}
									</CardTitle>
								</CardHeader>
								<CardContent>
									<p className="text-2xl font-semibold tabular-nums">
										{total.value}
									</p>
								</CardContent>
							</Card>
						))}
					</div>
				</section>

				<Card>
					<CardHeader>
						<CardTitle>Usage by repo</CardTitle>
					</CardHeader>
					<CardContent>
						<div className="overflow-x-auto">
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>Repo</TableHead>
										<TableHead className="text-right">Spend</TableHead>
										<TableHead className="text-right">Runs</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{display.byRepo.map((row) => (
										<TableRow key={row.name}>
											<TableCell className="font-medium">{row.name}</TableCell>
											<TableCell className="text-right tabular-nums">
												{row.spend}
											</TableCell>
											<TableCell className="text-right text-muted-foreground tabular-nums">
												{`${row.runs} runs`}
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</div>
					</CardContent>
				</Card>

				<Card>
					<CardHeader>
						<CardTitle>Usage by API key</CardTitle>
					</CardHeader>
					<CardContent>
						<div className="overflow-x-auto">
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>API key</TableHead>
										<TableHead className="text-right">Spend</TableHead>
										<TableHead className="text-right">Runs</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{display.byKey.map((row) => (
										<TableRow key={row.name}>
											<TableCell className="font-medium">{row.name}</TableCell>
											<TableCell className="text-right tabular-nums">
												{row.spend}
											</TableCell>
											<TableCell className="text-right text-muted-foreground tabular-nums">
												{`${row.runs} runs`}
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</div>
					</CardContent>
				</Card>
			</PageBody>
		</AppShell>
	);
}
