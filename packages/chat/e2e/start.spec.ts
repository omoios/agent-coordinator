import { expect, test } from "@playwright/test";
import { waitForHydration } from "./hydration.js";

/**
 * Flow: Start a task ("/start") — the structured task-launch surface (mock mode).
 *
 * The app is SSR'd by Void, so render assertions pass on the SSR HTML before
 * hydration; interactions must wait for hydration (see hydration.ts) or the
 * click/type lands before React's handlers are wired.
 */
test.describe("start task (mock mode)", () => {
	test.beforeEach(async ({ page }) => {
		await page.goto("/start");
	});

	test("renders the launch form with Start gated and options", async ({
		page,
	}) => {
		await expect(
			page.getByRole("heading", { name: /what should the agent do/i }),
		).toBeVisible();
		await expect(page.getByRole("textbox").first()).toBeVisible();
		// Start is gated on an empty task
		await expect(page.getByRole("button", { name: "Start task" })).toBeDisabled();
		// a suggested-task chip is offered
		await expect(
			page.getByRole("button", { name: "Fix failed CI" }),
		).toBeVisible();
		// repo / env / mode selectors
		await expect(page.getByRole("combobox")).toHaveCount(3);
	});

	test("surfaces recent runs", async ({ page }) => {
		await expect(page.getByText("Fix checkout tests")).toBeVisible();
	});

	test("typing a task enables Start", async ({ page }) => {
		await waitForHydration(page);
		const task = page.getByRole("textbox").first();
		const start = page.getByRole("button", { name: "Start task" });
		await expect(start).toBeDisabled();
		await task.fill("Fix the failing build");
		await expect(task).toHaveValue("Fix the failing build");
		await expect(start).toBeEnabled();
	});
});
