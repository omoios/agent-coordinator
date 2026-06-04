import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

// Resolve identically to the app (vite.config.ts): the `@` alias and a single
// pinned React instance. assistant-adapter (a sibling workspace package) ships
// its own React copy; without the alias + dedupe a second instance loads across
// the symlink boundary → "Invalid hook call" when rendering real components.
const reactPath = fileURLToPath(new URL("./node_modules/react", import.meta.url));
const reactDomPath = fileURLToPath(
	new URL("./node_modules/react-dom", import.meta.url),
);

export default defineConfig({
	resolve: {
		alias: {
			"@": fileURLToPath(new URL("./src", import.meta.url)),
			react: reactPath,
			"react-dom": reactDomPath,
		},
		dedupe: ["react", "react-dom"],
	},
	test: {
		projects: [
			{
				// Fast unit + component tests in happy-dom (no real browser).
				// The default `npm test` runs only this project for quick feedback.
				resolve: {
					alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
					dedupe: ["react", "react-dom"],
				},
				test: {
					name: "unit",
					environment: "happy-dom",
					setupFiles: ["./src/test-setup.ts"],
					include: ["src/**/*.test.{ts,tsx}"],
					exclude: ["src/**/*.browser.test.{ts,tsx}"],
					globals: true,
				},
			},
			{
				// Real-browser component + visual-regression tests via Playwright
				// chromium. Run with `npm run test:browser`. `*.browser.test.tsx`.
				plugins: [react(), tailwindcss()],
				resolve: {
					alias: {
						"@": fileURLToPath(new URL("./src", import.meta.url)),
						react: reactPath,
						"react-dom": reactDomPath,
					},
					dedupe: ["react", "react-dom"],
				},
				test: {
					name: "browser",
					include: ["src/**/*.browser.test.{ts,tsx}"],
					setupFiles: ["./src/browser-setup.ts"],
					globals: true,
					browser: {
						enabled: true,
						provider: playwright(),
						headless: true,
						// Keep __screenshots__ to committed baselines only. Visual
						// diff/actual images still land in .vitest-attachments/ on a
						// toMatchScreenshot mismatch.
						screenshotFailures: false,
						instances: [
							{
								browser: "chromium",
								viewport: { width: 1280, height: 720 },
							},
						],
						expect: {
							toMatchScreenshot: {
								comparatorName: "pixelmatch",
								comparatorOptions: {
									// 0-1 per-channel color tolerance
									threshold: 0.2,
									// up to 2% of pixels may differ (ratio scales with size)
									allowedMismatchedPixelRatio: 0.02,
								},
							},
						},
					},
				},
			},
		],
	},
});
