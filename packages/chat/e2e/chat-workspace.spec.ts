import { expect, test } from "@playwright/test";

/**
 * Flow: Chat Workspace (route "/") — the app's landing surface.
 *
 * Runs in MOCK mode (the default `npm run dev`, no VITE_CHAT_MODE): no control
 * plane, no credentials. The mock runtime echoes the user's turn and streams a
 * canned assistant reply, so these assertions exercise the real, backend-free
 * behaviors of the composer + thread:
 *   - Send is gated on non-empty input.
 *   - Sending dispatches a turn, the assistant replies, and the composer resets.
 *
 * Selectors use the composer's stable aria-labels ("Message input" /
 * "Send message"). The welcome suggestion chips are intentionally NOT asserted:
 * they are randomized (3 of 14, shuffled per mount), so any copy assertion on
 * them would be flaky.
 */
test.describe("chat workspace (mock mode)", () => {
	test.beforeEach(async ({ page }) => {
		await page.goto("/");
	});

	test("composer renders and gates Send on empty input", async ({ page }) => {
		const input = page.getByRole("textbox", { name: "Message input" });
		const send = page.getByRole("button", { name: "Send message" });

		await expect(input).toBeVisible();
		await expect(send).toBeVisible();
		// nothing typed yet → cannot send
		await expect(send).toBeDisabled();

		await input.fill("Explain the repository structure");
		// a non-empty composer enables Send
		await expect(send).toBeEnabled();
	});

	test("sending a message streams a mock reply and resets the composer", async ({
		page,
	}) => {
		const input = page.getByRole("textbox", { name: "Message input" });
		const send = page.getByRole("button", { name: "Send message" });
		const prompt = "Explain the repository structure";

		await input.fill(prompt);
		await send.click();

		// the user's turn is echoed into the thread
		await expect(page.getByText(prompt).first()).toBeVisible();
		// the mock runtime responds (its defining behavior); streamed with delays
		await expect(page.getByText(/mock response/i)).toBeVisible({
			timeout: 15_000,
		});
		// a successful send clears the composer and re-disables Send
		await expect(input).toHaveValue("");
		await expect(send).toBeDisabled();
	});
});
