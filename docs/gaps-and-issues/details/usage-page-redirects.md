# usage-page-redirects — Usage & Billing page redirects home by default

[Parent: 2026 usage-page-redirects](../gaps-and-issues.md#🔴-2026-usage-page-redirects--usage--billing-page-redirects-home-by-default)

## Current State

When a user navigates to `/settings/usage`, the page calls `window.location.replace("/")`
and redirects to home. This happens because `isBillingEnabled()` defaults to `false`,
and the redirect guard at the top of the component fires before any render happens.
The nav entry is also hidden. The page is unreachable without setting `VITE_BILLING_ENABLED=1`.

## Trace: Chain of Failure

```
User navigates to /settings/usage
  → usage.tsx mounts
  → isBillingEnabled() returns false  (config.ts:103-105)
  → useEffect fires (usage.tsx:23-29)
  → !billingEnabled → window.location.replace("/") → REDIRECT
  → Page never renders
  → fetchUsage() never called
  → DEMO_USAGE display logic never evaluated
  → Component returns null anyway (usage.tsx:71)
```

### Layer 1: `config.ts` — `isBillingEnabled()` (lines 103-105)

```ts
export function isBillingEnabled(): boolean {
  return import.meta.env.VITE_BILLING_ENABLED === "1";
}
```

Hard gate. Returns `true` only when `VITE_BILLING_ENABLED=1` is set. Used by **both**
the nav entry AND the usage page redirect. No awareness of mock vs real mode.

### Layer 2: `app-shell.tsx` — Nav entry condition (lines 92-93)

```tsx
...(isBillingEnabled()
  ? [{ key: "usage" as const, label: "Usage & Billing", href: "/settings/usage", icon: CreditCard }]
  : []),
```

The nav entry is **entirely omitted** when `isBillingEnabled()` is false. No nav link
means the page is undiscoverable — even before the redirect makes it unreachable.

### Layer 3: `usage.tsx` — Redirect effect (lines 23-29)

```tsx
useEffect(() => {
  if (!billingEnabled) {
    window.location.replace("/");
    return;
  }
  fetchUsage();
}, [billingEnabled, fetchUsage]);
```

**This is the redirect trigger.** The `useEffect` runs on mount with `billingEnabled=false`,
and the `replace("/")` fires before the component can render anything. Note that
`fetchUsage()` is called **after** the billing gate — the intent was to gate usage API
calls, but the redirect is too aggressive for mock mode.

### Layer 4: `usage.tsx` — Render guard (line 71)

```tsx
if (!billingEnabled) return null;
```

Even if the redirect were removed, the component returns `null` when billing is disabled,
so nothing renders. This is the second gate.

### Layer 5: `usage.tsx` — Display memo already handles mock (lines 31-37)

```tsx
const display = useMemo(() => {
  const isReal = import.meta.env.VITE_CHAT_MODE === "real";
  if (!isReal) return DEMO_USAGE;
  // ... real mode processing ...
}, [summary]);
```

**This part already works correctly.** The display logic checks `VITE_CHAT_MODE` directly
(not the billing flag), and in mock mode returns `DEMO_USAGE`. This code never runs
because the redirect fires first — but if the redirect were removed, DEMO_USAGE would
render correctly.

### Layer 6: `usage-store.ts` — `fetchUsage()` (lines 30-34)

```ts
async fetchUsage() {
  if (!isRealMode()) {
    set({ summary: null, loading: false, error: null });
    return;
  }
  // ... real mode SDK call ...
}
```

The store already handles mock mode correctly — it sets `summary: null` and returns
without making any API call. **No change needed here.**

### Layer 7: `demo-data.ts` — `DEMO_USAGE` shape (lines 201-221)

```ts
export const DEMO_USAGE = {
  month: "Current month",
  totals: [
    { label: "Agent runs", value: "128" },
    { label: "Sandbox runtime", value: "41h 12m" },
    { label: "Estimated model spend", value: "$214.38" },
    { label: "Platform spend", value: "$38.90" },
    { label: "Artifact storage", value: "2.4 GB" },
  ],
  byRepo: [
    { name: "background-agent-ui", spend: "$92.14", runs: 52 },
    // ...
  ],
  byKey: [
    { name: "CI Repair Bot", spend: "$120.52", runs: 73 },
    // ...
  ],
};
```

Shape matches what the display memo expects for mock mode. **No change needed.**

## Root Cause

The usage page conflates **two distinct concerns**:
1. **Billing feature flag** (`isBillingEnabled`) — should gate whether real API calls
   are made and whether the page is reachable in production
2. **Mock/demo display** — should always show DEMO_USAGE in mock/demo mode regardless
   of the billing flag

The redirect currently treats all billing-disabled states the same, ignoring whether
the app is running in mock mode where backend billing infrastructure doesn't exist.

## What Needs to Change

### Core Fix: `usage.tsx`

The redirect effect must distinguish mock from real mode:

**Before (lines 23-29):**
```tsx
useEffect(() => {
  if (!billingEnabled) {
    window.location.replace("/");
    return;
  }
  fetchUsage();
}, [billingEnabled, fetchUsage]);
```

**After:**
```tsx
useEffect(() => {
  const isReal = import.meta.env.VITE_CHAT_MODE === "real";
  // In mock/demo mode, skip redirect and fetch — always show DEMO_USAGE
  if (!isReal) return;
  // In real mode, gate behind billing flag
  if (!billingEnabled) {
    window.location.replace("/");
    return;
  }
  fetchUsage();
}, [billingEnabled, fetchUsage]);
```

The render guard must also allow mock mode through:

**Before (line 71):**
```tsx
if (!billingEnabled) return null;
```

**After:**
```tsx
const isReal = import.meta.env.VITE_CHAT_MODE === "real";
if (!billingEnabled && isReal) return null;
```

### Optional: Nav Entry — `app-shell.tsx`

The nav entry should also be visible in mock mode so the page is discoverable:

**Before (lines 92-93):**
```tsx
...(isBillingEnabled()
  ? [{ key: "usage", label: "Usage & Billing", href: "/settings/usage", icon: CreditCard }]
  : []),
```

**After:**
```tsx
// In mock mode, always show usage nav for demo. In real mode, gate behind billing flag.
...(isBillingEnabled() || import.meta.env.VITE_CHAT_MODE !== "real"
  ? [{ key: "usage", label: "Usage & Billing", href: "/settings/usage", icon: CreditCard }]
  : []),
```

Note: This imports `VITE_CHAT_MODE` from env, which is already available at module scope.
Alternatively, import `getChatMode()` from `@/lib/config` for consistency — but that
requires the nav array to be a function call instead of a module-level constant, or the
existing pattern of reading `import.meta.env` directly at module scope (which works).

## Complete File: `packages/chat/pages/settings/usage.tsx` (after fix)

Key changes highlighted:

### Change 1: Redirect useEffect — gate only real mode (lines 23-29)

```
import { useEffect, useMemo } from "react";
import { AppShell, PageBody } from "@/components/app-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { isBillingEnabled } from "@/lib/config";
import { DEMO_USAGE } from "@/lib/demo-data";
import { useUsageStore } from "@/store/usage-store";

export default function UsagePage() {
  const billingEnabled = isBillingEnabled();
  const { summary, fetchUsage } = useUsageStore();

  useEffect(() => {
    const isReal = import.meta.env.VITE_CHAT_MODE === "real";
    // Mock/demo mode: always show DEMO_USAGE, no redirect, no API call
    if (!isReal) return;
    // Real mode: gate behind billing flag
    if (!billingEnabled) {
      window.location.replace("/");
      return;
    }
    fetchUsage();
  }, [billingEnabled, fetchUsage]);
```

### Change 2: Render guard — allow mock mode through (line 71)

```
  // ... display memo unchanged ...

  const isReal = import.meta.env.VITE_CHAT_MODE === "real";
  if (!billingEnabled && isReal) return null;
```

### Change 3: Nav entry — `app-shell.tsx` (lines 92-93)

```
  ...(isBillingEnabled() || import.meta.env.VITE_CHAT_MODE !== "real"
    ? [{ key: "usage" as const, label: "Usage & Billing", href: "/settings/usage", icon: CreditCard }]
    : []),
```

## Detailed Change Table

| File | Line(s) | Change | Type |
|------|---------|--------|------|
| `packages/chat/pages/settings/usage.tsx` | 23-29 | Add `isReal` check before redirect/fetch in useEffect | Required |
| `packages/chat/pages/settings/usage.tsx` | 71 | Change `if (!billingEnabled) return null` to `if (!billingEnabled && isReal) return null` | Required |
| `packages/chat/src/components/app-shell.tsx` | 92-93 | Show nav entry when `VITE_CHAT_MODE !== "real"` even without billing flag | Optional (recommended) |

## Files That Need NO Changes

| File | Reason |
|------|--------|
| `packages/chat/src/store/usage-store.ts` | `fetchUsage()` already no-ops in mock mode (lines 31-33) |
| `packages/chat/src/lib/config.ts` | `isBillingEnabled()` is correct as-is — the problem is where/how it's used |
| `packages/chat/src/lib/demo-data.ts` | `DEMO_USAGE` shape is correct and complete |

## Behavior Matrix (After Fix)

| Mode | Billing Flag | Nav Entry | Page Access | Data Shown |
|------|-------------|-----------|-------------|------------|
| **mock** (default) | off | ✅ visible | ✅ accessible | DEMO_USAGE |
| **mock** | on (`VITE_BILLING_ENABLED=1`) | ✅ visible | ✅ accessible | DEMO_USAGE |
| **demo** (`VITE_DEMO_MODE=true`) | off | ✅ visible | ✅ accessible | DEMO_USAGE |
| **demo** | on | ✅ visible | ✅ accessible | DEMO_USAGE |
| **real** | off | ❌ hidden | ❌ redirects to `/` | — |
| **real** | on (`VITE_BILLING_ENABLED=1`) | ✅ visible | ✅ accessible | Real API data |
| **real** | on | ✅ visible | ✅ accessible | Real API data |

## Verification Steps

1. **Default dev mode** (`npm run dev` — mock mode):
   - Navigate manually to `http://localhost:5174/settings/usage`
   - ✅ Page shows DEMO_USAGE data (128 runs, $214.38 spend, etc.)
   - ✅ "Usage & Billing" nav entry visible in sidebar
   - ✅ No redirect to home

2. **Real mode without billing** (`VITE_CHAT_MODE=real npm run dev`):
   - Navigate to `/settings/usage`
   - ✅ Redirects to home (current behavior preserved — billing not launched in real)
   - ✅ No nav entry in sidebar

3. **Real mode with billing** (`VITE_CHAT_MODE=real VITE_BILLING_ENABLED=1 npm run dev`):
   - Requires `VITE_API_KEY` and a working API backend
   - ✅ Calls `client.usage.summary()` and renders real data
   - ✅ Nav entry visible
   - ✅ No redirect

4. **Regression: other settings pages unaffected**:
   - `/settings/secrets` — unchanged
   - `/settings/api-keys` — unchanged
   - `/settings/models` — unchanged
   - `/settings/org` — unchanged

## Success Criteria

- [ ] Mock mode shows DEMO_USAGE on `/settings/usage` without `VITE_BILLING_ENABLED=1`
- [ ] Real mode without billing flag still redirects home (production-safe)
- [ ] Real mode with billing flag fetches and displays real usage data
- [ ] "Usage & Billing" nav entry visible in mock/demo mode (if optional change applied)
- [ ] Nav entry still hidden in real mode without billing flag
- [ ] No regression for other settings pages

