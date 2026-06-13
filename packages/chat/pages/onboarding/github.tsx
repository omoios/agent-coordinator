import { Check, RefreshCw } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { AppShell, PageBody } from "@/components/app-shell";
import { GithubIcon } from "@/components/github-icon";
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
import {
	GITHUB_APP_INSTALL_URL,
	getSession,
	githubInstallUrl,
	listInstallations,
	type SessionUser,
} from "@/lib/control-plane";
import { DEMO_REPOS } from "@/lib/demo-data";
import { useReposStore } from "@/store/repos-store";

const ENABLES = [
	"Read repository contents",
	"Create branches",
	"Open draft pull requests",
	"Update checks and statuses",
];

function CheckRow({ children }: { children: ReactNode }) {
	return (
		<div className="flex items-center gap-2 text-sm">
			<Check className="size-4 shrink-0 text-emerald-500" />
			<span>{children}</span>
		</div>
	);
}

export default function OnboardingGithubPage() {
	const { githubStatus, fetchGithubStatus } = useReposStore();
	const [user, setUser] = useState<SessionUser | null>(null);
	// Install URL is resolved client-side: githubInstallUrl() needs window.origin
	// for its `state`, which doesn't exist during SSR. Start with the bare URL
	// (server + first client render match → no hydration mismatch), then upgrade
	// to the state-carrying URL after mount so the post-install redirect returns here.
	const [installUrl, setInstallUrl] = useState(GITHUB_APP_INSTALL_URL);
	// Connected repos come from the org's GitHub App INSTALLATION (live), not the
	// user's OAuth token — a signed-in user with the app installed sees their repos
	// without a separate GitHub OAuth handshake.
	const [instRepos, setInstRepos] = useState<
		{ id: string; fullName: string; branch: string }[]
	>([]);
	const [syncing, setSyncing] = useState(false);

	// Re-pull the org's GitHub App installation status + granted repos (live). Used
	// on mount and by the "Resync" button after installing on a new org/account.
	const resync = useCallback(async () => {
		if (import.meta.env.VITE_CHAT_MODE !== "real") {
			void fetchGithubStatus();
			return;
		}
		setSyncing(true);
		try {
			await Promise.all([
				fetchGithubStatus(),
				listInstallations()
					.then(({ installations }) =>
						setInstRepos(
							installations.flatMap((inst) =>
								inst.repos.map((repo) => ({
									id: `${inst.installationId}-${repo.fullName}`,
									fullName: repo.fullName,
									branch: repo.defaultBranch ?? "main",
								})),
							),
						),
					)
					.catch(() => setInstRepos([])),
			]);
		} finally {
			setSyncing(false);
		}
	}, [fetchGithubStatus]);

	useEffect(() => {
		setInstallUrl(githubInstallUrl());
		// Resolve the signed-in user (real mode). Mock mode has no backend session,
		// so this stays null and we fall back to a neutral "User" label.
		getSession()
			.then((session) => setUser(session?.user ?? null))
			.catch(() => setUser(null));
		void resync();
	}, [resync]);

	const displayRepos = useMemo(() => {
		const isReal = import.meta.env.VITE_CHAT_MODE === "real";
		return isReal ? instRepos : DEMO_REPOS;
	}, [instRepos]);

	return (
		<AppShell active="onboarding" title="GitHub Setup">
			<PageBody className="space-y-6">
				<Card>
					<CardHeader>
						<CardTitle>Account</CardTitle>
						<CardDescription>
							Your identity on the control plane.
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-2">
						<CheckRow>
							Signed in as {user?.name ?? user?.email ?? "User"}
						</CheckRow>
						{githubStatus?.linked && githubStatus.accountId && (
							<CheckRow>
								GitHub account linked:{" "}
								<span className="font-medium">@{githubStatus.accountId}</span>
							</CheckRow>
						)}
					</CardContent>
				</Card>

				<Card>
					<CardHeader>
						<CardTitle>Repository Access</CardTitle>
						<CardDescription>
							The GitHub App grants scoped, revocable access to selected repos.
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-4">
						{githubStatus?.installation ? (
							<>
								<div className="space-y-2">
									<CheckRow>
										GitHub App installed on:{" "}
										<span className="font-medium">
											{githubStatus.installation.accountLogin}
										</span>
									</CheckRow>
									<CheckRow>
										{displayRepos.length > 0
											? `${displayRepos.length} repositories connected`
											: "Repositories synced"}
									</CheckRow>
								</div>
								<div className="rounded-md border border-border/60 p-4 text-sm text-muted-foreground">
									Want to add another organization or your personal account?
									Install the app there too — every connected install shows up
									here.
								</div>
								<div className="flex flex-wrap items-center gap-3">
									<Button asChild>
										<a href={installUrl} target="_blank" rel="noreferrer">
											<GithubIcon className="size-4" />
											Add another org / account
										</a>
									</Button>
									<Button
										variant="ghost"
										onClick={() => void resync()}
										disabled={syncing}
									>
										<RefreshCw
											className={`mr-2 size-4 ${syncing ? "animate-spin" : ""}`}
										/>
										Resync
									</Button>
									<Button variant="ghost" asChild>
										<a href="/start">Continue to Start →</a>
									</Button>
								</div>
							</>
						) : (
							<>
								<div className="rounded-md border border-border/60 p-4 text-sm text-muted-foreground">
									Install the GitHub App to let agents read code, create
									branches, and open pull requests on your behalf.
								</div>
								<div className="flex flex-wrap items-center gap-3">
									<Button asChild>
										<a href={installUrl} target="_blank" rel="noreferrer">
											<GithubIcon className="size-4" />
											Install GitHub App
										</a>
									</Button>
									<Button variant="ghost" asChild>
										<a href="/start">Skip this step →</a>
									</Button>
								</div>
							</>
						)}
					</CardContent>
				</Card>

				<Card>
					<CardHeader>
						<CardTitle>What this enables</CardTitle>
					</CardHeader>
					<CardContent className="space-y-3">
						<ul className="space-y-2">
							{ENABLES.map((item) => (
								<li key={item} className="flex items-center gap-2 text-sm">
									<Check className="size-4 shrink-0 text-emerald-500" />
									<span>{item}</span>
								</li>
							))}
						</ul>
						<p className="text-sm text-muted-foreground">
							Agents will not merge PRs unless enabled later.
						</p>
					</CardContent>
				</Card>

				<Card>
					<CardHeader>
						<CardTitle>Connected Repositories</CardTitle>
						<CardDescription>
							{displayRepos.length} repositories synced.
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-1">
						{displayRepos.map((repo) => (
							<div
								key={repo.id}
								className="flex items-center justify-between gap-3 rounded-md px-2 py-2 hover:bg-muted/40"
							>
								<div className="flex items-center gap-2 text-sm">
									<Check className="size-4 shrink-0 text-emerald-500" />
									<span className="font-medium">{repo.fullName}</span>
								</div>
								<Badge variant="outline">{repo.branch}</Badge>
							</div>
						))}
					</CardContent>
					<CardFooter className="justify-end">
						<Button asChild>
							<a href="/start">Continue to Start</a>
						</Button>
					</CardFooter>
				</Card>
			</PageBody>
		</AppShell>
	);
}
