// Single source of truth for constructing the @agent-coordinator/sdk client
// in the chat app. Every store and adapter MUST build its client here.
//
// CRITICAL: the base URL ALWAYS resolves through `controlPlaneUrl()` — never
// the SDK's own constructor argument left undefined. `controlPlaneUrl()`
// returns `http://localhost:8789` in dev, the deployed worker in prod, and
// honors `VITE_BASE_URL` as an explicit override. Routing every client through
// here guarantees a local `dev:real` session can never silently talk to
// production (the footgun when `url` was left undefined and the SDK filled in a
// hardcoded prod default).

import { AgentCoordinator } from "@agent-coordinator/sdk";
import { getChatConfig } from "./config.js";
import { controlPlaneUrl } from "./control-plane.js";

/**
 * Construct an SDK client from the chat app's configured API key, or `null`
 * when no key is configured — callers fall back to the demo path or surface an
 * empty state. The key/baseUrl come from `getChatConfig().real` so a runtime
 * `setChatMode("real", …)` override is honored, not just build-time env vars.
 */
export function getSdkClient(): AgentCoordinator | null {
	const { real } = getChatConfig();
	if (!real.apiKey) return null;
	return new AgentCoordinator({
		apiKey: real.apiKey,
		url: real.baseUrl ?? controlPlaneUrl(),
	});
}

/**
 * Like {@link getSdkClient} but throws a clear error when no API key is
 * configured. `purpose` completes the sentence
 * "Real mode requires VITE_API_KEY to …".
 */
export function requireSdkClient(purpose: string): AgentCoordinator {
	const client = getSdkClient();
	if (!client) {
		throw new Error(`Real mode requires VITE_API_KEY to ${purpose}`);
	}
	return client;
}
