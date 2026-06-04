import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright E2E config for the chat SPA.
 *
 * Runs against the app in DEFAULT MOCK MODE (`npm run dev` == `vite`, no
 * VITE_CHAT_MODE) — no control plane, no Modal, no credentials, no prod/footgun
 * risk. This matches the scenario doc's "auth/events mocked" preconditions and
 * keeps the suite deterministic. To exercise the live stack instead, run the UI
 * manually via `npm run dev:local -- --real`; that is not what these specs use.
 *
 * E2E specs live in ./e2e and use Playwright's own runner — kept out of the
 * vitest globs (src/ **) so the two runners never collide.
 */
export default defineConfig({
	testDir: "./e2e",
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 2 : 0,
	reporter: process.env.CI ? "github" : "list",
	// The mock dev server compiles each route on first hit; under parallel
	// workers that first paint can exceed the 5s default. Give assertions room.
	expect: { timeout: 10_000 },
	use: {
		baseURL: "http://localhost:5174",
		trace: "on-first-retry",
	},
	projects: [
		{ name: "chromium", use: { ...devices["Desktop Chrome"] } },
	],
	webServer: {
		command: "npm run dev",
		url: "http://localhost:5174",
		reuseExistingServer: !process.env.CI,
		timeout: 120_000,
	},
});
