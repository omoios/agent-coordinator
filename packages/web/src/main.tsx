import React from "react";
import ReactDOM from "react-dom/client";
import { ErrorBoundary, type FallbackProps } from "react-error-boundary";
import { RouterProvider } from "@tanstack/react-router";
import { router } from "./router.js";
import "./styles.css";

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("missing #root element");

/**
 * Top-level fallback shown when a render crash escapes the router tree.
 * Without this boundary an uncaught throw unmounts the whole SPA to a blank
 * page; instead we keep the chrome and offer a reload.
 */
function RouterErrorFallback({ error }: FallbackProps) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className="flex h-screen w-screen flex-col items-center justify-center gap-4 bg-zinc-950 p-8 text-zinc-100">
      <h1 className="text-xl font-semibold">Page error</h1>
      <p className="max-w-md text-center text-sm text-zinc-400">
        This page could not be loaded.
      </p>
      <pre className="max-w-lg truncate rounded bg-zinc-900 p-2 text-xs text-zinc-400">
        {message}
      </pre>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="rounded bg-accent px-4 py-2 text-sm font-medium text-zinc-950"
      >
        Reload
      </button>
    </div>
  );
}

ReactDOM.createRoot(rootEl).render(
  <React.StrictMode>
    <ErrorBoundary FallbackComponent={RouterErrorFallback}>
      <RouterProvider router={router} />
    </ErrorBoundary>
  </React.StrictMode>,
);
