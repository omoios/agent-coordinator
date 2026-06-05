# no-error-boundaries — Zero error boundaries in entire app

[Parent: 2026 no-error-boundaries](../gaps-and-issues.md#🔴-2026-no-error-boundaries--zero-error-boundaries-in-entire-app)

## Current State

Not a single `<ErrorBoundary>` exists anywhere in the React app. A crash in any component — store returning unexpected data, a tool card hitting an undefined property, `useParams` receiving wrong types — unmounts the full React tree to a white screen.

### Search Confirmation

```bash
# grep for ErrorBoundary across the entire repo — only hit is this gap doc itself
grep -r "ErrorBoundary\|error-boundary" . --include="*.{ts,tsx,js,jsx}" \
  | grep -v "node_modules" | grep -v "docs/gaps-and-issues"
# → Zero results
```

### Known Error Handling (message-level only, not render-crash)

`packages/chat/src/components/thread.tsx:297-304` has a `MessageError` component:
```tsx
function MessageError(): ReactNode {
  return (
    <MessagePrimitive.Error>
      <ErrorPrimitive.Root className="mt-2 rounded-md border border-destructive bg-destructive/10 p-3 text-destructive text-sm dark:bg-destructive/5 dark:text-red-200">
        <ErrorPrimitive.Message className="line-clamp-2" />
      </ErrorPrimitive.Root>
    </MessagePrimitive.Error>
  );
}
```
This uses assistant-ui's `ErrorPrimitive` (line 20 import), which handles **assistant message errors** — e.g., streaming API returned an error, provider rejected the request. It does **not** catch React render crashes. A crash inside `ToolFallback` (line 276) or any `TextPart` / `ReasoningPart` bubbles up uncaught.

### Three Boundary Gaps

| Location | File:Line | Risk |
|----------|-----------|------|
| `<AssistantRuntimeProvider>` | `packages/chat/pages/index.tsx:20` | Crash in the chat runtime (runtime hooks, tool UI registrations, thread state) → white screen |
| Entire app tree | `packages/chat/pages/layout.tsx:128-144` | Crash in cross-tab sync, event client init, theme provider, or any child page → white screen |
| `<RouterProvider>` | `packages/web/src/main.tsx:12` | Crash resolving routes, loading route components, or in route tree → white screen |

## Library Decision: `react-error-boundary`

**React 19 compatibility**: Yes. `react-error-boundary` v5.x works with React 19 (peer dependency `>=18`). React's error boundary API remains class-based in 19 — no hooks-based alternative exists. `react-error-boundary` wraps the class API in a clean function-component interface with TypeScript generics.

**Install** (both packages):
```bash
npm install react-error-boundary  # packages/chat && packages/web
```

**Note on React `StrictMode`**: `<React.StrictMode>` double-invokes render functions in dev, which can cause error boundaries to fire twice during development. The boundary catches correctly either way; this is dev-only behavior.

## Boundary 1: Wrap `<AssistantRuntimeProvider>` (Chat Index Page)

**File**: `packages/chat/pages/index.tsx`

**Target**: Lines 19-29, the `<AssistantRuntimeProvider runtime={runtime}>` subtree.

**Why**: The runtime initializes hooks, registers tool UIs via `<ToolUIRegistry />`, and drives the entire thread. A crash here (e.g., runtime socket error propagating to render, tool registry finding an undefined component) would blank the chat area.

**Insert**:
```tsx
import { ErrorBoundary } from "react-error-boundary";
import { Button } from "../src/components/ui/button.js";  // already imported

// Add a fallback component near the bottom or inline:
function ChatErrorFallback({ error, resetErrorBoundary }: { error: Error; resetErrorBoundary: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8">
      <p className="text-destructive text-sm">Chat session encountered an error</p>
      <pre className="max-w-md truncate rounded bg-muted p-2 text-xs text-muted-foreground">
        {error.message}
      </pre>
      <Button variant="outline" size="sm" onClick={resetErrorBoundary}>
        Retry
      </Button>
    </div>
  );
}

// Wrap the return value of ChatApp():
function ChatApp() {
  const runtime = useChatRuntime();

  return (
    <ErrorBoundary FallbackComponent={ChatErrorFallback}>
      <AssistantRuntimeProvider runtime={runtime}>
        <ToolUIRegistry />
        <div className="flex h-full flex-col">
          <div className="min-h-0 flex-1">
            <Thread />
          </div>
        </div>
      </AssistantRuntimeProvider>
    </ErrorBoundary>
  );
}
```

**Success Criteria**:
- [ ] If the runtime throws during render, the fallback UI appears instead of a white screen
- [ ] "Retry" button re-mounts the `<AssistantRuntimeProvider>` (calls `resetErrorBoundary`)
- [ ] Fallback is visually contained within the chat area (does not break AppShell chrome)
- [ ] Normal operation is unaffected — boundary is transparent when no error occurs

## Boundary 2: Wrap Entire App (Chat Layout)

**File**: `packages/chat/pages/layout.tsx`

**Target**: Wrap the `return` block (lines 128-144) — the entire tree including `<MotionConfig>`, `<ThemeProvider>`, `<TooltipProvider>`, and all children.

**Why**: If the cross-tab sync `useEffect` (line 17-20) or event client `useEffect` (line 22-126) causes a render-time crash, or if any child page throws during render, the entire app becomes a white screen. An outermost boundary ensures the layout shell stays visible with a fallback message and retry option.

**Insert**:
```tsx
import { ErrorBoundary } from "react-error-boundary";

// Add near the bottom (before or after RootLayout — inline at module level):
function RootErrorFallback({ error, resetErrorBoundary }: { error: Error; resetErrorBoundary: () => void }) {
  return (
    <div className="flex h-screen w-screen flex-col items-center justify-center gap-4 bg-background p-8">
      <h1 className="text-xl font-semibold text-foreground">Something went wrong</h1>
      <p className="max-w-md text-center text-sm text-muted-foreground">
        The application encountered an unrecoverable error.
      </p>
      <pre className="max-w-lg truncate rounded bg-muted p-2 text-xs text-muted-foreground">
        {error.message}
      </pre>
      <Button variant="outline" size="sm" onClick={resetErrorBoundary}>
        Reload
      </Button>
    </div>
  );
}

// Wrap the return:
return (
  <ErrorBoundary FallbackComponent={RootErrorFallback}>
    <MotionConfig
      reducedMotion="user"
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
    >
      <ThemeProvider
        attribute="class"
        defaultTheme="dark"
        disableTransitionOnChange
      >
        <TooltipProvider>
          {children}
          <Toaster />
        </TooltipProvider>
      </ThemeProvider>
    </MotionConfig>
  </ErrorBoundary>
);
```

**Note on reset**: Since this wraps the entire tree, `resetErrorBoundary` should reload the page (not re-mount, because root state is lost). Replace the Retry button's `onClick` with `() => window.location.reload()` or keep `resetErrorBoundary` and let React re-mount the children from scratch. The `RootErrorFallback` above uses "Reload" + reload for clarity.

**Success Criteria**:
- [ ] Any uncaught render error anywhere in the app shows the root fallback UI (not a white screen)
- [ ] Fallback is styled consistently with the app theme (uses `bg-background`, `text-foreground`, etc.)
- [ ] "Reload" button triggers `window.location.reload()`
- [ ] Error message is displayed (truncated for safety) to aid debugging

## Boundary 3: Wrap `<RouterProvider>` (Web SPA)

**File**: `packages/web/src/main.tsx`

**Target**: Lines 10-13, the `<RouterProvider router={router} />` render call.

**Why**: `@tanstack/react-router`'s `<RouterProvider>` resolves route tree and lazy-loads route components. A crash in route configuration, a lazy import failing, or a child component throwing during render would kill the entire web SPA.

**Insert**:
```tsx
import React from "react";
import ReactDOM from "react-dom/client";
import { ErrorBoundary } from "react-error-boundary";
import { RouterProvider } from "@tanstack/react-router";
import { router } from "./router.js";
import "./styles.css";

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("missing #root element");

function RouterErrorFallback({ error, resetErrorBoundary }: { error: Error; resetErrorBoundary: () => void }) {
  return (
    <div className="flex h-screen w-screen flex-col items-center justify-center gap-4 bg-background p-8">
      <h1 className="text-xl font-semibold text-foreground">Page Error</h1>
      <p className="max-w-md text-center text-sm text-muted-foreground">
        This page could not be loaded.
      </p>
      <pre className="max-w-lg truncate rounded bg-muted p-2 text-xs text-muted-foreground">
        {error.message}
      </pre>
      <button
        className="rounded bg-primary px-4 py-2 text-sm text-primary-foreground hover:bg-primary/90"
        onClick={() => window.location.reload()}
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
```

**Success Criteria**:
- [ ] Route-level crash (broken lazy import, route component throw) shows fallback UI, not white screen
- [ ] Fallback is styled with Tailwind classes (consistent with the app's `styles.css`)
- [ ] "Reload" button triggers `window.location.reload()`

## Implementation Checklist

| # | Step | File(s) | Details |
|---|------|---------|---------|
| 1 | Install dependency | `packages/chat/`, `packages/web/` | `npm install react-error-boundary` in both |
| 2 | Add Boundary 1 | `packages/chat/pages/index.tsx` | Wrap `<AssistantRuntimeProvider>` — ~20 lines added |
| 3 | Add Boundary 2 | `packages/chat/pages/layout.tsx` | Wrap root return — ~20 lines added |
| 4 | Add Boundary 3 | `packages/web/src/main.tsx` | Wrap `<RouterProvider>` — ~25 lines added |
| 5 | Verify bundle | Both packages | `npm run build` succeeds, no type errors |
| 6 | Test boundaries | Manual | Force a throw in each wrapped subtree, confirm fallback renders |

## Total Change

- **2 `package.json` edits** (add `react-error-boundary` dependency)
- **3 file edits** (import + wrap + fallback components)
- **~65 lines of new code** across all files
- **No breaking changes** — boundaries are invisible when no error occurs
