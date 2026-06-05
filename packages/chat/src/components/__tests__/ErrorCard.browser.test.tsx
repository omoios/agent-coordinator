import { describe, expect, test } from "vitest";
import { render } from "vitest-browser-react";
import { ErrorCard } from "../ErrorCard.js";

/**
 * Real-browser component + visual-regression tests for ErrorCard.
 *
 * Runs under the "browser" vitest project (Playwright chromium) — see
 * vitest.config.ts. Unlike the happy-dom unit tests, these exercise real DOM,
 * real CSS rendering, and real event dispatch, and capture pixel baselines.
 */
describe("ErrorCard (browser)", () => {
	test("renders the message and toggles the stack trace on click", async () => {
		const screen = await render(
			<ErrorCard
				message="Boom: something failed"
				stack={"at foo (a.ts:1)\nat bar (b.ts:2)"}
			/>,
		);

		await expect.element(screen.getByTestId("error-card")).toBeInTheDocument();
		await expect
			.element(screen.getByText("Boom: something failed"))
			.toBeVisible();

		// stack is collapsed until the user opens it
		await expect
			.element(screen.getByTestId("stack-content"))
			.not.toBeInTheDocument();

		const toggle = screen.getByRole("button", { name: /stack trace/i });
		await toggle.click();
		await expect.element(screen.getByTestId("stack-content")).toBeVisible();
		await expect
			.element(screen.getByTestId("stack-content"))
			.toHaveTextContent("at foo (a.ts:1)");

		// clicking again collapses it
		await toggle.click();
		await expect
			.element(screen.getByTestId("stack-content"))
			.not.toBeInTheDocument();
	});

	test("error severity matches its visual baseline", async () => {
		const screen = await render(<ErrorCard message="Build failed: exit code 1" />);
		await expect(screen.getByTestId("error-card")).toMatchScreenshot(
			"error-card-error",
		);
	});

	test("warning severity matches its visual baseline", async () => {
		const screen = await render(
			<ErrorCard
				message="Deprecation: switch to the new API before v2"
				severity="warning"
			/>,
		);
		await expect(screen.getByTestId("error-card")).toMatchScreenshot(
			"error-card-warning",
		);
	});
});
