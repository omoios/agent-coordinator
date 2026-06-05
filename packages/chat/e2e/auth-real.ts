import type { APIResponse, Page } from "@playwright/test";
import { expect } from "@playwright/test";

/**
 * Shared helpers for the REAL-mode (authenticated, live control-plane) e2e suite.
 *
 * Unlike the rest of e2e/ (which runs the chat in default MOCK mode), these
 * helpers assume an externally-started real-mode stack:
 *   - control plane on VITE_BASE_URL (default http://localhost:8789)
 *   - chat SPA on the Playwright baseURL (http://localhost:5174) started with
 *     VITE_CHAT_MODE=real + VITE_BASE_URL + VITE_API_KEY=<minted key>
 *
 * Bring-up:  `npm run dev:local -- --real`  (with VITE_API_KEY exported), or the
 * manual two-server recipe documented in auth-real.spec.ts.
 *
 * Auth model under test (the "split-brain"): the chat speaks to the control
 * plane two ways — cookie session (account/repos/audit/org via
 * src/lib/control-plane.ts) and API-key SDK (runs/secrets/api-keys/usage/models
 * via @agent-coordinator/sdk reading build-time VITE_API_KEY). These helpers
 * seed a cookie session into the browser context; the API key is whatever the
 * server was built with.
 */

/** Control-plane origin. Mirrors controlPlaneUrl() in the app (dev default). */
export function controlPlaneBase(): string {
	return (process.env.VITE_BASE_URL ?? "http://localhost:8789").replace(
		/\/+$/,
		"",
	);
}

/** Chat SPA origin (Playwright baseURL). Used as the Origin header better-auth
 *  requires on state-changing org endpoints. */
export function chatBase(): string {
	return (process.env.E2E_CHAT_BASE ?? "http://localhost:5174").replace(
		/\/+$/,
		"",
	);
}

export interface RealPrincipal {
	email: string;
	userId: string;
	organizationId: string;
	/** Display name of the resolved org (from organization/list). Empty if the
	 *  lookup failed. The org page only renders this on a successful load. */
	organizationName: string;
}

async function jsonOf(res: APIResponse): Promise<Record<string, unknown>> {
	const text = await res.text();
	try {
		return text ? (JSON.parse(text) as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}

/**
 * Authenticate against the live control plane and seed the session cookie into
 * the browser context (page.request shares the context cookie jar, so a later
 * page.goto sends the cookie cross-origin: chat :5174 -> worker :8789).
 *
 * Credentials precedence:
 *   - E2E_EMAIL + E2E_PASSWORD set  -> sign in that existing user. Use this to
 *     align the cookie user with the user whose key is baked into VITE_API_KEY,
 *     so cookie pages and SDK pages reflect the same org.
 *   - otherwise                     -> sign up a fresh disposable user.
 *
 * `setActive` (default false) calls organization/set-active so cookie-org pages
 * resolve. NOTE: a fresh signup leaves session.activeOrganizationId = null, so
 * /settings/org is blank until set-active runs — the other cookie pages
 * (account/repos/audit) work without it via the server's resolveContext
 * fallback. See the dedicated org defect test.
 */
export async function authenticateReal(
	page: Page,
	opts: { setActive?: boolean; forceFresh?: boolean } = {},
): Promise<RealPrincipal> {
	const setActive = opts.setActive ?? false;
	const cp = controlPlaneBase();
	const headers = {
		"Content-Type": "application/json",
		Origin: chatBase(),
	} as const;

	const envEmail = process.env.E2E_EMAIL;
	const envPassword = process.env.E2E_PASSWORD;

	if (!opts.forceFresh && envEmail && envPassword) {
		const res = await page.request.post(`${cp}/api/auth/sign-in/email`, {
			headers,
			data: { email: envEmail, password: envPassword },
		});
		expect(res.status(), "sign-in should succeed").toBe(200);
	} else {
		const email = `e2e-real-${Date.now()}-${Math.floor(Math.random() * 1e4)}@example.com`;
		const res = await page.request.post(`${cp}/api/auth/sign-up/email`, {
			headers,
			data: { email, password: "testpass123", name: "E2E Real Tester" },
		});
		expect(res.status(), "sign-up should succeed").toBe(200);
		process.env.__E2E_REAL_EMAIL = email;
	}

	const me = await page.request.get(`${cp}/api/me`);
	expect(me.status(), "/api/me should resolve the session").toBe(200);
	const meJson = (await jsonOf(me)) as { userId?: string; organizationId?: string };
	expect(meJson.userId, "session resolves a userId").toBeTruthy();

	let organizationName = "";
	const orgs = await page.request.get(`${cp}/api/auth/organization/list`);
	if (orgs.status() === 200) {
		const list = JSON.parse(await orgs.text()) as Array<{
			id?: string;
			name?: string;
		}>;
		organizationName =
			list.find((o) => o.id === meJson.organizationId)?.name ?? "";
	}

	const principal: RealPrincipal = {
		email:
			!opts.forceFresh && envEmail
				? envEmail
				: (process.env.__E2E_REAL_EMAIL as string),
		userId: meJson.userId as string,
		organizationId: meJson.organizationId as string,
		organizationName,
	};

	if (setActive && principal.organizationId) {
		const res = await page.request.post(
			`${cp}/api/auth/organization/set-active`,
			{ headers, data: { organizationId: principal.organizationId } },
		);
		// better-auth returns the org on success; a 200 is enough for our purposes.
		expect(res.status(), "set-active should succeed").toBe(200);
	}

	return principal;
}

/** Mint an API key for the *cookie* principal via /api/me/api-key. Returns the
 *  key's name (the bare key value is intentionally discarded). */
export async function mintKeyForCookieUser(
	page: Page,
	name: string,
): Promise<string> {
	const res = await page.request.post(
		`${controlPlaneBase()}/api/me/api-key`,
		{
			headers: { "Content-Type": "application/json", Origin: chatBase() },
			data: { name, scopes: ["keys:mint", "runs:read"] },
		},
	);
	expect(res.status(), "self-mint should succeed").toBe(200);
	return name;
}

/** Network/console error sink attached to a page. */
export interface ErrorSink {
	/** 4xx/5xx responses as "<status> <METHOD> <pathname>". */
	httpErrors: string[];
	/** console.error + uncaught pageerror text. */
	consoleErrors: string[];
}

/** Attach console + network error listeners; returns the live sink. */
export function collectErrors(page: Page): ErrorSink {
	const sink: ErrorSink = { httpErrors: [], consoleErrors: [] };
	page.on("response", (r) => {
		if (r.status() >= 400) {
			let path = r.url();
			try {
				path = new URL(r.url()).pathname;
			} catch {
				/* keep full url */
			}
			sink.httpErrors.push(`${r.status()} ${r.request().method()} ${path}`);
		}
	});
	page.on("console", (m) => {
		if (m.type() === "error") sink.consoleErrors.push(m.text());
	});
	page.on("pageerror", (e) => sink.consoleErrors.push(`PAGEERROR: ${e.message}`));
	return sink;
}
