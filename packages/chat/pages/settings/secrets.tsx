import { AlertTriangle, Check, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AppShell, PageBody } from "@/components/app-shell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import type { SecretSummary } from "@agent-coordinator/sdk";
import {
	DEMO_SECRETS,
	type DemoSecret,
	type SecretScope,
	type SecretStatus,
} from "@/lib/demo-data";
import { useSecretsStore } from "@/store/secrets-store";

const SCOPE_LABEL: Record<SecretScope, string> = {
	org: "organization",
	team: "team",
	repo: "repo",
	staging: "environment / staging",
	environment: "environment",
};

function StatusBadge({ status }: { status: DemoSecret["status"] }) {
	if (status === "active") {
		return (
			<Badge variant="secondary" className="text-emerald-500">
				active
			</Badge>
		);
	}
	if (status === "disabled") {
		return (
			<Badge variant="outline" className="text-muted-foreground">
				disabled
			</Badge>
		);
	}
	return <Badge variant="destructive">missing</Badge>;
}

// Static "used by" detail for the drawer — environment profile plus a couple of
// agent runs. Placeholder only.
const USED_BY_DETAIL = [
	"environment profile: staging",
	"agent run run_1024",
	"agent run run_1019",
];

export default function SecretsPage() {
	const {
		secrets: storeSecrets,
		loading,
		error,
		fetchSecrets,
		setSecret,
		deleteSecret,
		setSecretStatus,
	} = useSecretsStore();
	const [selected, setSelected] = useState<DemoSecret | null>(null);
	const [scopeFilter, setScopeFilter] = useState<string>("all");
	const [searchQuery, setSearchQuery] = useState("");
	const [createOpen, setCreateOpen] = useState(false);
	const [createKey, setCreateKey] = useState("");
	const [createValue, setCreateValue] = useState("");
	const [createRepo, setCreateRepo] = useState("");
	const [editing, setEditing] = useState(false);
	const [editValue, setEditValue] = useState("");
	const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

	useEffect(() => {
		fetchSecrets();
	}, [fetchSecrets]);

	const allSecrets = useMemo(() => {
		const isReal = import.meta.env.VITE_CHAT_MODE === "real";
		if (!isReal) return DEMO_SECRETS;

		return storeSecrets.map(
			(secret) =>
				({
					name: secret.key,
					scope: secret.repoName ? "repo" : ("org" as SecretScope),
					status:
						secret.status === "disabled"
							? ("disabled" as SecretStatus)
							: ("active" as SecretStatus),
					lastUsed: secret.createdAt || "never",
					usedBy: "-",
				}) satisfies DemoSecret,
		);
	}, [storeSecrets]);

	// Underlying summaries keyed by secret name, so a status toggle can target the
	// exact scope (repo slug) the row came from — the DemoSecret view drops it.
	const summaryByName = useMemo(() => {
		const map = new Map<string, SecretSummary>();
		for (const secret of storeSecrets) map.set(secret.key, secret);
		return map;
	}, [storeSecrets]);

	const displaySecrets = useMemo(() => {
		let results = allSecrets;
		if (scopeFilter !== "all") {
			results = results.filter((s) => s.scope === scopeFilter);
		}
		if (searchQuery) {
			const q = searchQuery.toLowerCase();
			results = results.filter((s) => s.name.toLowerCase().includes(q));
		}
		return results;
	}, [allSecrets, scopeFilter, searchQuery]);

	const missing = displaySecrets.find((s) => s.status === "missing");

	function openCreate() {
		setCreateKey("");
		setCreateValue("");
		setCreateRepo("");
		setCreateOpen(true);
	}

	async function handleCreate() {
		if (!createKey.trim() || !createValue.trim()) {
			toast.error("Key and value are required");
			return;
		}
		try {
			await setSecret(
				createKey.trim(),
				createValue,
				createRepo.trim() ? { repo: createRepo.trim() } : undefined,
			);
			toast.success(`Secret ${createKey.trim()} saved`);
			setCreateOpen(false);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Failed to save secret");
		}
	}

	async function handleUpdate() {
		if (!selected) return;
		if (!editValue.trim()) {
			toast.error("A new value is required");
			return;
		}
		try {
			await setSecret(selected.name, editValue);
			toast.success(`Secret ${selected.name} updated`);
			setEditing(false);
			setEditValue("");
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Failed to update secret",
			);
		}
	}

	async function handleDelete() {
		if (!confirmDelete) return;
		try {
			await deleteSecret(confirmDelete);
			toast.success(`Secret ${confirmDelete} deleted`);
			setConfirmDelete(null);
			setSelected(null);
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Failed to delete secret",
			);
		}
	}

	async function handleToggleStatus() {
		if (!selected) return;
		const next = selected.status === "disabled" ? "active" : "disabled";
		try {
			const summary = summaryByName.get(selected.name);
			const repoOpt =
				summary?.repoOwner && summary?.repoName
					? { repo: `${summary.repoOwner}/${summary.repoName}` }
					: undefined;
			await setSecretStatus(selected.name, next, repoOpt);
			// Reflect the new status in the open drawer without a re-select.
			setSelected({ ...selected, status: next });
			toast.success(
				next === "disabled"
					? `Secret ${selected.name} disabled`
					: `Secret ${selected.name} enabled`,
			);
		} catch (err) {
			toast.error(
				err instanceof Error ? err.message : "Failed to update secret status",
			);
		}
	}

	const actions = (
		<div className="flex flex-wrap items-center gap-2">
			<Select value={scopeFilter} onValueChange={setScopeFilter}>
				<SelectTrigger className="w-[160px]">
					<SelectValue placeholder="Scope" />
				</SelectTrigger>
				<SelectContent>
					<SelectItem value="all">All scopes</SelectItem>
					<SelectItem value="org">Organization</SelectItem>
					<SelectItem value="team">Team</SelectItem>
					<SelectItem value="repo">Repo</SelectItem>
					<SelectItem value="environment">Environment</SelectItem>
				</SelectContent>
			</Select>
			<Input
				placeholder="Search secrets..."
				value={searchQuery}
				onChange={(e) => setSearchQuery(e.target.value)}
				className="w-[180px]"
			/>
			<Button onClick={openCreate}>
				<Plus className="size-4" />
				Add
			</Button>
		</div>
	);

	return (
		<AppShell active="secrets" title="Secrets" actions={actions}>
			<PageBody className="space-y-6">
				{error ? (
					<div className="rounded-md bg-destructive/10 p-4 text-sm text-destructive">
						{error}
					</div>
				) : null}

				{missing ? (
					<Alert>
						<AlertTriangle className="size-4" />
						<AlertTitle>Missing Secret</AlertTitle>
						<AlertDescription>
							<span>
								The staging environment requires{" "}
								<code className="font-mono text-foreground">
									{missing.name}
								</code>{" "}
								but it has not been added yet. Runs that touch Stripe will fail
								until this secret is provided.
							</span>
							<div className="mt-3 flex flex-wrap gap-2">
								<Button size="sm" onClick={openCreate}>
									Add secret
								</Button>
								<Button size="sm" variant="outline">
									Use mock for this run
								</Button>
								<Button size="sm" variant="ghost">
									Skip Stripe tests
								</Button>
							</div>
						</AlertDescription>
					</Alert>
				) : null}

				<div className="overflow-x-auto rounded-lg border">
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>Name</TableHead>
								<TableHead>Scope</TableHead>
								<TableHead>Status</TableHead>
								<TableHead>Last Used</TableHead>
								<TableHead>Used By</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{displaySecrets.map((secret) => (
								<TableRow
									key={secret.name}
									className="cursor-pointer"
									onClick={() => setSelected(secret)}
								>
									<TableCell className="font-mono font-medium">
										{secret.name}
									</TableCell>
									<TableCell className="text-muted-foreground">
										{SCOPE_LABEL[secret.scope]}
									</TableCell>
									<TableCell>
										<StatusBadge status={secret.status} />
									</TableCell>
									<TableCell className="text-muted-foreground">
										{secret.lastUsed}
									</TableCell>
									<TableCell className="text-muted-foreground">
										{secret.usedBy}
									</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				</div>
			</PageBody>

			<Sheet
				open={selected !== null}
				onOpenChange={(open) => {
					if (!open) {
						setSelected(null);
						setEditing(false);
						setEditValue("");
					}
				}}
			>
				<SheetContent
					side="right"
					className="w-full overflow-y-auto sm:max-w-md"
				>
					{selected ? (
						<>
							<SheetHeader>
								<SheetTitle className="font-mono">{selected.name}</SheetTitle>
								<SheetDescription>Secret detail</SheetDescription>
							</SheetHeader>

							<div className="space-y-4 px-4">
								<dl className="space-y-2 text-sm">
									<Row label="Scope" value={SCOPE_LABEL[selected.scope]} />
									<Row
										label="Status"
										value={<StatusBadge status={selected.status} />}
									/>
									<Row label="Version" value={selected.version ?? "-"} />
									<Row
										label="Last rotated"
										value={selected.lastRotated ?? "-"}
									/>
								</dl>

								<Separator />

								<section className="space-y-2">
									<h3 className="text-sm font-medium">Allowed repos</h3>
									{selected.allowedRepos && selected.allowedRepos.length > 0 ? (
										<ul className="space-y-1 text-sm text-muted-foreground">
											{selected.allowedRepos.map((repo) => (
												<li key={repo} className="flex items-center gap-2">
													<Check className="size-4 text-emerald-500" />
													{repo}
												</li>
											))}
										</ul>
									) : (
										<p className="text-sm text-muted-foreground">-</p>
									)}
								</section>

								<Separator />

								<section className="space-y-2">
									<h3 className="text-sm font-medium">Used by</h3>
									<ul className="space-y-1 text-sm text-muted-foreground">
										{USED_BY_DETAIL.map((item) => (
											<li key={item}>{item}</li>
										))}
									</ul>
								</section>

								<Separator />

								<section className="space-y-2">
									<h3 className="text-sm font-medium">Raw value</h3>
									{editing ? (
										<div className="space-y-2">
											<Input
												type="password"
												placeholder="New value"
												value={editValue}
												onChange={(e) => setEditValue(e.target.value)}
											/>
											<div className="flex gap-2">
												<Button
													size="sm"
													onClick={handleUpdate}
													disabled={loading}
												>
													Save
												</Button>
												<Button
													size="sm"
													variant="outline"
													onClick={() => {
														setEditing(false);
														setEditValue("");
													}}
												>
													Cancel
												</Button>
											</div>
										</div>
									) : (
										<p className="text-sm text-muted-foreground italic">
											hidden after creation
										</p>
									)}
								</section>
							</div>

							<SheetFooter>
								<div className="grid grid-cols-2 gap-2">
									<Button
										variant="outline"
										size="sm"
										onClick={() => {
											setEditValue("");
											setEditing(true);
										}}
									>
										Update value
									</Button>
									{/* Rotate is identical to update — the backend bumps the
									    version on every write — so it opens the same value form. */}
									<Button
										variant="outline"
										size="sm"
										onClick={() => {
											setEditValue("");
											setEditing(true);
										}}
									>
										Rotate
									</Button>
									{/* Enable/disable toggles secretRepo.setStatus via
									    PUT /api/secrets/:key/status. A disabled secret is excluded
									    from value reads (not injected into runs) but is preserved
									    and can be re-enabled here. */}
									<Button
										variant="outline"
										size="sm"
										disabled={loading}
										onClick={handleToggleStatus}
									>
										{selected.status === "disabled" ? "Enable" : "Disable"}
									</Button>
									<Button
										variant="destructive"
										size="sm"
										disabled={loading}
										onClick={() => setConfirmDelete(selected.name)}
									>
										Delete
									</Button>
									{/* TODO(secrets-crud): Test connection has no backend probe. */}
									<Button
										variant="outline"
										size="sm"
										onClick={() =>
											toast.info("Test connection — not yet available.")
										}
									>
										Test connection
									</Button>
									{/* TODO(secrets-crud): View usage has no per-secret usage backend. */}
									<Button
										variant="outline"
										size="sm"
										onClick={() =>
											toast.info("View usage — not yet available.")
										}
									>
										View usage
									</Button>
								</div>
							</SheetFooter>
						</>
					) : null}
				</SheetContent>
			</Sheet>

			{/* Create secret sheet */}
			<Sheet open={createOpen} onOpenChange={setCreateOpen}>
				<SheetContent
					side="right"
					className="w-full overflow-y-auto sm:max-w-md"
					data-testid="add-secret-sheet"
				>
					<SheetHeader>
						<SheetTitle>Add secret</SheetTitle>
						<SheetDescription>
							Stored encrypted per-tenant. The value is hidden after creation.
						</SheetDescription>
					</SheetHeader>

					<div className="space-y-4 px-4">
						<div className="space-y-1.5">
							<Label htmlFor="secret-key">Key</Label>
							<Input
								id="secret-key"
								placeholder="OPENAI_API_KEY"
								value={createKey}
								onChange={(e) => setCreateKey(e.target.value)}
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="secret-value">Value</Label>
							<Input
								id="secret-value"
								type="password"
								placeholder="sk-…"
								value={createValue}
								onChange={(e) => setCreateValue(e.target.value)}
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="secret-repo">Repo (optional)</Label>
							<Input
								id="secret-repo"
								placeholder="owner/name — leave blank for org scope"
								value={createRepo}
								onChange={(e) => setCreateRepo(e.target.value)}
							/>
						</div>
					</div>

					<SheetFooter>
						<div className="flex gap-2">
							<Button onClick={handleCreate} disabled={loading}>
								Save secret
							</Button>
							<Button variant="outline" onClick={() => setCreateOpen(false)}>
								Cancel
							</Button>
						</div>
					</SheetFooter>
				</SheetContent>
			</Sheet>

			{/* Delete confirmation */}
			<AlertDialog
				open={confirmDelete !== null}
				onOpenChange={(open) => !open && setConfirmDelete(null)}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Delete secret {confirmDelete}?</AlertDialogTitle>
						<AlertDialogDescription>
							This permanently removes the secret. Sandboxes using it will fail
							to start until it is replaced.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction onClick={handleDelete}>Delete</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</AppShell>
	);
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
	return (
		<div className="flex items-center justify-between gap-4">
			<dt className="text-muted-foreground">{label}</dt>
			<dd className="text-right">{value}</dd>
		</div>
	);
}
