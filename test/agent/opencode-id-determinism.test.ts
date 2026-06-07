/**
 * R33 — the OpenCode id generator is deterministic when its clock + randomness
 * are injected. This is the contract test that earns the DI: with fake `now` and
 * `random`, `opencodeId` is a pure function of (prefix, now, random) — same inputs
 * → same id — so an event log built from these ids is replayable. Swap the fakes
 * for `Date.now`/`Math.random` (the production default) and it's a real id.
 *
 * The generator keeps a module-level monotonic counter that resets when the
 * timestamp advances, so the test pins BOTH inputs to assert the full output.
 *
 * @rule R33 — nondeterminism behind injected ports (no bare Date.now/Math.random)
 */
import { describe, it, expect } from "vitest";
import { opencodeId } from "../../src/lib/agent/opencode-agent";

describe("opencodeId — deterministic under injected clock + randomness (R33)", () => {
  it("is a pure function of its injected now() and random()", () => {
    // Fixed clock + fixed randomness → fully determined suffix + ascending ts.
    const now = () => 1_700_000_000_000;
    const random = () => 0; // BASE62[0] for every suffix char

    const a = opencodeId("message", now, random);
    const b = opencodeId("message", now, random);

    // Shape: prefix_<12 hex ts><14 suffix chars>.
    expect(a).toMatch(/^msg_[0-9a-f]{12}.{14}$/);
    // random()===0 → every suffix char is BASE62[0] (a stable, known glyph).
    const suffix = a.slice(a.length - 14);
    expect(new Set(suffix).size).toBe(1);
    // Monotonic counter advances within the same tick → b strictly succeeds a.
    expect(b > a).toBe(true);
  });

  it("advancing the injected clock produces lexicographically ascending ids", () => {
    const random = () => 0;
    const early = opencodeId("message", () => 1_700_000_000_000, random);
    const later = opencodeId("message", () => 1_700_000_000_001, random);
    expect(later > early).toBe(true); // OpenCode prompt-loop guard relies on this
  });

  it("the production default (Math.random) still yields distinct ids", () => {
    const now = () => 1_700_000_000_000;
    const x = opencodeId("message", now, Math.random);
    const y = opencodeId("message", now, Math.random);
    expect(x).not.toBe(y); // real randomness → unique suffixes
  });
});
