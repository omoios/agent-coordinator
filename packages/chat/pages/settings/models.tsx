import { useEffect, useMemo } from "react";
import { AppShell, PageBody } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { DEMO_MODEL_DEFAULTS, DEMO_PROVIDER_KEYS } from "@/lib/demo-data";
import { useSecretsStore } from "@/store/secrets-store";

export default function ModelsPage() {
	const { secrets: storeSecrets, fetchSecrets } = useSecretsStore();

	useEffect(() => {
		fetchSecrets();
	}, [fetchSecrets]);

	const { providerKeys, modelDefaults } = useMemo(() => {
		const isReal = import.meta.env.VITE_CHAT_MODE === "real";
		if (!isReal) return { providerKeys: DEMO_PROVIDER_KEYS, modelDefaults: DEMO_MODEL_DEFAULTS };
		if (storeSecrets.length === 0) return { providerKeys: [], modelDefaults: [] };
		// Real mode: show secrets that look like provider API keys
		const providerKeys = storeSecrets
			.filter(s => s.key.includes('API_KEY') || s.key.includes('SECRET') || s.key.includes('TOKEN'))
			.map(s => ({
				provider: s.key.replace(/_API_KEY|_SECRET|_TOKEN/g, ''),
				label: s.key,
				status: 'active' as const,
				detail: `created ${new Date(s.createdAt).toLocaleDateString()}`,
			}));
		return { providerKeys, modelDefaults: [] };
	}, [storeSecrets]);

	return (
		<AppShell active="models" title="Models and Providers">
			<PageBody className="space-y-6">
				<p className="text-sm text-muted-foreground">
					Mode: Direct provider keys&nbsp;&nbsp;·&nbsp;&nbsp;Gateway: planned
					later
				</p>

				<Card>
					<CardHeader>
						<CardTitle>Provider Keys</CardTitle>
						<CardDescription>
							API keys used to reach each model provider directly.
						</CardDescription>
					</CardHeader>
					<CardContent className="divide-y divide-border">
						{providerKeys.map((key) => (
							<div
								key={`${key.provider}-${key.label}`}
								className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
							>
								<div className="min-w-0">
									<div className="flex flex-wrap items-center gap-2">
										<span className="font-medium">{key.provider}</span>
										<span className="text-sm text-muted-foreground">
											{key.label}
										</span>
									</div>
									<p className="text-xs text-muted-foreground">{key.detail}</p>
								</div>
								{key.status === "active" ? (
									<Badge variant="secondary" className="w-fit text-emerald-500">
										active
									</Badge>
								) : (
									<Badge variant="outline" className="w-fit">
										inactive
									</Badge>
								)}
							</div>
						))}
					</CardContent>
				</Card>

				<Card>
					<CardHeader>
						<CardTitle>Model Defaults</CardTitle>
						<CardDescription>
							Models assigned to each agent role.
						</CardDescription>
					</CardHeader>
					<CardContent className="divide-y divide-border">
						{modelDefaults.map((def) => (
							<div
								key={def.role}
								className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
							>
								<span className="text-sm text-muted-foreground">
									{def.role}
								</span>
								<span className="font-medium">{def.value}</span>
							</div>
						))}
					</CardContent>
				</Card>

				<Card>
					<CardHeader>
						<CardTitle>Future Gateway</CardTitle>
					</CardHeader>
					<CardContent>
						<p className="text-sm text-muted-foreground">
							Planned: one gateway URL, run-scoped model tokens, routing,
							budgets, fallback, and usage tracking.
						</p>
					</CardContent>
				</Card>

				<div className="flex flex-wrap gap-3">
					<Button>Add provider key</Button>
					<Button variant="outline">Save defaults</Button>
				</div>
			</PageBody>
		</AppShell>
	);
}
