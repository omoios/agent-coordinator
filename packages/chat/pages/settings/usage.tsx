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
import { isBillingEnabled } from "@/lib/config";
import { DEMO_USAGE } from "@/lib/demo-data";
import { useUsageStore } from "@/store/usage-store";

export default function UsagePage() {
	// Two distinct concerns: the billing feature flag (real-mode launch gate) and
	// mock/demo display. In mock/demo mode we always show DEMO_USAGE regardless of
	// the billing flag — the redirect/null-return only applies in real mode.
	const billingEnabled = isBillingEnabled();
	const isReal = import.meta.env.VITE_CHAT_MODE === "real";
	const { summary, fetchUsage } = useUsageStore();

	useEffect(() => {
		// Mock/demo mode: always render DEMO_USAGE, no redirect, no API call.
		if (!isReal) return;
		// Real mode: billing is hidden until launch — bounce direct visitors home.
		if (!billingEnabled) {
			window.location.replace("/");
			return;
		}
		fetchUsage();
	}, [billingEnabled, isReal, fetchUsage]);

	const display = useMemo(() => {
		const isReal = import.meta.env.VITE_CHAT_MODE === "real";
		if (!isReal) return DEMO_USAGE;
		if (!summary) {
			return {
				month: "Current month",
				totals: [],
				byRepo: [],
				byKey: [],
			};
		}

		return {
			month: "Current month",
			totals: [
				{ label: "Agent runs", value: String(summary.totals.runs) },
				{
					label: "Sandbox runtime",
					value: `${Math.round(summary.totals.runtimeMs / 60000)}m`,
				},
				{
					label: "Estimated model spend",
					value: `$${summary.totals.modelSpendUsd.toFixed(2)}`,
				},
			],
			byRepo: summary.byRepo.map((row) => ({
				name: row.repo,
				spend: `$${row.modelSpendUsd.toFixed(2)}`,
				runs: row.runs,
			})),
			byKey: summary.byKey.map((row) => ({
				name: row.name ?? (row.apiKeyId ? row.apiKeyId : "Human (no key)"),
				spend: `$${row.modelSpendUsd.toFixed(2)}`,
				runs: row.runs,
			})),
		};
	}, [summary]);

	// Hooks above always run (stable order); render nothing while the redirect
	// effect bounces a direct visitor home. Only real mode without billing is
	// gated — mock/demo always renders DEMO_USAGE (incl. the byKey breakdown).
	if (!billingEnabled && isReal) return null;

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
