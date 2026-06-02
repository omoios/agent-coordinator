# `@agent-coordinator/chat` — Configuration & Library Diagnostic

> Generated for sharing with an external agent to diagnose a client-side
> **"Invalid hook call" originating in the radix `<Tooltip>` component**, which
> blanks the page when the chat runtime mounts. Stack: Void (Vite plugin +
> Cloudflare Workers) + React 19 + Tailwind v4 + assistant-ui + shadcn/ui.

## Symptom (the thing to diagnose)

- The page renders an SSR placeholder, then on client mount throws:
  `Invalid hook call. Hooks can only be called inside of the body of a function component.`
  React reports: **"An error occurred in the `<Tooltip>` component."**
- Result: `#app` stays at the placeholder (`hasComposer: false`) — blank page.
- **It worked before** the full shadcn registry was installed. The radix
  `<Tooltip>` rendered fine in the composer at first. It broke after
  `npx shadcn@latest add --all` pulled in the unified **`radix-ui`** meta-package
  (1.4.3), `@base-ui/react` (1.5.0), and ~50 component files.
- **Already ruled out:** duplicate top-level `react` (single 19.2.6, deduped);
  `resolve.dedupe: ["react","react-dom"]` and hard `resolve.alias` of
  `react`/`react-dom` to this package's copy did **not** fix it.
- **Leading hypothesis:** duplicate radix internals — the granular
  `@radix-ui/react-tooltip` / `@radix-ui/react-slot` used by the hand-authored
  `ui/tooltip.tsx` + `ui/button.tsx` vs the unified `radix-ui` used by the 56
  shadcn components — yielding two copies of radix's shared context/hook
  packages and a mismatched dispatcher when the Tooltip mounts.

## Mode / SSR context

- Void Pages mode does **full SSR + automatic hydration**; there is no per-page
  SSR opt-out for regular pages (only islands / static prerender).
- The chat runtime is **client-gated** in `pages/index.tsx` (mount after
  hydration) because the assistant-ui external-store runtime hangs the Workers
  SSR pass. SSR now emits a placeholder; the hook error happens on client mount.

---

## Vite config — `vite.config.ts`

```ts
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import { voidPlugin } from "void";
import { voidReact } from "@void/react/plugin";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [voidPlugin(), voidReact(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // Force a single React instance (sibling workspace assistant-adapter ships
      // its own react copy across the symlink boundary).
      react: fileURLToPath(new URL("./node_modules/react", import.meta.url)),
      "react-dom": fileURLToPath(new URL("./node_modules/react-dom", import.meta.url)),
    },
    dedupe: ["react", "react-dom"],
  },
  server: { port: 5174, strictPort: true },
});
```

Notes:
- No `optimizeDeps.include`/`exclude` set. Vite's optimizer (observed in dev log)
  pre-bundles: `@assistant-ui/react, @pierre/diffs/react, @radix-ui/react-slot,
  @radix-ui/react-tooltip, @streamdown/math, @streamdown/mermaid,
  class-variance-authority, clsx, lucide-react, streamdown, tailwind-merge,
  zustand, zustand/middleware` (note: granular radix, not the unified `radix-ui`).

## Void config — `void.json`

```json
{
  "target": "cloudflare",
  "inference": { "appType": "spa" },
  "head": {
    "htmlAttrs": { "class": "dark" },
    "link": [
      { "rel": "preconnect", "href": "https://fonts.googleapis.com" },
      { "rel": "preconnect", "href": "https://fonts.gstatic.com", "crossorigin": "" },
      { "rel": "stylesheet", "href": "https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=Libre+Baskerville:wght@400;700&family=Poppins:wght@400;500;600;700&display=swap" }
    ]
  },
  "worker": {
    "compatibility_date": "2025-12-01",
    "compatibility_flags": ["nodejs_compat"]
  }
}
```

Notes:
- `appType: "spa"` but the project uses `pages/` (index + layout) → Void still
  SSRs + hydrates. `nodejs_compat` is required so worker SSR resolves Node
  builtins pulled in transitively by `streamdown → mermaid → debug` (`tty`/`util`).
- `htmlAttrs.class = "dark"` forces dark mode server-side (no flash).

## Pages

### `pages/layout.tsx` (HTML shell — Void owns `<html>`/`<body>`; mount node is `#app`)
```tsx
import type { ReactNode } from "react";
import "../src/styles.css";

export default function RootLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
```

### `pages/index.tsx` (client-gated runtime)
```tsx
import { useCallback, useEffect, useState } from "react";
import { AssistantRuntimeProvider } from "@assistant-ui/react";
import { Thread } from "../src/components/thread.js";
import { Button } from "../src/components/ui/button.js";
import { useChatRuntime } from "../src/lib/chat-runtime-store.js";
import { getDemoMode } from "../src/lib/config.js";
import { useChatStore } from "../src/store/chat-store.js";

function ChatApp() {
  const isDemo = getDemoMode();
  const runtime = useChatRuntime();            // assistant-ui useExternalStoreRuntime
  const handleReset = useCallback(() => {
    useChatStore.getState().resetThread();
    useChatStore.getState().setRunning(false);
  }, []);
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <div className="flex h-full flex-col">
        {isDemo && (/* Reset demo bar */ <Button variant="outline" size="sm" onClick={handleReset}>Reset demo</Button>)}
        <div className="min-h-0 flex-1"><Thread /></div>
      </div>
    </AssistantRuntimeProvider>
  );
}

function ChatPage() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return <div className="h-full bg-background" aria-hidden="true" />;
  return <ChatApp />;
}
export default ChatPage;
```

- `src/components/thread.tsx` (assistant-ui shell) renders `TooltipIconButton`
  (the failing radix `<Tooltip>`), `ActionBarPrimitive`, `BranchPickerPrimitive`,
  `ComposerPrimitive`, and a custom `MessageRenderer` (streamdown prose +
  `@pierre/diffs` code + 16 tool cards).
- `src/components/ui/tooltip.tsx` → `import * as TooltipPrimitive from "@radix-ui/react-tooltip"`.
- `src/components/ui/button.tsx` → `import { Slot } from "@radix-ui/react-slot"`.
- The 56 generated `src/components/ui/*.tsx` shadcn components → `import { X } from "radix-ui"` (unified).

## Settings

### `tsconfig.json`
```json
{
  "compilerOptions": {
    "target": "ES2022", "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "module": "ESNext", "moduleResolution": "Bundler", "jsx": "react-jsx",
    "strict": true, "noUnusedLocals": true, "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true, "skipLibCheck": true,
    "esModuleInterop": true, "allowImportingTsExtensions": true,
    "resolveJsonModule": true, "isolatedModules": true,
    "useDefineForClassFields": true, "verbatimModuleSyntax": true,
    "noEmit": true, "types": ["vite/client"],
    "baseUrl": ".", "paths": { "@/*": ["./src/*"] }
  },
  "include": ["src", "pages"]
}
```

### `components.json` (shadcn)
```json
{
  "$schema": "https://ui.shadcn.com/schema.json",
  "style": "new-york", "rsc": false, "tsx": true,
  "tailwind": { "config": "", "css": "src/styles.css", "baseColor": "neutral", "cssVariables": true, "prefix": "" },
  "iconLibrary": "lucide",
  "aliases": { "components": "@/components", "utils": "@/lib/utils", "ui": "@/components/ui", "lib": "@/lib", "hooks": "@/hooks" }
}
```

## Libraries (`package.json`)

### Runtime / framework
| Package | Version | Role |
|---------|---------|------|
| `void`, `@void/react`, `@void/md` | 0.9.0 | Vite plugin + Cloudflare SSR/pages + React adapter |
| `react`, `react-dom` | ^19.0.0 (resolved 19.2.6) | single deduped copy (aliased) |
| `@assistant-ui/react` | ^0.12.28 | chat primitives + `useExternalStoreRuntime` |
| `assistant-stream` | ^0.3.13 | assistant-ui streaming |
| `zustand` | ^5.0.14 | chat store (`useChatStore`) |

### Rendering
| Package | Version | Role |
|---------|---------|------|
| `streamdown` | ^2.5.0 | prose markdown (streaming) |
| `@streamdown/math` | ^1.0.2 | KaTeX (static) |
| `@streamdown/mermaid` | ^1.0.2 | mermaid (client-only; drags Node builtins → needs `nodejs_compat`) |
| `@pierre/diffs` | ^1.2.5 | code blocks + diffs (Shiki) |

### UI / shadcn (note the radix split)
| Package | Version | Role |
|---------|---------|------|
| `radix-ui` | ^1.4.3 | **unified** meta-package — used by the 56 generated `ui/*` components |
| `@radix-ui/react-tooltip` | ^1.2.8 | **granular** — used by `ui/tooltip.tsx` (the failing Tooltip) |
| `@radix-ui/react-slot` | ^1.2.4 | **granular** — used by `ui/button.tsx` |
| `@base-ui/react` | ^1.5.0 | pulled in by `--all` (Base UI; some shadcn variants) |
| `lucide-react` | ^1.17.0 | icons |
| `class-variance-authority` | ^0.7.1, `clsx` ^2.1.1, `tailwind-merge` ^3.6.0 | variants + `cn()` |
| `tw-animate-css` | ^1.4.0 | `animate-in`/`fade-in` utilities |
| `tailwindcss` + `@tailwindcss/vite` | ^4.3.0 | Tailwind v4 |
| `sonner` 2.0.7, `vaul` 1.1.2, `cmdk` 1.1.1, `input-otp` 1.4.2, `next-themes` 0.4.6, `recharts` 3.8.0, `react-day-picker` 10.0.1, `react-hook-form` 7.77.0 + `@hookform/resolvers` 5.4.0, `embla-carousel-react` 8.6.0, `react-resizable-panels` 4.11.2, `date-fns` 4.4.0, `zod` 4.4.3 | shadcn component deps (mostly unused so far) |

### Sibling workspace deps (symlinked — each may carry its own React)
| Package | Note |
|---------|------|
| `@agent-coordinator/assistant-adapter` | `file:../assistant-adapter` — **has its own `node_modules/react`** |
| `@agent-coordinator/sdk` | `file:../sdk` |
| `@agent-coordinator/tool-renderers` | `file:../tool-renderers` |

### Dev / test
`vite` ^8.0.0, `vitest` ^3.1.3, `@testing-library/{react,jest-dom,user-event}`, `happy-dom` ^20.9.0, `typescript` ^5.5.3.

---

## Key questions for the diagnosing agent
1. With Vite + the **unified `radix-ui`** package coexisting with **granular
   `@radix-ui/react-*`**, what's the correct way to guarantee a single copy of
   radix's shared internals (`@radix-ui/react-context`, `react-compose-refs`,
   `react-primitive`, etc.) so the Tooltip's hooks don't see a null dispatcher?
   (e.g. standardize all `ui/*` on `radix-ui`, or `optimizeDeps.include` the
   granular packages, or `resolve.dedupe` the radix internals?)
2. Does `@base-ui/react` being installed interfere with radix's React resolution
   under Vite optimizeDeps?
3. Is the right fix to make `ui/tooltip.tsx` + `ui/button.tsx` import from the
   unified `radix-ui` (matching the 56 generated components), removing the split?
