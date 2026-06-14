import { useParams } from "@void/react";
import { Check, ShieldCheck, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AppShell, PageBody } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@/components/ui/empty";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DEMO_ENVIRONMENT, findRepo } from "@/lib/demo-data";
import { cn } from "@/lib/utils";
import { useEnvironmentsStore } from "@/store/environments-store";
import { useReposStore } from "@/store/repos-store";

type ModeKey = "readonly" | "suggest" | "draftPr" | "readyPr" | "autoMerge";

const AGENT_MODES: { key: ModeKey; label: string; hint: string }[] = [
	{
		key: "readonly",
		label: "Read-only analysis",
		hint: "Inspect code and answer questions",
	},
	{
		key: "suggest",
		label: "Suggest patch",
		hint: "Propose edits without committing",
	},
	{
		key: "draftPr",
		label: "Open draft PR",
		hint: "Push a branch and open a draft pull request",
	},
	{
		key: "readyPr",
		label: "Ready PR",
		hint: "Mark pull requests ready for review",
	},
	{
		key: "autoMerge",
		label: "Auto-merge",
		hint: "Merge once checks pass (high risk)",
	},
];

const DEFAULT_MODES: Record<ModeKey, boolean> = {
	readonly: true,
	suggest: true,
	draftPr: true,
	readyPr: false,
	autoMerge: false,
};

const DEFAULT_ALLOWED_PATHS = ["src/**", "tests/**", "docs/**"];
const DEFAULT_BLOCKED_PATHS = [
	".env*",
	"infra/**",
	"secrets/**",
	"migrations/** requires approval",
];

type ApprovalKey = "deps" | "migrations" | "destructive" | "prodSecrets";

const COMMAND_APPROVALS: { key: ApprovalKey; label: string }[] = [
	{ key: "deps", label: "Ask before adding dependencies" },
	{ key: "migrations", label: "Ask before touching migrations" },
	{ key: "destructive", label: "Ask before running destructive commands" },
	{ key: "prodSecrets", label: "Ask before accessing production secrets" },
];

const DEFAULT_APPROVALS: Record<ApprovalKey, boolean> = {
	deps: true,
	migrations: true,
	destructive: true,
	prodSecrets: true,
};

// Agent permissions have no first-class env-profile columns yet, so we encode
// them inside the existing free-form `networkPolicyJson` field under a stable
// `agentPolicy` key. This keeps the contract unchanged while persisting modes,
// approvals, and path rules through the standard PUT /api/environments/:id.
interface AgentPolicy {
	modes: Record<ModeKey, boolean>;
	approvals: Record<ApprovalKey, boolean>;
	allowedPaths: string[];
	blockedPaths: string[];
}

function parseAgentPolicy(networkPolicyJson: string | null): AgentPolicy | null {
	if (!networkPolicyJson) return null;
	try {
		const parsed = JSON.parse(networkPolicyJson) as Record<string, unknown>;
		const policy = parsed.agentPolicy;
		if (!policy || typeof policy !== "object") return null;
		const candidate = policy as Partial<AgentPolicy>;
		return {
			modes: { ...DEFAULT_MODES, ...(candidate.modes ?? {}) },
			approvals: { ...DEFAULT_APPROVALS, ...(candidate.approvals ?? {}) },
			allowedPaths: Array.isArray(candidate.allowedPaths)
				? candidate.allowedPaths
				: DEFAULT_ALLOWED_PATHS,
			blockedPaths: Array.isArray(candidate.blockedPaths)
				? candidate.blockedPaths
				: DEFAULT_BLOCKED_PATHS,
		};
	} catch {
		return null;
	}
}

// Merge the agentPolicy block back into any existing networkPolicyJson so we
// never clobber unrelated network-policy fields the backend may store.
function encodeAgentPolicy(
	existingJson: string | null,
	policy: AgentPolicy,
): string {
	let base: Record<string, unknown> = {};
	if (existingJson) {
		try {
			const parsed = JSON.parse(existingJson);
			if (parsed && typeof parsed === "object") {
				base = parsed as Record<string, unknown>;
			}
		} catch {
			base = {};
		}
	}
	return JSON.stringify({ ...base, agentPolicy: policy });
}

type DemoEnvironmentShape = typeof DEMO_ENVIRONMENT;

const EMPTY_ENVIRONMENT: DemoEnvironmentShape = {
	name: "Not configured",
	baseImage: "-",
	commands: {
		install: [],
		test: [],
		lint: [],
		build: [],
	},
	services: [],
	requiredSecrets: [],
	validation: {
		status: "not verified",
		lastVerified: "-",
		commit: "-",
	},
};

function isServiceList(
	value: unknown,
): value is DemoEnvironmentShape["services"] {
	return (
		Array.isArray(value) &&
		value.every(
			(entry) =>
				typeof entry === "object" &&
				entry !== null &&
				"name" in entry &&
				typeof entry.name === "string" &&
				"state" in entry &&
				(entry.state === "configured" || entry.state === "optional"),
		)
	);
}

function getEnvironmentViewModel(
	envFromStore: {
		name: string;
		baseImage: string | null;
		installCommands: string[] | null;
		testCommands: string[] | null;
		lintCommands: string[] | null;
		buildCommands: string[] | null;
		servicesJson: string | null;
		requiredSecrets: string[] | null;
		validationStatus: string | null;
		lastVerifiedAt: string | null;
		lastVerifiedCommit: string | null;
	} | null,
	isRealMode: boolean,
): DemoEnvironmentShape {
	if (!envFromStore) return isRealMode ? EMPTY_ENVIRONMENT : DEMO_ENVIRONMENT;

	let services = DEMO_ENVIRONMENT.services;
	if (envFromStore.servicesJson) {
		try {
			const parsed = JSON.parse(envFromStore.servicesJson) as unknown;
			if (isServiceList(parsed)) {
				services = parsed;
			}
		} catch {
			services = DEMO_ENVIRONMENT.services;
		}
	}

	return {
		name: envFromStore.name,
		baseImage: envFromStore.baseImage ?? DEMO_ENVIRONMENT.baseImage,
		commands: {
			install:
				envFromStore.installCommands ?? DEMO_ENVIRONMENT.commands.install,
			test: envFromStore.testCommands ?? DEMO_ENVIRONMENT.commands.test,
			lint: envFromStore.lintCommands ?? DEMO_ENVIRONMENT.commands.lint,
			build: envFromStore.buildCommands ?? DEMO_ENVIRONMENT.commands.build,
		},
		services,
		requiredSecrets:
			envFromStore.requiredSecrets?.map((secretName) => ({
				name: secretName,
				state: "active" as const,
			})) ?? DEMO_ENVIRONMENT.requiredSecrets,
		validation: {
			status:
				envFromStore.validationStatus ?? DEMO_ENVIRONMENT.validation.status,
			lastVerified:
				envFromStore.lastVerifiedAt ?? DEMO_ENVIRONMENT.validation.lastVerified,
			commit:
				envFromStore.lastVerifiedCommit ?? DEMO_ENVIRONMENT.validation.commit,
		},
	};
}

function PathPill({ value }: { value: string }) {
	return (
		<code className="inline-flex items-center rounded-md border bg-muted px-2 py-1 font-mono text-xs">
			{value}
		</code>
	);
}

function PermissionsTab({
	profileId,
	networkPolicyJson,
}: {
	profileId: string | null;
	networkPolicyJson: string | null;
}) {
	const { updateProfile } = useEnvironmentsStore();
	const [modes, setModes] = useState<Record<ModeKey, boolean>>(DEFAULT_MODES);
	const [approvals, setApprovals] =
		useState<Record<ApprovalKey, boolean>>(DEFAULT_APPROVALS);
	const [saving, setSaving] = useState(false);

	const allowedPaths = useMemo(
		() => parseAgentPolicy(networkPolicyJson)?.allowedPaths ?? DEFAULT_ALLOWED_PATHS,
		[networkPolicyJson],
	);
	const blockedPaths = useMemo(
		() => parseAgentPolicy(networkPolicyJson)?.blockedPaths ?? DEFAULT_BLOCKED_PATHS,
		[networkPolicyJson],
	);

	// Hydrate the toggles from the persisted policy when the profile loads.
	useEffect(() => {
		const policy = parseAgentPolicy(networkPolicyJson);
		if (policy) {
			setModes(policy.modes);
			setApprovals(policy.approvals);
		}
	}, [networkPolicyJson]);

	const saveRules = async () => {
		if (!profileId) {
			toast.error(
				"No environment profile is configured for this repository yet.",
			);
			return;
		}
		setSaving(true);
		try {
			const policy: AgentPolicy = {
				modes,
				approvals,
				allowedPaths,
				blockedPaths,
			};
			await updateProfile(profileId, {
				networkPolicyJson: encodeAgentPolicy(networkPolicyJson, policy),
			});
			const error = useEnvironmentsStore.getState().error;
			if (error) {
				toast.error(error);
			} else {
				toast.success("Agent rules saved.");
			}
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className="space-y-6">
			<Card>
				<CardHeader>
					<CardTitle>Agent modes</CardTitle>
					<CardDescription>
						What the agent is allowed to do on this repository.
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-4">
					{AGENT_MODES.map((mode) => (
						<div key={mode.key} className="flex items-start gap-3">
							<Checkbox
								id={`mode-${mode.key}`}
								checked={modes[mode.key]}
								onCheckedChange={(v) =>
									setModes((m) => ({ ...m, [mode.key]: v === true }))
								}
								className="mt-0.5"
							/>
							<div className="grid gap-0.5 leading-tight">
								<Label htmlFor={`mode-${mode.key}`} className="cursor-pointer">
									{mode.label}
								</Label>
								<span className="text-xs text-muted-foreground">
									{mode.hint}
								</span>
							</div>
						</div>
					))}
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle>Paths</CardTitle>
					<CardDescription>Where the agent may read and write.</CardDescription>
				</CardHeader>
				<CardContent>
					<div className="grid grid-cols-1 gap-6 md:grid-cols-2">
						<div className="space-y-3">
							<h3 className="text-sm font-medium">Allowed paths</h3>
							<div className="flex flex-wrap gap-2">
								{allowedPaths.map((p) => (
									<PathPill key={p} value={p} />
								))}
							</div>
						</div>
						<div className="space-y-3">
							<h3 className="text-sm font-medium">Blocked paths</h3>
							<div className="flex flex-wrap gap-2">
								{blockedPaths.map((p) => (
									<PathPill key={p} value={p} />
								))}
							</div>
						</div>
					</div>
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle>Command approvals</CardTitle>
					<CardDescription>
						Require a human confirmation before sensitive actions.
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-4">
					{COMMAND_APPROVALS.map((item) => (
						<div
							key={item.key}
							className="flex items-center justify-between gap-4"
						>
							<Label
								htmlFor={`approval-${item.key}`}
								className="cursor-pointer font-normal"
							>
								{item.label}
							</Label>
							<Switch
								id={`approval-${item.key}`}
								checked={approvals[item.key]}
								onCheckedChange={(v) =>
									setApprovals((a) => ({ ...a, [item.key]: v }))
								}
							/>
						</div>
					))}
				</CardContent>
				<CardFooter className="flex flex-wrap gap-3">
					<Button onClick={saveRules} disabled={saving}>
						Save Rules
					</Button>
				</CardFooter>
			</Card>
		</div>
	);
}

function CommandList({
	title,
	commands,
}: {
	title: string;
	commands: string[];
}) {
	return (
		<Card>
			<CardHeader>
				<CardTitle className="text-sm">{title}</CardTitle>
			</CardHeader>
			<CardContent className="space-y-2">
				{commands.map((cmd) => (
					<code
						key={cmd}
						className="block rounded-md border bg-muted px-2 py-1 font-mono text-xs"
					>
						{cmd}
					</code>
				))}
			</CardContent>
		</Card>
	);
}

function EnvironmentTab({
	env,
	profileId,
	repoFullName,
}: {
	env: DemoEnvironmentShape;
	profileId: string | null;
	repoFullName: string;
}) {
	const { fetchSecretStatus, detectProfile } = useEnvironmentsStore();
	const [checking, setChecking] = useState(false);
	const [detecting, setDetecting] = useState(false);
	const isRealMode = import.meta.env.VITE_CHAT_MODE === "real";

	const runEnvironmentCheck = async () => {
		if (!profileId) {
			toast.error(
				"No environment profile is configured for this repository yet.",
			);
			return;
		}
		setChecking(true);
		try {
			const status = await fetchSecretStatus(profileId);
			if (status.missing.length > 0) {
				toast.error(
					`Missing required secrets: ${status.missing.join(", ")}`,
				);
			} else {
				toast.success(
					`Environment check passed — ${status.present.length}/${status.required.length} required secrets present.`,
				);
			}
		} catch (error) {
			toast.error(
				error instanceof Error
					? error.message
					: "Environment check failed.",
			);
		} finally {
			setChecking(false);
		}
	};

	const runAutodetect = async () => {
		const slash = repoFullName.indexOf("/");
		const owner = slash > 0 ? repoFullName.slice(0, slash) : "";
		const name = slash > 0 ? repoFullName.slice(slash + 1) : "";
		if (!owner || !name) {
			toast.error("Unknown repository — cannot auto-detect.");
			return;
		}
		setDetecting(true);
		try {
			const res = await detectProfile(owner, name, profileId);
			if (!res) {
				toast.error(
					useEnvironmentsStore.getState().error ??
						"Auto-detect needs a connected backend.",
				);
				return;
			}
			toast.success(
				`Detected ${res.ecosystems.join(" + ") || "environment"} (${Math.round(res.confidence * 100)}% confidence) — setup applied to the profile.`,
			);
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Auto-detect failed.",
			);
		} finally {
			setDetecting(false);
		}
	};

	return (
		<div className="space-y-6">
			<Card>
				<CardHeader>
					<CardTitle>Base image</CardTitle>
					<CardDescription>Container the sandbox boots from.</CardDescription>
				</CardHeader>
				<CardContent>
					<code className="inline-flex items-center rounded-md border bg-muted px-2 py-1 font-mono text-sm">
						{env.baseImage}
					</code>
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle>Commands</CardTitle>
					<CardDescription>
						Lifecycle commands run inside the environment.
					</CardDescription>
				</CardHeader>
				<CardContent>
					<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
						<CommandList title="Install" commands={env.commands.install} />
						<CommandList title="Test" commands={env.commands.test} />
						<CommandList title="Lint" commands={env.commands.lint} />
						<CommandList title="Build" commands={env.commands.build} />
					</div>
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle>Services</CardTitle>
					<CardDescription>
						Sidecars provisioned alongside the agent.
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-3">
					{env.services.map((svc) => (
						<div
							key={svc.name}
							className="flex items-center justify-between gap-4"
						>
							<code className="font-mono text-sm">{svc.name}</code>
							{svc.state === "configured" ? (
								<Badge variant="secondary" className="text-emerald-500">
									configured
								</Badge>
							) : (
								<Badge variant="outline">optional</Badge>
							)}
						</div>
					))}
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle>Required secrets</CardTitle>
					<CardDescription>
						Secrets injected into the run environment.
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-3">
					{env.requiredSecrets.map((secret) => (
						<div
							key={secret.name}
							className="flex items-center justify-between gap-4"
						>
							<code className="font-mono text-sm">{secret.name}</code>
							{secret.state === "active" ? (
								<Badge variant="secondary" className="text-emerald-500">
									<Check className="size-3" /> active
								</Badge>
							) : (
								<Badge variant="destructive">
									<X className="size-3" /> missing
								</Badge>
							)}
						</div>
					))}
				</CardContent>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle>Validation</CardTitle>
					<CardDescription>
						Last verified state of this environment.
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-2 text-sm">
					<div className="flex items-center justify-between gap-4">
						<span className="text-muted-foreground">Status</span>
						<Badge variant="secondary" className="text-emerald-500">
							<ShieldCheck className="size-3" /> {env.validation.status}
						</Badge>
					</div>
					<Separator />
					<div className="flex items-center justify-between gap-4">
						<span className="text-muted-foreground">Last verified</span>
						<span>{env.validation.lastVerified}</span>
					</div>
					<div className="flex items-center justify-between gap-4">
						<span className="text-muted-foreground">Commit</span>
						<code className="font-mono text-xs">{env.validation.commit}</code>
					</div>
				</CardContent>
				<CardFooter className="flex flex-wrap gap-3">
					<Button onClick={runEnvironmentCheck} disabled={checking}>
						Run environment check
					</Button>
					<Button
						variant="outline"
						onClick={runAutodetect}
						disabled={detecting || !isRealMode}
						title={
							isRealMode
								? "Detect setup commands from the repository via the GitHub App"
								: "Connect a real backend to auto-detect setup"
						}
					>
						{detecting ? "Detecting…" : "Auto-detect setup"}
					</Button>
				</CardFooter>
			</Card>
		</div>
	);
}

function ManagedElsewhereTab({ what, href }: { what: string; href: string }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{what}</CardTitle>
				<CardDescription>
					{what} for this repository are managed in one place across the
					platform.
				</CardDescription>
			</CardHeader>
			<CardContent className="flex flex-wrap items-center gap-3">
				<Button variant="outline" asChild>
					<a href={href}>Open {what}</a>
				</Button>
				<span className="text-xs text-muted-foreground">
					Managed under {href}
				</span>
			</CardContent>
		</Card>
	);
}

function ComingSoonTab({ what }: { what: string }) {
	return (
		<Empty className={cn("border border-dashed")}>
			<EmptyHeader>
				<EmptyTitle>{what}</EmptyTitle>
				<EmptyDescription>Coming soon.</EmptyDescription>
			</EmptyHeader>
		</Empty>
	);
}

export default function RepoSettingsPage() {
	const { id } = useParams<{ id: string }>();
	const { repos: storeRepos, fetchRepos } = useReposStore();
	const { profiles: storeProfiles, fetchProfiles } = useEnvironmentsStore();

	useEffect(() => {
		void fetchRepos();
		void fetchProfiles();
	}, [fetchRepos, fetchProfiles]);

	const repoFromStore = useMemo(() => {
		const isReal = import.meta.env.VITE_CHAT_MODE === "real";
		if (!isReal) return null;
		return storeRepos.find(
			(repo) => String(repo.id) === id || repo.fullName?.includes(id),
		);
	}, [storeRepos, id]);

	const envFromStore = useMemo(() => {
		const isReal = import.meta.env.VITE_CHAT_MODE === "real";
		if (!isReal || storeProfiles.length === 0) return null;
		return (
			storeProfiles.find(
				(profile) =>
					profile.repoOwner &&
					profile.repoName &&
					id?.includes(profile.repoName),
			) ??
			storeProfiles[0] ??
			null
		);
	}, [id, storeProfiles]);

	// The profile we persist agent permissions / run checks against. Unlike the
	// display-only `envFromStore` (real mode only), this resolves in mock mode too
	// — the store seeds demo profiles — so Save Rules / Run check round-trip
	// locally in demo and over the SDK in real mode.
	const policyProfile = useMemo(() => {
		if (storeProfiles.length === 0) return null;
		return (
			storeProfiles.find(
				(profile) =>
					profile.repoName && id?.includes(profile.repoName),
			) ??
			storeProfiles[0] ??
			null
		);
	}, [id, storeProfiles]);

	const repo = repoFromStore
		? {
				id: String(repoFromStore.id),
				fullName: repoFromStore.fullName,
				branch: repoFromStore.defaultBranch || "main",
			}
		: findRepo(id);
	const environment = getEnvironmentViewModel(
		envFromStore,
		import.meta.env.VITE_CHAT_MODE === "real",
	);
	const repoFullName = repo?.fullName ?? "autoworkz/background-agent-ui";

	return (
		<AppShell active="repos" title={`Agent Rules: ${repoFullName}`}>
			<PageBody>
				<Tabs defaultValue="permissions">
					<div className="overflow-x-auto">
						<TabsList>
							<TabsTrigger value="permissions">Permissions</TabsTrigger>
							<TabsTrigger value="environment">Environment</TabsTrigger>
							<TabsTrigger value="secrets">Secrets</TabsTrigger>
							<TabsTrigger value="models">Models</TabsTrigger>
							<TabsTrigger value="evals">Evals</TabsTrigger>
							<TabsTrigger value="memory">Memory</TabsTrigger>
						</TabsList>
					</div>

					<TabsContent value="permissions" className="mt-6">
						<PermissionsTab
							profileId={policyProfile?.id ?? null}
							networkPolicyJson={policyProfile?.networkPolicyJson ?? null}
						/>
					</TabsContent>
					<TabsContent value="environment" className="mt-6">
						<EnvironmentTab
							env={environment}
							profileId={policyProfile?.id ?? null}
							repoFullName={repoFullName}
						/>
					</TabsContent>
					<TabsContent value="secrets" className="mt-6">
						<ManagedElsewhereTab what="Secrets" href="/settings/secrets" />
					</TabsContent>
					<TabsContent value="models" className="mt-6">
						<ManagedElsewhereTab what="Models" href="/settings/models" />
					</TabsContent>
					<TabsContent value="evals" className="mt-6">
						<ComingSoonTab what="Evals" />
					</TabsContent>
					<TabsContent value="memory" className="mt-6">
						<ComingSoonTab what="Memory" />
					</TabsContent>
				</Tabs>
			</PageBody>
		</AppShell>
	);
}
