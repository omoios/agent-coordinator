import { Check } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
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
	const { repos: storeRepos, fetchRepos, githubStatus, fetchGithubStatus } =
		useReposStore();
	const [user, setUser] = useState<SessionUser | null>(null);
	// Install URL is resolved client-side: githubInstallUrl() needs window.origin
	// for its `state`, which doesn't exist during SSR. Start with the bare URL
	// (server + first client render match → no hydration mismatch), then upgrade
	// to the state-carrying URL after mount so the post-install redirect returns here.
	const [installUrl, setInstallUrl] = useState(GITHUB_APP_INSTALL_URL);

	useEffect(() => {
		void fetchRepos();
		void fetchGithubStatus();
		setInstallUrl(githubInstallUrl());
		// Resolve the signed-in user (real mode). Mock mode has no backend session,
		// so this stays null and we fall back to a neutral "User" label.
		getSession()
			.then((session) => setUser(session?.user ?? null))
			.catch(() => setUser(null));
	}, [fetchRepos, fetchGithubStatus]);

	const displayRepos = useMemo(() => {
		const isReal = import.meta.env.VITE_CHAT_MODE === "real";
		if (!isReal) return DEMO_REPOS;
		if (storeRepos.length === 0) return [];
		return storeRepos.map((repo) => ({
			id: repo.fullName || repo.name,
			fullName: repo.fullName,
			branch: repo.defaultBranch || "main",
		}));
	}, [storeRepos]);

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
						<div className="space-y-2">
							{githubStatus?.installation && (
								<>
									<CheckRow>
										GitHub App installed on:{" "}
										<span className="font-medium">
											{githubStatus.installation.accountLogin}
										</span>
									</CheckRow>
									<CheckRow>Repositories synced</CheckRow>
								</>
							)}
						</div>
						<div className="rounded-md border border-border/60 p-4 text-sm text-muted-foreground">
							Not installed yet? Install the GitHub App to let agents read code,
							create branches, and open pull requests on your behalf.
						</div>
						<div className="flex flex-wrap items-center gap-3">
							<Button asChild>
								<a
									href={installUrl}
									target="_blank"
									rel="noreferrer"
								>
									<GithubIcon className="size-4" />
									Install GitHub App
								</a>
							</Button>
							<Button variant="ghost" asChild>
								<a href="/start">Skip this step →</a>
							</Button>
						</div>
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
