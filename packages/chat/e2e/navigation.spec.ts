import { expect, test } from "@playwright/test";

/**
 * Flow: every real route is reachable and renders without crashing (mock mode).
 *
 * This is the doc's §7.1 #1 concern ("Can the user reach the page?") across the
 * app's *actual* routes — not the aspirational ones in the design doc. Each
 * route is asserted by a stable heading (scoped to role=heading so nav links of
 * the same name don't match) plus the absence of the root error boundary.
 *
 * "/" (the chat workspace) has a randomized welcome, so it is asserted by its
 * stable composer textbox instead of a heading.
 */
const ROUTES: { path: string; heading: RegExp }[] = [
	{ path: "/runs", heading: /Run History/ },
	{ path: "/start", heading: /What should the agent do\?/ },
	{ path: "/settings/secrets", heading: /Secrets/ },
	{ path: "/settings/api-keys", heading: /API Keys/ },
	{ path: "/settings/models", heading: /Models and Providers/ },
	{ path: "/settings/usage", heading: /Usage/ },
	{ path: "/settings/org", heading: /Organization Settings/ },
	{ path: "/audit", heading: /Audit Logs/ },
	{ path: "/repos", heading: /Repositories/ },
	{ path: "/account", heading: /Account/ },
	{ path: "/signin", heading: /Sign in/ },
	{ path: "/repos/demo/settings", heading: /Agent Rules/ },
];

test.describe("navigation smoke (mock mode)", () => {
	test("/ (chat workspace) renders the composer", async ({ page }) => {
		await page.goto("/");
		await expect(
			page.getByRole("textbox", { name: "Message input" }),
		).toBeVisible();
		await expect(page.getByText("Something went wrong")).toHaveCount(0);
	});

	for (const { path, heading } of ROUTES) {
		test(`${path} renders and does not crash`, async ({ page }) => {
			await page.goto(path);
			await expect(
				page.getByRole("heading", { name: heading }).first(),
			).toBeVisible();
			// the root error boundary never fired
			await expect(page.getByText("Something went wrong")).toHaveCount(0);
		});
	}
});
