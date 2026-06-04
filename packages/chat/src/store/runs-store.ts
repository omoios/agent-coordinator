import type { ApproveRunInput, RunRow } from "@agent-coordinator/sdk";
import { AgentCoordinator } from "@agent-coordinator/sdk";
import { create } from "zustand";
import { persist, subscribeWithSelector } from "zustand/middleware";
import { DEMO_RUNS } from "../lib/demo-data.js";

const DEMO_MODE = import.meta.env.VITE_CHAT_MODE !== "real";

export interface RunsStoreState {
	runs: RunRow[];
	items: Record<string, RunRow>;
	loading: boolean;
	error: string | null;
	fetchRuns: () => Promise<void>;
	fetchRun: (id: string) => Promise<RunRow | undefined>;
	approveRun: (id: string, decision: ApproveRunInput) => Promise<void>;
	updateRun: (run: RunRow) => void;
	clearError: () => void;
}

function parseRuntime(runtime: string): number | null {
	const match = runtime.match(/(\d+)m\s*(\d+)s/);
	if (!match) return null;
	return Number(match[1]) * 60000 + Number(match[2]) * 1000;
}

function parseCost(cost: string): number {
	return Number.parseFloat(cost.replace("$", "")) || 0;
}

function mapDemoRuns(): RunRow[] {
	return DEMO_RUNS.map((run) => ({
		runId: run.id,
		tenantId: "demo-org",
		repoOwner: run.repo.split("/")[0] ?? null,
		repoName: run.repo.split("/")[1] ?? null,
		baseBranch: null,
		actorUserId: run.actor,
		apiKeyId: null,
		status: run.status,
		prUrl:
			run.status === "PR opened"
				? `https://github.com/${run.repo}/pull/1`
				: null,
		testsStatus: run.results.every((r) => r.ok)
			? "passing"
			: run.results.some((r) => !r.ok)
				? "failing"
				: null,
		runtimeMs: parseRuntime(run.runtime),
		modelSpendUsd: parseCost(run.cost),
		sandboxProvider: run.sandbox.toLowerCase(),
		traceId: null,
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	}));
}

function getSdkClient(): AgentCoordinator | null {
	const apiKey = import.meta.env.VITE_API_KEY as string | undefined;
	const url =
		(import.meta.env.VITE_BASE_URL as string | undefined) || undefined;
	if (!apiKey) return null;
	return new AgentCoordinator({ apiKey, url });
}

function upsertRun(runs: RunRow[], run: RunRow): RunRow[] {
	const existingIndex = runs.findIndex((item) => item.runId === run.runId);
	if (existingIndex === -1) return [run, ...runs];

	return runs.map((item) => (item.runId === run.runId ? run : item));
}

export const useRunsStore = create<RunsStoreState>()(
	subscribeWithSelector(
		persist(
			(set) => ({
				runs: DEMO_MODE ? mapDemoRuns() : [],
				items: DEMO_MODE
					? Object.fromEntries(mapDemoRuns().map((run) => [run.runId, run]))
					: {},
				loading: false,
				error: null,

				async fetchRuns() {
					if (DEMO_MODE) {
						const runs = mapDemoRuns();
						set({
							runs,
							items: Object.fromEntries(runs.map((run) => [run.runId, run])),
							loading: false,
							error: null,
						});
						return;
					}

					const client = getSdkClient();
					if (!client) {
						set({ runs: [], items: {}, loading: false, error: null });
						return;
					}

					set({ loading: true, error: null });

					try {
						const runs = await client.runs.list();
						const items = Object.fromEntries(
							runs.map((run) => [run.runId, run]),
						);
						set({ runs, items, loading: false, error: null });
					} catch (error) {
						set({
							loading: false,
							error:
								error instanceof Error ? error.message : "Failed to fetch runs",
						});
					}
				},

				async fetchRun(id) {
					if (DEMO_MODE) {
						const run = mapDemoRuns().find((r) => r.runId === id);
						if (run) {
							set((state) => ({
								runs: upsertRun(state.runs, run),
								items: { ...state.items, [run.runId]: run },
								loading: false,
								error: null,
							}));
						} else {
							set({ loading: false, error: null });
						}
						return run;
					}

					const client = getSdkClient();
					if (!client) {
						set({ loading: false, error: null });
						return undefined;
					}

					set({ loading: true, error: null });

					try {
						const detail = await client.runs.get(id);
						set((state) => ({
							runs: upsertRun(state.runs, detail),
							items: { ...state.items, [detail.runId]: detail },
							loading: false,
							error: null,
						}));
						return detail;
					} catch (error) {
						set({
							loading: false,
							error:
								error instanceof Error ? error.message : "Failed to fetch run",
						});
						return undefined;
					}
				},

				async approveRun(id, decision) {
					if (DEMO_MODE) {
						const nextStatus =
							decision.decision === "approved"
								? "approved"
								: decision.decision === "discarded"
									? "discarded"
									: "changes_requested";
						set((state) => {
							const updated = state.runs.map((r) =>
								r.runId === id
									? { ...r, status: nextStatus, updatedAt: new Date().toISOString() }
									: r,
							);
							return {
								runs: updated,
								items: Object.fromEntries(updated.map((r) => [r.runId, r])),
								loading: false,
								error: null,
							};
						});
						return;
					}

					const client = getSdkClient();
					if (!client) {
						set({ loading: false, error: null });
						return;
					}

					set({ loading: true, error: null });

					try {
						await client.runs.approve(id, decision);
						const detail = await client.runs.get(id);
						set((state) => ({
							runs: upsertRun(state.runs, detail),
							items: { ...state.items, [detail.runId]: detail },
							loading: false,
							error: null,
						}));
					} catch (error) {
						set({
							loading: false,
							error:
								error instanceof Error
									? error.message
									: "Failed to approve run",
						});
					}
				},

				updateRun(run) {
					set((state) => ({
						runs: upsertRun(state.runs, run),
						items: { ...state.items, [run.runId]: run },
					}));
				},

				clearError() {
					set({ error: null });
				},
			}),
			{
				name: "agent-coordinator-runs",
				version: 1,
				partialize: (state) => ({
					runs: state.runs,
					items: state.items,
				}),
			},
		),
	),
);
