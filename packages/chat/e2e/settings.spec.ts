import { expect, test } from "@playwright/test";
import { waitForHydration } from "./hydration.js";

/**
 * Flow: Settings — Secrets and Models (mock mode).
 *
 * Render assertions pass on the SSR HTML; the "Add secret" click that opens the
 * create Sheet needs hydration first (see hydration.ts).
 */
test.describe("settings: secrets (mock mode)", () => {
	test("lists demo secrets with an add action", async ({ page }) => {
		await page.goto("/settings/secrets");
		await expect(page.getByRole("heading", { name: "Secrets" })).toBeVisible();
		await expect(page.getByText("DATABASE_URL")).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Add secret", exact: true }),
		).toBeVisible();
	});

	test("opens the add-secret sheet", async ({ page }) => {
		await page.goto("/settings/secrets");
		await waitForHydration(page);
		await page.getByRole("button", { name: "Add secret", exact: true }).click();
		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();
		await expect(dialog.getByPlaceholder(/OPENAI_API_KEY/)).toBeVisible();
	});
});

test.describe("settings: models (mock mode)", () => {
	test("surfaces provider-key and default-model controls", async ({ page }) => {
		await page.goto("/settings/models");
		await expect(
			page.getByRole("heading", { name: /models and providers/i }),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Add provider key" }),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Save defaults" }),
		).toBeVisible();
	});
});
