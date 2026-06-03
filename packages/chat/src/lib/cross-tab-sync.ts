const CHANNEL_NAME = "agent-coordinator-sync";
const STORE_SYNC_EVENT_NAME = "store-sync";
const STORAGE_KEY_PREFIX = "agent-coordinator-";

interface SyncMessage {
	type: string;
	storeName: string;
	payload: unknown;
	timestamp: number;
}

interface StoreSyncDetail {
	store: string;
	data: unknown;
	timestamp: number;
	source: "broadcast" | "storage";
}

const latestInboundTimestamps = new Map<string, number>();
const latestOutboundTimestamps = new Map<string, number>();
const storesApplyingInboundState = new Set<string>();

let activeCleanup: (() => void) | null = null;
let activeChannel: BroadcastChannel | null = null;
let storeSyncCleanup: (() => void) | null = null;

/**
 * Initialize cross-tab sync for all Zustand stores.
 * Call this once from the app entry point.
 */
export function initCrossTabSync(): () => void {
	if (typeof window === "undefined") {
		return () => {};
	}

	if (activeCleanup) {
		return activeCleanup;
	}

	const handleStorageEvent = (event: StorageEvent) => {
		if (!event.key || !event.newValue) return;

		const storeKeyMatch = event.key.match(/^agent-coordinator-(.+)$/);
		if (!storeKeyMatch) return;

		try {
			const parsed = JSON.parse(event.newValue) as { state?: unknown };
			const incomingState = parsed?.state;
			if (!isRecord(incomingState)) return;

			mergeStoreFromStorage(storeKeyMatch[1], incomingState);
		} catch {
			// Ignore malformed persisted payloads.
		}
	};

	const handleStoreSyncEvent = (event: Event) => {
		const customEvent = event as CustomEvent<StoreSyncDetail>;
		const { detail } = customEvent;
		if (!detail) return;

		void importStoreAndMerge(detail.store, detail.data);
	};

	window.addEventListener("storage", handleStorageEvent);
	window.addEventListener(
		STORE_SYNC_EVENT_NAME,
		handleStoreSyncEvent as EventListener,
	);

	try {
		activeChannel = new BroadcastChannel(CHANNEL_NAME);
		activeChannel.onmessage = (event: MessageEvent<SyncMessage>) => {
			const message = event.data;
			if (!isSyncMessage(message)) return;

			handleSyncMessage(message);
		};
	} catch {
		console.warn(
			"[cross-tab-sync] BroadcastChannel unavailable; falling back to storage events.",
		);
	}

	void wireStoresToSync().catch(() => {});

	activeCleanup = () => {
		window.removeEventListener("storage", handleStorageEvent);
		window.removeEventListener(
			STORE_SYNC_EVENT_NAME,
			handleStoreSyncEvent as EventListener,
		);
		activeChannel?.close();
		activeChannel = null;
		storeSyncCleanup?.();
		storeSyncCleanup = null;
		activeCleanup = null;
	};

	return activeCleanup;
}

/**
 * Broadcast a store update to other tabs.
 * Called by subscribeWithSelector subscriptions.
 */
export function broadcastStoreUpdate(
	storeName: string,
	type: string,
	payload: unknown,
): void {
	if (typeof window === "undefined") {
		return;
	}

	const timestamp = Date.now();
	latestOutboundTimestamps.set(storeName, timestamp);

	const message = {
		type,
		storeName,
		payload,
		timestamp,
	} satisfies SyncMessage;

	try {
		if (activeChannel) {
			activeChannel.postMessage(message);
			return;
		}

		const channel = new BroadcastChannel(CHANNEL_NAME);
		channel.postMessage(message);
		channel.close();
	} catch {
		// BroadcastChannel unavailable; storage events still provide passive sync.
	}
}

export async function wireStoresToSync(): Promise<void> {
	storeSyncCleanup?.();

	const unsubscribeCallbacks: Array<() => void> = [];
	const stores = [
		{ name: "runs", importStore: () => import("@/store/runs-store") },
		{ name: "sessions", importStore: () => import("@/store/sessions-store") },
		{ name: "secrets", importStore: () => import("@/store/secrets-store") },
	] as const;

	for (const { name, importStore } of stores) {
		try {
			const module = await importStore();
			const useStore = getFirstStoreExport(module);
			if (!useStore?.subscribe) {
				continue;
			}

			const unsubscribe = useStore.subscribe((state: unknown) => {
				if (storesApplyingInboundState.has(name)) {
					return;
				}

				broadcastStoreUpdate(
					name,
					`${name}.updated`,
					toSerializableState(state),
				);
			});

			if (typeof unsubscribe === "function") {
				unsubscribeCallbacks.push(unsubscribe);
			}
		} catch {
			// Store unavailable in the current build target.
		}
	}

	storeSyncCleanup = () => {
		for (const unsubscribe of unsubscribeCallbacks) {
			unsubscribe();
		}
	};
}

function handleSyncMessage(message: SyncMessage): void {
	if (!shouldApplyIncomingUpdate(message.storeName, message.timestamp)) {
		return;
	}

	switch (message.storeName) {
		case "runs":
		case "sessions":
		case "secrets":
		case "api-keys":
		case "repos":
		case "environments":
		case "audit":
		case "chat":
			dispatchStoreUpdate(
				message.storeName,
				message.payload,
				message.timestamp,
				"broadcast",
			);
			break;
		default:
			break;
	}
}

function mergeStoreFromStorage(
	storeName: string,
	incomingState: Record<string, unknown>,
): void {
	const timestamp = Date.now();
	if (!shouldApplyIncomingUpdate(storeName, timestamp)) {
		return;
	}

	dispatchStoreUpdate(storeName, incomingState, timestamp, "storage");
}

function dispatchStoreUpdate(
	storeName: string,
	payload: unknown,
	timestamp: number,
	source: "broadcast" | "storage",
): void {
	window.dispatchEvent(
		new CustomEvent<StoreSyncDetail>(STORE_SYNC_EVENT_NAME, {
			detail: {
				store: storeName,
				data: payload,
				timestamp,
				source,
			},
		}),
	);
}

async function importStoreAndMerge(
	storeName: string,
	data: unknown,
): Promise<void> {
	if (!isRecord(data)) {
		return;
	}

	try {
		const module = await importStore(storeName);
		if (!module) {
			return;
		}

		const useStore = getFirstStoreExport(module);
		if (!useStore?.setState) {
			return;
		}

		storesApplyingInboundState.add(storeName);
		try {
			useStore.setState(data);
		} finally {
			storesApplyingInboundState.delete(storeName);
		}
	} catch {
		// Ignore unavailable store modules.
	}
}

async function importStore(
	storeName: string,
): Promise<Record<string, unknown> | null> {
	switch (storeName) {
		case "runs":
			return import("@/store/runs-store");
		case "sessions":
			return import("@/store/sessions-store");
		case "secrets":
			return import("@/store/secrets-store");
		case "api-keys":
			return import("@/store/api-keys-store");
		case "repos":
			return import("@/store/repos-store");
		case "environments":
			return import("@/store/environments-store");
		case "audit":
			return import("@/store/audit-store");
		default:
			return null;
	}
}

function shouldApplyIncomingUpdate(
	storeName: string,
	incomingTimestamp: number,
): boolean {
	const latestOutboundTimestamp = latestOutboundTimestamps.get(storeName) ?? 0;
	if (incomingTimestamp <= latestOutboundTimestamp) {
		return false;
	}

	const latestInboundTimestamp = latestInboundTimestamps.get(storeName) ?? 0;
	if (incomingTimestamp <= latestInboundTimestamp) {
		return false;
	}

	latestInboundTimestamps.set(storeName, incomingTimestamp);
	return true;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function getFirstStoreExport(module: Record<string, unknown>): {
	subscribe?: (listener: (state: unknown) => void) => (() => void) | undefined;
	setState?: (state: Record<string, unknown>) => void;
} | null {
	const firstExport = Object.values(module)[0];
	if (!firstExport || typeof firstExport !== "object") {
		return null;
	}

	return firstExport as {
		subscribe?: (
			listener: (state: unknown) => void,
		) => (() => void) | undefined;
		setState?: (state: Record<string, unknown>) => void;
	};
}

function toSerializableState(state: unknown): Record<string, unknown> {
	if (!isRecord(state)) {
		return {};
	}

	return Object.fromEntries(
		Object.entries(state).filter(([, value]) => typeof value !== "function"),
	);
}

function isSyncMessage(value: unknown): value is SyncMessage {
	if (!isRecord(value)) return false;

	return (
		typeof value.type === "string" &&
		typeof value.storeName === "string" &&
		typeof value.timestamp === "number"
	);
}

export type { StoreSyncDetail, SyncMessage };
export { CHANNEL_NAME, STORAGE_KEY_PREFIX, STORE_SYNC_EVENT_NAME };
