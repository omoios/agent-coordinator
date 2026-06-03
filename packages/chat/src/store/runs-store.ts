import type { ApproveRunInput, RunRow } from "@agent-coordinator/sdk";
import { AgentCoordinator } from "@agent-coordinator/sdk";
import { create } from "zustand";
import { persist, subscribeWithSelector } from "zustand/middleware";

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

function isRealMode(): boolean {
	return import.meta.env.VITE_CHAT_MODE === "real";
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
				runs: [],
				items: {},
				loading: false,
				error: null,

				async fetchRuns() {
					if (!isRealMode()) {
						set({ runs: [], items: {}, loading: false, error: null });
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
					if (!isRealMode()) {
						set({ loading: false, error: null });
						return undefined;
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
					if (!isRealMode()) {
						set({ loading: false, error: null });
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
