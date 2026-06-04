import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// Generated specs run COLD (fresh context) — the whole point of the kit. The app
// under test must already be serving at BASE_URL (the kit captures and runs
// against it; it does not start your app). Warm state is externalized via
// .auth/state.json when present (produced by a real auth.setup.ts), never a
// replayed cookie blob.
const baseURL = process.env.BASE_URL ?? "http://localhost:5174";
const storageState = existsSync(".auth/state.json")
	? ".auth/state.json"
	: undefined;

export default defineConfig({
	testDir: "./tests",
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 2 : 0,
	workers: process.env.CI ? "50%" : undefined,
	reporter: process.env.CI ? "github" : "list",
	timeout: 30_000,
	// generous so a cold-compiled route's first paint doesn't read as a failure
	expect: { timeout: 10_000 },
	use: {
		baseURL,
		storageState,
		trace: "on-first-retry",
		video: "retain-on-failure",
		screenshot: "only-on-failure",
	},
	projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
