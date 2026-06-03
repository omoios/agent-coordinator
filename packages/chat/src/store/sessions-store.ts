import type {
	CreateSessionInput,
	Session,
	SessionRow,
} from "@agent-coordinator/sdk";
import { AgentCoordinator } from "@agent-coordinator/sdk";
import { create } from "zustand";
import { persist, subscribeWithSelector } from "zustand/middleware";

export interface SessionsStoreState {
	sessions: SessionRow[];
	loading: boolean;
	error: string | null;
	fetchSessions: () => Promise<void>;
	createSession: (input: CreateSessionInput) => Promise<Session>;
	deleteSession: (id: string) => Promise<void>;
	addSession: (session: SessionRow) => void;
	updateSession: (session: SessionRow) => void;
	removeSession: (id: string) => void;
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

function upsertSession(
	sessions: SessionRow[],
	session: SessionRow,
): SessionRow[] {
	const existingIndex = sessions.findIndex((item) => item.id === session.id);
	if (existingIndex === -1) return [session, ...sessions];

	return sessions.map((item) => (item.id === session.id ? session : item));
}

export const useSessionsStore = create<SessionsStoreState>()(
	subscribeWithSelector(
		persist(
			(set) => ({
				sessions: [],
				loading: false,
				error: null,

				async fetchSessions() {
					if (!isRealMode()) {
						set({ sessions: [], loading: false, error: null });
						return;
					}

					const client = getSdkClient();
					if (!client) {
						set({ sessions: [], loading: false, error: null });
						return;
					}

					set({ loading: true, error: null });

					try {
						const sessions = await client.sessions.list();
						set({
							sessions: sessions.map((session) => session.row as SessionRow),
							loading: false,
							error: null,
						});
					} catch (error) {
						set({
							loading: false,
							error:
								error instanceof Error
									? error.message
									: "Failed to fetch sessions",
						});
					}
				},

				async createSession(input) {
					if (!isRealMode()) {
						set({ loading: false, error: null });
						throw new Error("Real mode is required to create sessions");
					}

					const client = getSdkClient();
					if (!client) {
						set({ loading: false, error: null });
						throw new Error("VITE_API_KEY is required to create sessions");
					}

					set({ loading: true, error: null });

					try {
						const session = await client.sessions.create(input);
						set((state) => ({
							sessions: upsertSession(
								state.sessions,
								session.row as SessionRow,
							),
							loading: false,
							error: null,
						}));
						return session;
					} catch (error) {
						const message =
							error instanceof Error
								? error.message
								: "Failed to create session";
						set({ loading: false, error: message });
						throw error;
					}
				},

				async deleteSession(id) {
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
						await client.sessions.delete(id);
						set((state) => ({
							sessions: state.sessions.filter((session) => session.id !== id),
							loading: false,
							error: null,
						}));
					} catch (error) {
						set({
							loading: false,
							error:
								error instanceof Error
									? error.message
									: "Failed to delete session",
						});
					}
				},

				addSession(session) {
					set((state) => ({
						sessions: upsertSession(state.sessions, session),
					}));
				},

				updateSession(session) {
					set((state) => ({
						sessions: upsertSession(state.sessions, session),
					}));
				},

				removeSession(id) {
					set((state) => ({
						sessions: state.sessions.filter((session) => session.id !== id),
					}));
				},
			}),
			{
				name: "agent-coordinator-sessions",
				version: 1,
				partialize: (state) => ({ sessions: state.sessions }),
			},
		),
	),
);
