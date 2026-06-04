import type {
	CreateSessionInput,
	Session,
	SessionRow,
} from "@agent-coordinator/sdk";
import { AgentCoordinator } from "@agent-coordinator/sdk";
import { create } from "zustand";
import { persist, subscribeWithSelector } from "zustand/middleware";
import { DEMO_RUNS } from "../lib/demo-data.js";

const DEMO_MODE = import.meta.env.VITE_CHAT_MODE !== "real";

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

function mapDemoSessions(): SessionRow[] {
	return DEMO_RUNS.map((run) => ({
		id: `session-${run.id}`,
		organizationId: "demo-org",
		createdByUserId: run.actor,
		title: run.task,
		status: "completed",
		createdAt: "",
		updatedAt: "",
	}));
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
				sessions: DEMO_MODE ? mapDemoSessions() : [],
				loading: false,
				error: null,

				async fetchSessions() {
					if (DEMO_MODE) {
						set({ sessions: mapDemoSessions(), loading: false, error: null });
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
					if (DEMO_MODE) {
						const mockRow: SessionRow = {
							id: `mock-${Date.now()}`,
							organizationId: "mock-org",
							createdByUserId: "mock-user",
							title: input.title,
							status: "pending",
							createdAt: new Date().toISOString(),
							updatedAt: new Date().toISOString(),
						};
						set((state) => ({
							sessions: upsertSession(state.sessions, mockRow),
							loading: false,
							error: null,
						}));
						// Return an object shaped like a Session for the start-page flow:
						// it needs `.id` (navigation) and `.start()` (fire-and-forget spawn).
						return {
							id: mockRow.id,
							row: mockRow,
							start: async () => ({ success: true, status: "spawning" }),
						} as unknown as Session;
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
					if (DEMO_MODE) {
						set((state) => ({
							sessions: state.sessions.filter((session) => session.id !== id),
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
