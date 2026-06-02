/**
 * Regression tests for the AUTH-1 fix: the SessionDO `__`-prefixed debug actions
 * must 404 in production (no ALLOW_LOCAL_ORIGIN) and remain usable in dev/test.
 *
 * The positive path through the real DO (these actions working with the flag set)
 * is covered by test/session-do-queue-watchdog.test.ts and
 * test/bridge-do-integration.test.ts; here we pin the gate decision itself.
 */
import { describe, it, expect } from "vitest";
import { isProductionBlockedDebugAction } from "../src/lib/debug-action-gate";

const PROD = {}; // no ALLOW_LOCAL_ORIGIN
const DEV = { ALLOW_LOCAL_ORIGIN: "1" };

describe("isProductionBlockedDebugAction", () => {
  it.each(["__init", "__trigger_alarm", "__set_processing_time"])(
    "blocks %s in production",
    (action) => {
      expect(isProductionBlockedDebugAction(action, PROD)).toBe(true);
    },
  );

  it.each(["__init", "__trigger_alarm", "__set_processing_time"])(
    "allows %s in dev/test (ALLOW_LOCAL_ORIGIN set)",
    (action) => {
      expect(isProductionBlockedDebugAction(action, DEV)).toBe(false);
    },
  );

  it("never blocks non-debug actions even in production", () => {
    expect(isProductionBlockedDebugAction("state", PROD)).toBe(false);
    expect(isProductionBlockedDebugAction(null, PROD)).toBe(false);
  });

  it("treats an empty ALLOW_LOCAL_ORIGIN as production (blocked)", () => {
    expect(isProductionBlockedDebugAction("__init", { ALLOW_LOCAL_ORIGIN: "" })).toBe(true);
  });
});
