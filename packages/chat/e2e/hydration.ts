import type { Page } from "@playwright/test";

/**
 * Wait until React has hydrated before interacting.
 *
 * The app is server-rendered by Void: the SSR HTML paints immediately, so
 * heading/content visibility assertions pass right away — but the client bundle
 * must load and hydrate before React's onClick/onChange handlers are wired.
 * Clicking or typing before hydration is a silent no-op: the trusted event
 * fires and bubbles, but the target has no React fiber yet, so no handler runs.
 * (This is the real cause of what looked like a "Playwright trusted-event"
 * problem.) We gate on hydration by waiting for any interactive element to carry
 * a React fiber key.
 */
export async function waitForHydration(page: Page): Promise<void> {
	await page.waitForFunction(
		() => {
			const els = document.querySelectorAll(
				"button, a, input, textarea, [role=button]",
			);
			for (const el of els) {
				if (Object.keys(el).some((k) => k.startsWith("__react"))) return true;
			}
			return false;
		},
		undefined,
		{ timeout: 15000 },
	);
}
