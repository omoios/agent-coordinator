# Policy Enforcement — maturity model

> **Status:** Proposed + skeleton landed (2026-06-05). The `AgentRunContract.policy`
> block declares fields the runtime does not all honor yet. This doc + the in-code
> manifest (`src/contracts/policy-enforcement.ts`) make "declared vs enforced"
> explicit and drift-proof, and define how a field safely graduates to enforced.
> Companion: `./decoupled-architecture.md` (§9 contract), `./failure-modes.md`.

## 1. The problem

A contract field can be in three situations, and conflating them is how silent
holes and surprise breakages happen:

- **Not declared** — absent from the schema.
- **Declared but not enforced** — in the schema, accepted, but the runtime ignores
  it. A consumer who sets it gets *nothing*, and may wrongly believe they're
  protected.
- **Declared and enforced** — honored at runtime.

The dangerous moment is the **transition** from declared-not-enforced → enforced:
a consumer who set a value "that was being ignored" suddenly has it acted on
(possibly blocking their run), and a consumer who relied on the no-op default now
sees a behavior change.

## 2. Three-state maturity (the safe transition)

Every `policy` field has exactly one maturity state (`PolicyEnforcementState`):

| State | Schema | Runtime behavior | Consumer contract |
|---|---|---|---|
| `unenforced` | present, accepted | **ignored** | advisory only — setting it changes nothing |
| `shadow` | present, accepted | **evaluated + logged** ("would do X"), not acted on | still advisory, but now observable |
| `enforced` | present, honored | **acted on** | authoritative |

`shadow` is the middle gear that de-risks the flip: turn evaluation on, log what
the rule *would* do, and watch *who* it would affect — with zero breakage —
before flipping to `enforced`. **This is not new here:** repo entitlements
already run shadow-mode (`entitlement.shadow_allow` — evaluate, log, allow
anyway). Policy enforcement reuses that proven pattern.

## 3. Source of truth lives in CODE, not a database

`src/contracts/policy-enforcement.ts` is the one place that records each field's
maturity:

```ts
export const POLICY_ENFORCEMENT: Record<PolicyField, PolicyEnforcementState> = {
  allowedPaths: "unenforced", blockedPaths: "unenforced", …
};
```

**Why not a DB?** A policy is enforced exactly when the code that enforces it
ships. A DB flag can drift from the code — say "enforced" while nothing acts on
it (a silent hole), or the reverse. Code-as-truth makes that drift a **compile
error** (`PolicyField = keyof AgentRunContract["policy"]` + the `Record` forces
the manifest to match the contract field-for-field) and a **test failure**
(§5) — never a runtime surprise.

## 4. Current state (2026-06)

**Everything is `unenforced`.** The contract is not yet wired into the live spawn
path, so no policy field is honored end-to-end. Some fields have a *related*
mechanism that is **not** driven by the contract — called out so the gap is
explicit:

| Field | State | Related mechanism (NOT contract-driven yet) |
|---|---|---|
| `allowedPaths` / `blockedPaths` | `unenforced` | none — an in-sandbox/agent concern |
| `requireApprovalFor` | `unenforced` | approval flow exists (`POST /api/runs/:id/approval`) but isn't auto-required from this list |
| `maxRuntimeSeconds` | `unenforced` | a sandbox timeout exists (Modal constant), not sourced from the contract |
| `maxSpendCents` | `unenforced` | none; field is **nullable** (`null` = no cap asserted) |
| `agentMode` / `allowNetwork` | `unenforced` | read by no code path yet |

## 5. The tripwire (fail fast, the gRPC/Avro instinct)

`test/policy-enforcement.test.ts` fails the build when the manifest and the
contract disagree:
- every contract `policy` field has exactly one manifest entry (no missing/stray);
- every state is a valid `PolicyEnforcementState`.

(The compile-time `Record<PolicyField, …>` already enforces the key set; the test
is the runtime belt-and-suspenders + the home for the "an `enforced` field must
have a real code path" check as enforcement lands.)

## 6. Graduating a field (the "cutover event")

To move a field `unenforced → shadow → enforced`:
1. Ship the code that evaluates the rule; set the field to `shadow`. Watch the
   "would-do" logs.
2. When confident, ship the code that acts on it; set the field to `enforced`,
   and write **one `audit_log` row** ("policy X enforced, vN, ts") — the durable
   cutover event (reuse the existing `audit_log`; **no second database**).
3. **Grandfather in-flight + prior runs:** enforcement applies to runs minted
   at/after the cutover version; older runs finish under the rules they started
   with.

## 7. Secondary rule (for every consumer / agent)

> If a policy field is not `enforced` in `POLICY_ENFORCEMENT`, treat it as
> **advisory** — do not rely on it for safety, and do not assume setting it has
> any effect. Check the manifest, never assume.

## 8. Future (out of scope here)

A full **critique + evolution system** — how policies are proposed, reviewed,
versioned, and retired — will sit on top of this manifest. This skeleton is the
substrate it plugs into: the manifest is the enforced state; the critique/
evolution layer governs *changes* to it.
