import { useTheme } from "next-themes";

/**
 * Pierre (@pierre/diffs) theme options derived from the app's current theme.
 *
 * `@pierre/diffs` defaults to a light-ish theme that clashes with our dark
 * surface. We pin a dark/light pair and select via `themeType`, driven by
 * next-themes' resolved theme — so the diff/code blocks always match the app,
 * and a future light/dark toggle (which flips next-themes) moves them in
 * lockstep with the rest of the UI.
 */
const PIERRE_THEME = { dark: "pierre-dark", light: "pierre-light" } as const;

export interface PierreThemeOptions {
  theme: typeof PIERRE_THEME;
  themeType: "dark" | "light";
}

export function usePierreTheme(): PierreThemeOptions {
  const { resolvedTheme } = useTheme();
  return {
    theme: PIERRE_THEME,
    // Default to dark until next-themes resolves (the app boots dark).
    themeType: resolvedTheme === "light" ? "light" : "dark",
  };
}
