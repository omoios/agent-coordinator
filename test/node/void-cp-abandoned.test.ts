import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Void-for-control-plane abandonment guard (WS6, 2026-06-12).
 *
 * Void is kept for `packages/chat` (SSR SPA, no custom DOs) but ABANDONED for
 * the control plane: Void's generated entry can't re-export the custom Durable
 * Objects (SessionDO, OrgEventsDO) the Worker needs at `wrangler main`, so the
 * entry stays `src/index.ts` and `routes/*` use the additive-mount pattern
 * (`void/handler` files imported into the Hono app). See ADR + MASTER-FIX-PLAN WS6.
 *
 * These guards stop the two ways this regresses:
 *  1. someone re-creates the dead `routes/middleware/*` scaffold, and
 *  2. someone removes the DO class re-export that wrangler bindings require.
 */
const ROOT = resolve(__dirname, "..", "..");

describe("Void abandoned for the control plane (additive-mount only)", () => {
  it("routes/middleware/ holds no dead scaffold", () => {
    const dir = resolve(ROOT, "routes", "middleware");
    if (!existsSync(dir)) return; // deleted entirely — ideal
    const stragglers = readdirSync(dir).filter((f) => f.endsWith(".ts"));
    expect(
      stragglers,
      `routes/middleware/ must stay empty — Void middleware is not wired (entry is src/index.ts). ` +
        `Re-add live middleware to src/index.ts's app.use("*") blocks, not here. Found: ${stragglers.join(", ")}`,
    ).toEqual([]);
  });

  it("src/index.ts re-exports the Durable Object classes wrangler binds", () => {
    // wrangler.jsonc binds SESSION_DO/ORG_EVENTS by class_name; the Worker entry
    // MUST export those classes or the deploy fails. Load-bearing invariant.
    const entry = readFileSync(resolve(ROOT, "src", "index.ts"), "utf8");
    expect(entry, "src/index.ts must export SessionDO").toMatch(/export\s*\{[^}]*\bSessionDO\b/);
    expect(entry, "src/index.ts must export OrgEventsDO").toMatch(/export\s*\{[^}]*\bOrgEventsDO\b/);
  });
});
