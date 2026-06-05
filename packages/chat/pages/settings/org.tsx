import {
	Archive,
	ChevronRight,
	Cpu,
	CreditCard,
	KeyRound,
	Loader2,
	Lock,
	type LucideIcon,
	Pencil,
	ScrollText,
	ShieldCheck,
	Users,
	UsersRound,
} from "lucide-react";
import { useEffect, useState } from "react";
import { AppShell, PageBody } from "@/components/app-shell";
import { GithubIcon } from "@/components/github-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
	Avatar,
	AvatarFallback,
	AvatarImage,
} from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { isBillingEnabled } from "@/lib/config";
import { useOrgStore } from "@/store/org-store";

// Sections that navigate to a real route.
type LinkSection = {
	kind: "link";
	label: string;
	href: string;
	icon: LucideIcon | typeof GithubIcon;
};

// Sections handled inline (expand on this page) — no dead `href="#"`.
type ExpandSection = {
	kind: "expand";
	label: string;
	target: "members" | "teams";
	icon: LucideIcon;
};

// Sections with no backend yet — shown as disabled "coming soon" affordances
// rather than dead links.
type SoonSection = {
	kind: "soon";
	label: string;
	icon: LucideIcon;
};

type SectionRow = LinkSection | ExpandSection | SoonSection;

const SECTIONS: SectionRow[] = [
	{ kind: "expand", label: "Members", target: "members", icon: Users },
	{ kind: "expand", label: "Teams", target: "teams", icon: UsersRound },
	{
		kind: "link",
		label: "GitHub Installations",
		href: "/onboarding/github",
		icon: GithubIcon,
	},
	{ kind: "link", label: "API Keys", href: "/settings/api-keys", icon: KeyRound },
	{ kind: "link", label: "Secrets", href: "/settings/secrets", icon: Lock },
	{ kind: "link", label: "Models", href: "/settings/models", icon: Cpu },
	// Usage/billing hidden until billing launches (VITE_BILLING_ENABLED).
	...(isBillingEnabled()
		? ([
				{
					kind: "link",
					label: "Usage & Billing",
					href: "/settings/usage",
					icon: CreditCard,
				},
			] satisfies SectionRow[])
		: []),
	{ kind: "link", label: "Audit Logs", href: "/audit", icon: ScrollText },
	{ kind: "soon", label: "Retention Policy", icon: Archive },
	{ kind: "soon", label: "Security", icon: ShieldCheck },
];

function initials(name: string): string {
	const trimmed = name.trim();
	if (!trimmed) return "?";
	return trimmed[0].toUpperCase();
}

export default function OrgPage() {
	const { org, members, teams, loading, error, fetchOrg, saveOrg } =
		useOrgStore();
	const [editing, setEditing] = useState(false);
	const [editName, setEditName] = useState("");
	const [expanded, setExpanded] = useState<"members" | "teams" | null>(null);

	useEffect(() => {
		void fetchOrg();
	}, [fetchOrg]);

	const toggleExpand = (target: "members" | "teams") => {
		setExpanded((current) => (current === target ? null : target));
	};

	const startEditing = () => {
		setEditName(org?.name ?? "");
		setEditing(true);
	};

	const submitName = async () => {
		const trimmed = editName.trim();
		if (trimmed) {
			await saveOrg({ name: trimmed });
		}
		setEditing(false);
	};

	return (
		<AppShell active="org" title="Organization Settings">
			<PageBody className="space-y-6">
				{error && (
					<Alert variant="destructive">
						<AlertTitle>Could not load organization</AlertTitle>
						<AlertDescription>{error}</AlertDescription>
					</Alert>
				)}

				<Card>
					<CardHeader>
						<div className="flex items-center justify-between gap-2">
							<CardTitle>{org?.name ?? "Organization"}</CardTitle>
							{!editing && (
								<Button
									variant="ghost"
									size="icon"
									className="size-8 text-muted-foreground"
									aria-label="Edit organization name"
									onClick={startEditing}
								>
									<Pencil className="size-4" />
								</Button>
							)}
						</div>
						<CardDescription>Organization summary</CardDescription>
					</CardHeader>
					<CardContent className="space-y-4">
						{loading && !org && (
							<div className="flex items-center gap-2 text-sm text-muted-foreground">
								<Loader2 className="size-4 animate-spin" />
								Loading organization…
							</div>
						)}

						{editing && (
							<div className="flex flex-wrap items-center gap-2">
								<Input
									value={editName}
									onChange={(e) => setEditName(e.target.value)}
									placeholder="Organization name"
									className="max-w-xs"
									aria-label="Organization name"
								/>
								<Button size="sm" onClick={submitName} disabled={loading}>
									Save
								</Button>
								<Button
									size="sm"
									variant="outline"
									onClick={() => setEditing(false)}
								>
									Cancel
								</Button>
							</div>
						)}

						<dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
							<div>
								<dt className="text-xs text-muted-foreground">Organization</dt>
								<dd className="font-medium">{org?.name ?? "—"}</dd>
							</div>
							<div>
								<dt className="text-xs text-muted-foreground">Plan</dt>
								<dd className="font-medium">{org?.metadata?.plan ?? "—"}</dd>
							</div>
							<div>
								<dt className="text-xs text-muted-foreground">Region</dt>
								<dd className="font-medium">{org?.metadata?.region ?? "—"}</dd>
							</div>
						</dl>
					</CardContent>
				</Card>

				<Card>
					<CardHeader>
						<CardTitle>Sections</CardTitle>
					</CardHeader>
					<CardContent className="divide-y divide-border">
						{SECTIONS.map((section) => {
							const Icon = section.icon;

							if (section.kind === "link") {
								return (
									<a
										key={section.label}
										href={section.href}
										className="-mx-2 flex items-center gap-3 rounded-md px-2 py-3 transition-colors first:pt-0 last:pb-0 hover:bg-accent hover:text-accent-foreground"
									>
										<Icon className="size-4 shrink-0 text-muted-foreground" />
										<span className="flex-1 text-sm font-medium">
											{section.label}
										</span>
										<ChevronRight className="size-4 shrink-0 text-muted-foreground" />
									</a>
								);
							}

							if (section.kind === "expand") {
								const isOpen = expanded === section.target;
								return (
									<div key={section.label}>
										<button
											type="button"
											onClick={() => toggleExpand(section.target)}
											aria-expanded={isOpen}
											className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 py-3 text-left transition-colors hover:bg-accent hover:text-accent-foreground"
										>
											<Icon className="size-4 shrink-0 text-muted-foreground" />
											<span className="flex-1 text-sm font-medium">
												{section.label}
											</span>
											<ChevronRight
												className={`size-4 shrink-0 text-muted-foreground transition-transform ${isOpen ? "rotate-90" : ""}`}
											/>
										</button>
										{isOpen && section.target === "members" && (
											<div className="space-y-2 pb-3 pl-7">
												{members.length === 0 ? (
													<p className="text-sm text-muted-foreground">
														No members found.
													</p>
												) : (
													members.map((member) => (
														<div
															key={member.id}
															className="flex items-center justify-between gap-3 py-1"
														>
															<div className="flex items-center gap-2">
																<Avatar className="size-8">
																	<AvatarImage
																		src={member.image ?? undefined}
																	/>
																	<AvatarFallback>
																		{initials(member.name || member.email)}
																	</AvatarFallback>
																</Avatar>
																<div className="min-w-0">
																	<p className="truncate text-sm font-medium">
																		{member.name || member.email}
																	</p>
																	<p className="truncate text-xs text-muted-foreground">
																		{member.email}
																	</p>
																</div>
															</div>
															<Badge variant="secondary" className="shrink-0">
																{member.role}
															</Badge>
														</div>
													))
												)}
											</div>
										)}
										{isOpen && section.target === "teams" && (
											<div className="space-y-2 pb-3 pl-7">
												{teams.length === 0 ? (
													<p className="text-sm text-muted-foreground">
														No teams created yet.
													</p>
												) : (
													teams.map((team) => (
														<div
															key={team.id}
															className="flex items-center justify-between gap-3 py-1"
														>
															<span className="text-sm font-medium">
																{team.name}
															</span>
														</div>
													))
												)}
											</div>
										)}
									</div>
								);
							}

							// kind === "soon": disabled, no navigation.
							return (
								<div
									key={section.label}
									className="-mx-2 flex items-center gap-3 rounded-md px-2 py-3 opacity-60 first:pt-0 last:pb-0"
									aria-disabled="true"
								>
									<Icon className="size-4 shrink-0 text-muted-foreground" />
									<span className="flex-1 text-sm font-medium">
										{section.label}
									</span>
									<Badge variant="outline" className="shrink-0">
										Coming soon
									</Badge>
								</div>
							);
						})}
					</CardContent>
				</Card>
			</PageBody>
		</AppShell>
	);
}
