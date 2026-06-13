import {
	EventsClient,
	EventTypes,
	type RunRow,
	type SecretSummary,
	type SessionRow,
} from "@agent-coordinator/sdk";
import { MotionConfig } from "motion/react";
import { ThemeProvider } from "next-themes";
import { type ReactNode, useEffect, useState } from "react";
import { ErrorBoundary, type FallbackProps } from "react-error-boundary";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { initCrossTabSync } from "@/lib/cross-tab-sync";
import { controlPlaneUrl, getSession, mintAppKey } from "@/lib/control-plane";
import { getChatConfig, getChatMode, setChatMode } from "@/lib/config";
import "@/styles.css";

function RootErrorFallback({ error }: FallbackProps) {
	const message = error instanceof Error ? error.message : String(error);
	return (
		<div className="flex h-screen w-screen flex-col items-center justify-center gap-4 bg-background p-8">
			<h1 className="text-xl font-semibold text-foreground">
				Something went wrong
			</h1>
			<p className="max-w-md text-center text-sm text-muted-foreground">
				The application encountered an unrecoverable error.
			</p>
			<pre className="max-w-lg truncate rounded bg-muted p-2 text-xs text-muted-foreground">
				{message}
			</pre>
			<Button
				variant="outline"
				size="sm"
				onClick={() => window.location.reload()}
			>
				Reload
			</Button>
		</div>
	);
}

function AuthGate() {
	// Brief bootstrap gate, shown only in real mode while we confirm the Better
	// Auth session and mint the per-user API key. Keeps child routes from
	// mounting (and fetching) with an empty key — the first-load 401 / empty-data
	// race. Mock and demo modes never see it.
	return (
		<div className="flex h-screen w-screen items-center justify-center bg-background">
			<div
				className="size-6 animate-spin rounded-full border-2 border-muted border-t-foreground"
				role="status"
				aria-label="Loading"
			/>
		</div>
	);
}

export default function RootLayout({ children }: { children: ReactNode }) {
	// `authReady` gates child routes in real mode until the API key is in config
	// (set by the bootstrap effect below). Non-real modes render immediately.
	const [authReady, setAuthReady] = useState<boolean>(getChatMode() !== "real");
	// The active per-user key. Flipping it re-runs the events effect so the live
	// stream connects the moment the key mints.
	const [appKey, setAppKey] = useState<string>(() => getChatConfig().real.apiKey);

	useEffect(() => {
		const cleanup = initCrossTabSync();
		return () => cleanup();
	}, []);

	// Real-mode auth gate + key bootstrap (no-op for mock/demo). On mount we
	// confirm a Better Auth session and, for a signed-in user with no cached key
	// yet, mint one via the cookie session so the SDK runs as THIS user's org
	// instead of a baked VITE_API_KEY. Everything is caught so the app never
	// white-screens, and the mint failure path keeps the existing key fallback.
	useEffect(() => {
		if (getChatMode() !== "real") return;
		// Never gate the sign-in page itself, or it redirect-loops.
		if (window.location.pathname === "/signin") {
			setAuthReady(true);
			return;
		}
		let cancelled = false;
		void (async () => {
			try {
				const session = await getSession();
				if (cancelled) return;
				if (!session) {
					window.location.href =
						"/signin?return=" +
						encodeURIComponent(
							window.location.pathname + window.location.search,
						);
					return;
				}
				const cached = localStorage.getItem("ac-spa-key");
				if (cached) {
					setChatMode("real", { apiKey: cached });
					setAppKey(cached);
					setAuthReady(true);
					return;
				}
				try {
					const { key } = await mintAppKey();
					if (cancelled) return;
					localStorage.setItem("ac-spa-key", key);
					setChatMode("real", { apiKey: key });
					setAppKey(key);
				} catch (err) {
					// Leave the existing apiKey (VITE_API_KEY fallback) untouched and
					// do NOT redirect — a transient mint failure must not loop.
					console.error("[chat] failed to mint app key; keeping fallback", err);
				} finally {
					// Release the gate either way — with a freshly minted key or the
					// existing fallback. The app must never hang on the spinner.
					if (!cancelled) setAuthReady(true);
				}
			} catch (err) {
				// Resilience: any thrown error (e.g. session probe) is swallowed so
				// the app stays usable rather than white-screening.
				console.error("[chat] auth gate error", err);
				if (!cancelled) setAuthReady(true);
			}
		})();
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		const events = new EventsClient();
		// Use the RUNTIME key (set by the mint bootstrap above), not the build-time
		// VITE_API_KEY — the OAuth login flow has no baked key. This effect re-runs
		// when `appKey` changes, so the live stream connects the moment the
		// per-user key is minted instead of being stuck in the mock stream.
		const isRealMode = getChatMode() === "real";
		const apiKey = getChatConfig().real.apiKey;
		const baseUrl = controlPlaneUrl();

		if (!apiKey || !isRealMode) {
			if (isRealMode) {
				console.warn(
					"[chat] real mode but no API key yet — live events use the mock stream until a key is minted.",
				);
			}
			events.enterMockMode();
			return () => events.disconnect();
		}

		const handleRunStatusChanged = (event: {
			data: Record<string, unknown>;
		}) => {
			const d = event.data;
			if (!d || typeof d.runId !== 'string') return;
			const partial: RunRow = {
				runId: d.runId,
				tenantId: typeof d.tenantId === 'string' ? d.tenantId : '',
				repoOwner: d.repoOwner != null ? String(d.repoOwner) : null,
				repoName: d.repoName != null ? String(d.repoName) : null,
				baseBranch: d.baseBranch != null ? String(d.baseBranch) : null,
				actorUserId: d.actorUserId != null ? String(d.actorUserId) : null,
				apiKeyId: null,
				status: typeof d.status === 'string' ? d.status : 'completed',
				prUrl: null,
				testsStatus: null,
				runtimeMs: typeof d.runtimeMs === 'number' ? d.runtimeMs : null,
				modelSpendUsd: typeof d.modelSpendUsd === 'number' ? d.modelSpendUsd : 0,
				sandboxProvider: typeof d.sandboxProvider === 'string' ? d.sandboxProvider : 'modal',
				traceId: null,
				createdAt: typeof d.createdAt === 'string' ? d.createdAt : new Date().toISOString(),
				updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : new Date().toISOString(),
			};
			void import("@/store/runs-store").then((module) => {
				module.useRunsStore.getState().updateRun(partial);
			});
		};

		const handleSessionCreated = (event: { data: Record<string, unknown> }) => {
			const d = event.data;
			if (!d || typeof d.id !== 'string') return;
			const partial: SessionRow = {
				id: d.id,
				organizationId: typeof d.organizationId === 'string' ? d.organizationId : '',
				createdByUserId: typeof d.createdByUserId === 'string' ? d.createdByUserId : '',
				title: typeof d.title === 'string' ? d.title : '',
				status: typeof d.status === 'string' ? d.status : 'active',
				createdAt: typeof d.createdAt === 'string' ? d.createdAt : new Date().toISOString(),
				updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : new Date().toISOString(),
			};
			void import("@/store/sessions-store").then((module) => {
				module.useSessionsStore.getState().addSession(partial);
			});
		};

		const handleSessionUpdated = (event: { data: Record<string, unknown> }) => {
			const d = event.data;
			if (!d || typeof d.id !== 'string') return;
			const partial: SessionRow = {
				id: d.id,
				organizationId: typeof d.organizationId === 'string' ? d.organizationId : '',
				createdByUserId: typeof d.createdByUserId === 'string' ? d.createdByUserId : '',
				title: typeof d.title === 'string' ? d.title : '',
				status: typeof d.status === 'string' ? d.status : 'active',
				createdAt: typeof d.createdAt === 'string' ? d.createdAt : new Date().toISOString(),
				updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : new Date().toISOString(),
			};
			void import("@/store/sessions-store").then((module) => {
				module.useSessionsStore.getState().updateSession(partial);
			});
		};

		const handleSecretUpdated = (event: { data: Record<string, unknown> }) => {
			const d = event.data;
			if (!d || typeof d.key !== 'string') return;
			const partial: SecretSummary = {
				key: d.key,
				createdAt: typeof d.createdAt === 'string' ? d.createdAt : new Date().toISOString(),
				updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : new Date().toISOString(),
				repoOwner: d.repoOwner != null ? String(d.repoOwner) : null,
				repoName: d.repoName != null ? String(d.repoName) : null,
				excludedRepos: typeof d.excludedRepos === 'string' ? d.excludedRepos : null,
			};
			void import("@/store/secrets-store").then((module) => {
				module.useSecretsStore.getState().updateSecret(partial);
			});
		};

		events.on(EventTypes.RunStatusChanged, handleRunStatusChanged);
		events.on(EventTypes.SessionCreated, handleSessionCreated);
		events.on("session.updated", handleSessionUpdated);
		events.on(EventTypes.SecretUpdated, handleSecretUpdated);
		events.connect(baseUrl, apiKey);

		return () => {
			events.off(EventTypes.RunStatusChanged, handleRunStatusChanged);
			events.off(EventTypes.SessionCreated, handleSessionCreated);
			events.off("session.updated", handleSessionUpdated);
			events.off(EventTypes.SecretUpdated, handleSecretUpdated);
			events.disconnect();
		};
	}, [appKey]);

	return (
		<ErrorBoundary FallbackComponent={RootErrorFallback}>
			<MotionConfig
				reducedMotion="user"
				transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
			>
				<ThemeProvider
					attribute="class"
					defaultTheme="dark"
					disableTransitionOnChange
				>
					<TooltipProvider>
						{authReady ? children : <AuthGate />}
						<Toaster />
					</TooltipProvider>
				</ThemeProvider>
			</MotionConfig>
		</ErrorBoundary>
	);
}
