import { expect, test } from "@playwright/test";
import { waitForHydration } from "./hydration.js";

/**
 * Flow: Run History ("/runs") list + run-detail drawer + Draft PR review route.
 *
 * Render assertions pass on the SSR HTML; the row-click that opens the detail
 * Sheet needs hydration first (see hydration.ts).
 */
test.describe("run history (mock mode)", () => {
	test.beforeEach(async ({ page }) => {
		await page.goto("/runs");
	});

	test("lists demo runs with filter controls", async ({ page }) => {
		await expect(
			page.getByRole("heading", { name: "Run History" }),
		).toBeVisible();
		// Radix Select filter triggers (repo / status / actor / date)
		await expect(page.getByRole("combobox").first()).toBeVisible();
		await expect(
			page.getByRole("row", { name: /Fix checkout tests/ }),
		).toBeVisible();
		await expect(page.getByText("$1.42")).toBeVisible();
	});

	test("opens a run detail drawer", async ({ page }) => {
		await waitForHydration(page);
		await page.getByRole("row", { name: /Fix checkout tests/ }).click();
		await expect(
			page.getByRole("heading", { name: "Run #1024" }),
		).toBeVisible();
		await expect(page.getByRole("button", { name: "diff.patch" })).toBeVisible();
	});
});

test.describe("draft PR review (mock mode)", () => {
	test("surfaces the review decision actions", async ({ page }) => {
		await page.goto("/runs/1024/review");
		await expect(
			page.getByRole("heading", { name: /draft pr review/i }),
		).toBeVisible();
		for (const name of [
			"Approve Draft PR",
			"Request Changes",
			"Discard",
			"Rerun Tests",
		]) {
			await expect(page.getByRole("button", { name })).toBeVisible();
		}
	});
});
