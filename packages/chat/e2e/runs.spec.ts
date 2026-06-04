import { expect, test } from "@playwright/test";

/**
 * Flow: Run History ("/runs") list + Draft PR review route (mock mode).
 *
 * The run-detail Sheet opens on a row click; that trusted-click interaction is
 * marked `test.fixme` for the same @playwright/test reason documented in
 * start.spec.ts. The list, filters, and the dedicated review route are all
 * render-level and verified normally.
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

	test.fixme("opens a run detail drawer", async ({ page }) => {
		await page.getByRole("cell", { name: "Fix checkout tests" }).click();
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
