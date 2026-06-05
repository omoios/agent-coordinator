import type { UsageSummary } from "@agent-coordinator/sdk";
import { getSdkClient } from "../lib/sdk.js";
import { create } from "zustand";

export interface UsageStoreState {
	summary: UsageSummary | null;
	loading: boolean;
	error: string | null;
	fetchUsage: () => Promise<void>;
	clearError: () => void;
}

function isRealMode(): boolean {
	return import.meta.env.VITE_CHAT_MODE === "real";
}

export const useUsageStore = create<UsageStoreState>((set) => ({
	summary: null,
	loading: false,
	error: null,

	async fetchUsage() {
		if (!isRealMode()) {
			set({ summary: null, loading: false, error: null });
			return;
		}

		const client = getSdkClient();
		if (!client) {
			set({ summary: null, loading: false, error: null });
			return;
		}

		set({ loading: true, error: null });

		try {
			const summary = await client.usage.summary();
			set({ summary, loading: false, error: null });
		} catch (error) {
			set({
				summary: null,
				loading: false,
				error:
					error instanceof Error ? error.message : "Failed to fetch usage",
			});
		}
	},

	clearError() {
		set({ error: null });
	},
}));
