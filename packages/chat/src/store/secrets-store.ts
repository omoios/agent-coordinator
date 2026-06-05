import type { SecretSummary } from "@agent-coordinator/sdk";
import { getSdkClient } from "../lib/sdk.js";
import { create } from "zustand";
import { persist, subscribeWithSelector } from "zustand/middleware";
import { DEMO_SECRETS } from "../lib/demo-data.js";

const DEMO_MODE = import.meta.env.VITE_CHAT_MODE !== "real";

export interface SecretsStoreState {
	secrets: SecretSummary[];
	loading: boolean;
	error: string | null;
	fetchSecrets: () => Promise<void>;
	setSecret: (
		key: string,
		value: string,
		opts?: { repo?: string },
	) => Promise<void>;
	deleteSecret: (key: string, opts?: { repo?: string }) => Promise<boolean>;
	setSecretStatus: (
		key: string,
		status: "active" | "disabled",
		opts?: { repo?: string },
	) => Promise<void>;
	addSecret: (secret: SecretSummary) => void;
	updateSecret: (secret: SecretSummary) => void;
	removeSecret: (key: string) => void;
}

function mapDemoSecrets(): SecretSummary[] {
	return DEMO_SECRETS.map((secret) => ({
		key: secret.name,
		createdAt: "",
		updatedAt: "",
		repoOwner: null,
		repoName: null,
		excludedRepos: null,
	}));
}

function upsertSecret(
	secrets: SecretSummary[],
	secret: SecretSummary,
): SecretSummary[] {
	const existingIndex = secrets.findIndex((item) => item.key === secret.key);
	if (existingIndex === -1) return [secret, ...secrets];

	return secrets.map((item) => (item.key === secret.key ? secret : item));
}

export const useSecretsStore = create<SecretsStoreState>()(
	subscribeWithSelector(
		persist(
			(set) => ({
				secrets: DEMO_MODE ? mapDemoSecrets() : [],
				loading: false,
				error: null,

				async fetchSecrets() {
					if (DEMO_MODE) {
						set({ secrets: mapDemoSecrets(), loading: false, error: null });
						return;
					}

					const client = getSdkClient();
					if (!client) {
						set({ secrets: [], loading: false, error: null });
						return;
					}

					set({ loading: true, error: null });

					try {
						const secrets = await client.secrets.list();
						set({ secrets, loading: false, error: null });
					} catch (error) {
						set({
							loading: false,
							error:
								error instanceof Error
									? error.message
									: "Failed to fetch secrets",
						});
					}
				},

				async setSecret(key, value, opts) {
					if (DEMO_MODE) {
						const newSecret: SecretSummary = {
							key,
							createdAt: new Date().toISOString(),
							updatedAt: new Date().toISOString(),
							repoOwner: opts?.repo?.split("/")[0] ?? null,
							repoName: opts?.repo?.split("/")[1] ?? null,
							excludedRepos: null,
						};
						set((state) => ({
							secrets: upsertSecret(state.secrets, newSecret),
							loading: false,
							error: null,
						}));
						return;
					}

					const client = getSdkClient();
					if (!client) {
						set({ loading: false, error: null });
						return;
					}

					set({ loading: true, error: null });

					try {
						await client.secrets.set(key, value, opts);
						const secrets = await client.secrets.list();
						set({ secrets, loading: false, error: null });
					} catch (error) {
						set({
							loading: false,
							error:
								error instanceof Error ? error.message : "Failed to set secret",
						});
					}
				},

				async deleteSecret(key, opts) {
					if (DEMO_MODE) {
						set((state) => ({
							secrets: state.secrets.filter((secret) => secret.key !== key),
							loading: false,
							error: null,
						}));
						return true;
					}

					const client = getSdkClient();
					if (!client) {
						set({ loading: false, error: null });
						return false;
					}

					set({ loading: true, error: null });

					try {
						const deleted = await client.secrets.delete(key, opts);
						if (deleted) {
							set((state) => ({
								secrets: state.secrets.filter((secret) => secret.key !== key),
								loading: false,
								error: null,
							}));
						} else {
							set({ loading: false, error: null });
						}
						return deleted;
					} catch (error) {
						set({
							loading: false,
							error:
								error instanceof Error
									? error.message
									: "Failed to delete secret",
						});
						return false;
					}
				},

				async setSecretStatus(key, status, opts) {
					if (DEMO_MODE) {
						set((state) => ({
							secrets: state.secrets.map((secret) =>
								secret.key === key ? { ...secret, status } : secret,
							),
							loading: false,
							error: null,
						}));
						return;
					}

					const client = getSdkClient();
					if (!client) {
						set({ loading: false, error: null });
						return;
					}

					set({ loading: true, error: null });

					try {
						await client.secrets.setStatus(key, status, opts);
						// Re-list so the row reflects the persisted status.
						const secrets = await client.secrets.list();
						set({ secrets, loading: false, error: null });
					} catch (error) {
						set({
							loading: false,
							error:
								error instanceof Error
									? error.message
									: "Failed to update secret status",
						});
						throw error;
					}
				},

				addSecret(secret) {
					set((state) => ({ secrets: upsertSecret(state.secrets, secret) }));
				},

				updateSecret(secret) {
					set((state) => ({ secrets: upsertSecret(state.secrets, secret) }));
				},

				removeSecret(key) {
					set((state) => ({
						secrets: state.secrets.filter((secret) => secret.key !== key),
					}));
				},
			}),
			{
				name: "agent-coordinator-secrets",
				version: 1,
				partialize: (state) => ({ secrets: state.secrets }),
			},
		),
	),
);
