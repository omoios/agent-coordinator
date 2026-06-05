import { expect, test } from "@playwright/test";
import { waitForHydration } from "./hydration.js";
import {
	authenticateReal,
	collectErrors,
	controlPlaneBase,
	mintKeyForCookieUser,
} from "./auth-real.js";

/**
 * REAL-MODE authenticated end-to-end validation — the "is it shippable?" check.
 *
 * Unlike the rest of e2e/ (default MOCK mode, started by playwright.config.ts's
 * webServer), this spec assumes an EXTERNALLY-started real-mode stack and a
 * REUSED chat server on :5174. Run it like:
 *
 *   # 1. local deps + migrations (once)
 *   npm run env:up && DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5440/agent_coordinator \
 *     npm run pg:migrate:local
 *   # 2. control plane
 *   npm run dev          # :8789
 *   # 3. mint a key (HTTP signup -> cookie -> POST /api/me/api-key) and start chat:
 *   cd packages/chat && VITE_CHAT_MODE=real VITE_BASE_URL=http://localhost:8789 \
 *     VITE_API_KEY=<minted> npm run dev    # :5174
 *   # 4. run THIS spec, reusing the real-mode server (CI unset => reuseExistingServer):
 *   cd packages/chat && CI= npx playwright test e2e/auth-real.spec.ts
 *
 * Or `npm run dev:local -- --real` (with VITE_API_KEY exported) for steps 2-3.
 *
 * Optional env:
 *   E2E_EMAIL / E2E_PASSWORD  align the cookie user with the baked-key user.
 *   VITE_BASE_URL             control-plane origin (default http://localhost:8789).
 *
 * The suite is robust whether or not a key is baked: SDK pages degrade to an
 * authenticated empty state (no key) or render real data (key present); the two
 * `test.fail`-marked tests pin known split-brain gaps and flip RED when fixed.
 */

const CP = controlPlaneBase();

/** Pages that legitimately 404/empty for a local account with no GitHub link or
 *  no runs. We never gate the suite on these. */
const EXPECTED_HTTP_ERRORS = [
	"/api/me/github/repos", // 404 until a GitHub account is linked (no OAuth locally)
];

function unexpectedHttpErrors(errors: string[]): string[] {
	return errors.filter((e) => !EXPECTED_HTTP_ERRORS.some((ok) => e.includes(ok)));
}

test.describe("real mode: stack precondition", () => {
	test("control plane is up and chat is serving real (not demo) data", async ({
		page,
	}) => {
		const cfg = await page.request.get(`${CP}/api/config`);
		expect(cfg.status(), "control plane /api/config must be reachable").toBe(200);

		await authenticateReal(page);
		await page.goto("/runs");
		await waitForHydration(page);
		// Demo seed rows must be ABSENT — their presence means the chat is in mock
		// mode (server not started with VITE_CHAT_MODE=real).
		await expect(
			page.getByRole("row", { name: /Fix checkout tests/ }),
			"demo run rows must not appear in real mode",
		).toHaveCount(0);
		await expect(page.getByText("$1.42")).toHaveCount(0);
	});
});

test.describe("real mode: cookie-backed pages", () => {
	test("/account renders the signed-in identity", async ({ page }) => {
		const errors = collectErrors(page);
		const principal = await authenticateReal(page);

		await page.goto("/account");
		await waitForHydration(page);

		await expect(page.getByRole("heading", { name: "Account" })).toBeVisible();
		await expect(page.getByText(principal.email)).toBeVisible();
		await expect(page.getByRole("button", { name: /sign out/i })).toBeVisible();
		expect(unexpectedHttpErrors(errors.httpErrors)).toEqual([]);
	});

	test("/repos renders the connected-repos section (empty-state ok)", async ({
		page,
	}) => {
		const errors = collectErrors(page);
		await authenticateReal(page);

		await page.goto("/repos");
		await waitForHydration(page);

		await expect(
			page.getByRole("heading", { name: "Repositories" }),
		).toBeVisible();
		// Real-data section header is present whether or not an installation exists.
		await expect(
			page.getByText("Connected repositories", { exact: true }),
		).toBeVisible();
		// The only tolerated network error is the no-GitHub-link 404.
		expect(unexpectedHttpErrors(errors.httpErrors)).toEqual([]);
	});

	test("/audit renders the audit table chrome", async ({ page }) => {
		const errors = collectErrors(page);
		await authenticateReal(page);

		await page.goto("/audit");
		await waitForHydration(page);

		await expect(
			page.getByRole("heading", { name: "Audit Logs" }),
		).toBeVisible();
		// Column chrome proves the real audit view rendered (rows may be empty for
		// a brand-new account).
		await expect(page.getByText("Actor", { exact: true })).toBeVisible();
		await expect(page.getByText("Event", { exact: true })).toBeVisible();
		expect(unexpectedHttpErrors(errors.httpErrors)).toEqual([]);
	});
});

test.describe("real mode: SDK-backed (API-key) pages", () => {
	test("/runs renders the run history view, no demo rows", async ({ page }) => {
		const errors = collectErrors(page);
		await authenticateReal(page);

		await page.goto("/runs");
		await waitForHydration(page);

		await expect(
			page.getByRole("heading", { name: "Run History" }),
		).toBeVisible();
		await expect(page.getByRole("combobox").first()).toBeVisible();
		await expect(page.getByRole("row", { name: /Fix checkout tests/ })).toHaveCount(
			0,
		);
		expect(unexpectedHttpErrors(errors.httpErrors)).toEqual([]);
	});

	test("/settings/secrets renders the secrets table (no SDK auth error)", async ({
		page,
	}) => {
		const errors = collectErrors(page);
		await authenticateReal(page);

		await page.goto("/settings/secrets");
		await waitForHydration(page);

		await expect(page.getByRole("heading", { name: "Secrets" })).toBeVisible();
		// Real mode must NOT surface the "VITE_API_KEY required" SDK error.
		await expect(page.getByText(/VITE_API_KEY/)).toHaveCount(0);
		// Optional positive assertion when a known secret was seeded for the
		// baked-key org.
		if (process.env.E2E_EXPECT_SECRET) {
			await expect(
				page.getByText(process.env.E2E_EXPECT_SECRET, { exact: true }),
			).toBeVisible();
		}
		expect(unexpectedHttpErrors(errors.httpErrors)).toEqual([]);
	});

	test("/settings/models renders provider-key and defaults sections", async ({
		page,
	}) => {
		const errors = collectErrors(page);
		await authenticateReal(page);

		await page.goto("/settings/models");
		await waitForHydration(page);

		await expect(
			page.getByRole("heading", { name: /models and providers/i }),
		).toBeVisible();
		await expect(
			page.getByText("Provider Keys", { exact: true }),
		).toBeVisible();
		await expect(
			page.getByText("Model Defaults", { exact: true }),
		).toBeVisible();
		await expect(page.getByText(/VITE_API_KEY/)).toHaveCount(0);
		expect(unexpectedHttpErrors(errors.httpErrors)).toEqual([]);
	});

	test("/settings/usage either renders or is billing-gated (no auth error)", async ({
		page,
	}) => {
		const errors = collectErrors(page);
		await authenticateReal(page);

		await page.goto("/settings/usage");
		await waitForHydration(page);
		// Two valid real-mode outcomes: billing off -> bounce to "/" (chat home);
		// billing on (VITE_BILLING_ENABLED=1) -> the Usage page renders.
		const onUsage = await page
			.getByRole("heading", { name: "Usage" })
			.isVisible()
			.catch(() => false);
		const url = new URL(page.url());
		const bouncedHome = url.pathname === "/";
		expect(
			onUsage || bouncedHome,
			`expected Usage page or billing-gate redirect to /, got ${url.pathname}`,
		).toBeTruthy();
		expect(unexpectedHttpErrors(errors.httpErrors)).toEqual([]);
	});
});

test.describe("real mode: organization", () => {
	test("/settings/org renders once the session has an active org", async ({
		page,
	}) => {
		const errors = collectErrors(page);
		// Compensate for the signup-doesn't-set-active gap by setting it here.
		const principal = await authenticateReal(page, { setActive: true });

		await page.goto("/settings/org");
		await waitForHydration(page);

		await expect(
			page.getByRole("heading", { name: "Organization Settings" }),
		).toBeVisible();
		// Positive, non-racy signal: the org NAME only renders on a successful
		// get-full-organization (the error state shows "—" placeholders instead).
		await expect(page.getByText(principal.organizationName).first()).toBeVisible();
		await expect(
			page.getByText(/No active organization for this session/i),
		).toHaveCount(0);
		expect(unexpectedHttpErrors(errors.httpErrors)).toEqual([]);
	});

	test("/settings/org renders for a fresh signup (active-org fallback)", async ({
		page,
	}, testInfo) => {
		testInfo.annotations.push({
			type: "regression",
			description:
				"Regression guard (fixed 2026-06-04): a fresh signup leaves " +
				"session.activeOrganizationId null, so get-full-organization returns " +
				"null. control-plane getOrg() now falls back to organization/list -> " +
				"set-active -> retry, so Organization Settings renders the org name.",
		});
		// Always a pristine signup: only a never-touched user exhibits the
		// null-active-org gap (a user that has ever had set-active called keeps it).
		const principal = await authenticateReal(page, {
			setActive: false,
			forceFresh: true,
		});

		await page.goto("/settings/org");
		await waitForHydration(page);

		// The org NAME renders without a manual set-active because getOrg() now
		// self-heals the missing active org (list -> set-active -> retry).
		await expect(page.getByText(principal.organizationName).first()).toBeVisible();
	});
});

test.describe("real mode: api-keys split-brain", () => {
	test("/settings/api-keys lists the cookie user's keys via the cookie client", async ({
		page,
	}, testInfo) => {
		testInfo.annotations.push({
			type: "regression",
			description:
				"Regression guard (fixed 2026-06-04): list/revoke are SESSION-authed " +
				"(better-auth /api/auth/api-key/*), so the SDK x-api-key transport 401s. " +
				"api-keys-store now lists/revokes via the cookie control-plane client.",
		});
		await authenticateReal(page);
		const keyName = await mintKeyForCookieUser(
			page,
			`e2e-probe-${Date.now()}`,
		);

		await page.goto("/settings/api-keys");
		await waitForHydration(page);

		await expect(page.getByRole("heading", { name: "API Keys" })).toBeVisible();
		// The freshly minted key SHOULD appear once the page lists via cookie auth.
		await expect(page.getByText(keyName, { exact: true })).toBeVisible();
	});
});
