# HANDOFF — userId → spawn (S6 identity threading), 2026-06-07

> **Why this exists:** the agent's tool-call formatting broke repeatedly mid-edit. The
> *code reasoning* is sound and most of it is committed; this hands off a **half-applied
> spawn step** so you can finish it cleanly (or revert and redo). Nothing is lost.

## TL;DR state

- **✅ DONE (2026-06-07, commit `c47116a`, pushed):** the spawn step below is fully applied,
  verified, and committed. All 6 edits landed; `typecheck` green, `test:node` 28/28 (+2 proof),
  `system-var-merge` + `surface-contract` green (taxonomy now N+1 with `RUN_USER_ID`).
  The sections below are kept as the historical record of how it was finished.
- **Prior baseline (was green before this step):** commit `f6e39f0` — everything through
  "step 3 outward" (buildAcpAgent/sandbox-runtime/harness thread userId).
- **What this step added (now all committed in `c47116a`):**
  - `src/contracts/agent-run-contract.ts` — optional `principal: { userId }`.
  - `src/do/session-do.ts` — `"RUN_USER_ID"` in `RESERVED_SYSTEM_KEYS` + `RUN_USER_ID:
    session.actor_user_id` in prod systemVars.
  - `src/lib/sandbox/local-process-provider.ts` — `RUN_USER_ID` from `contract.principal.userId`.
  - `test/fixtures/expected-surface.ts` + `test/integration/system-var-merge.test.ts` —
    taxonomy + mirror updated to N+1.
  - `test/node/local-process-provider.conformance.test.ts` — capturing-spawner proof test.
  - `scripts/local-acp-process-e2e.ts` — carries `principal:{userId:"u_local"}` end-to-end.

## Choose a starting point

**Option A — revert to clean, redo from this doc (recommended for a clean slate):**
```bash
git checkout -- src/contracts/agent-run-contract.ts src/do/session-do.ts
# now at f6e39f0, green. Re-apply the 6 edits below in one pass, verify, commit.
```

**Option B — keep the 2 applied edits, finish the rest:** skip edits 1 & 2 below; do 3–6.

## The step being finished: "all the way to the spawn"

Goal: the authenticated run owner (`userId`) is injected at sandbox spawn as the **reserved**
env var `RUN_USER_ID`, which the sandbox runtime already reads → `buildAcpAgent({userId})` →
`AcpAgent` stamps it on `session/prompt._meta.userId` → omp. `RUN_USER_ID` is RESERVED so a
tenant secret can never spoof it (`.opencode/rules/multi-tenant-invariants.md` #3).

Two spawn paths, both inject the same reserved key:
- **Local (runnable):** `LocalProcessProvider.#spawnFor` ← `contract.principal.userId`.
- **Prod (Modal):** `session-do.ts` systemVars ← `session.actor_user_id` (the resolveContext
  userId stored on the session).

### The 6 edits

1. **`src/contracts/agent-run-contract.ts`** (done if Option B) — in the `AgentRunContract`
   z.object, after `observability:`:
   ```ts
   /** Authenticated run owner — stamped by the control plane from resolveContext;
    * the sandbox never derives it. Rides to the agent as RUN_USER_ID + ACP _meta. */
   principal: z.object({ userId: z.string() }).optional(),
   ```

2. **`src/do/session-do.ts`** (done if Option B):
   - In `RESERVED_SYSTEM_KEYS` (after `"__MODEL_DEFAULT__"`): add `"RUN_USER_ID",`
   - In the prod systemVars object (after `PYTHONUNBUFFERED: "1",`, ~line 2786):
     `...(session.actor_user_id ? { RUN_USER_ID: session.actor_user_id } : {}),`

3. **`src/lib/sandbox/local-process-provider.ts`** — ⚠️ NOT applied. In `#spawnFor`, the
   `env:` object (after `CONTROL_PLANE_URL: this.#cfg.controlPlaneUrl,`, ~line 202):
   ```ts
   ...(contract.principal?.userId ? { RUN_USER_ID: contract.principal.userId } : {}),
   ```

4. **`test/fixtures/expected-surface.ts`** — in the `RESERVED_SYSTEM_KEYS` array (after
   `"__MODEL_DEFAULT__"`): add `"RUN_USER_ID",`

5. **`test/integration/system-var-merge.test.ts`** — in the taxonomy assertion's expected
   array (after `"__MODEL_DEFAULT__"`, ~line 50): add `"RUN_USER_ID",`

6. **Proof test** (CI-safe) — add to `test/node/local-process-provider.conformance.test.ts`:
   a capturing `ProcessSpawner` that records `spec.env`; `provider.create({...MINIMAL_CONTRACT,
   principal:{userId:"u_42"}}, MINIMAL_OPTS)` → assert `captured.env.RUN_USER_ID === "u_42"`;
   and without `principal` → `RUN_USER_ID` absent.
   *(Optional: in `scripts/local-acp-process-e2e.ts` `makeContract`, add
   `principal:{userId:"u_local"}` so the real e2e carries it through to omp.)*

### Verify, then commit
```bash
npm run typecheck
npm run test:node                                   # expect green incl. new proof
npx vitest run test/integration/system-var-merge    # taxonomy now N+1, green
npx vitest run test/integration/surface-contract    # if it also mirrors the set
git add -A && git commit -m "feat(agent): inject RUN_USER_ID at spawn (run owner reaches the sandbox)"
git push
```

## Then: the frontend phase (next)

The run owner now reaches the spawn. Remaining to close frontend→omp:
1. **Confirm `session.actor_user_id` is set from `resolveContext().userId`** at session
   creation (Worker → DO `/init`). It is the source the prod systemVar reads.
2. **Local control plane mints `contract.principal.userId`** — in `AcpControlPlane` /
   `createAcpDoSandboxRuntime` callers and `local-acp-process-e2e.ts`.
3. **Dynamic per-message identity (separate sub-thread):** control-plane prompt `_meta.userId`
   → sandbox `AcpRouter.runAgent.meta` → `wrapCodingAgent` must forward it → inner
   `AcpAgent.prompt._meta` → omp. (Today `wrapCodingAgent` drops `input.meta`; that's the one
   gap for per-turn sender identity, vs the per-run owner which is now handled.)
4. **Verify a real sign-in** at the chat UI carries through end-to-end.

## Identity path status
```
[✓] AcpRouter.runAgent      ← _meta.userId                      (0b0973a)
[✓] AcpAgent.prompt         → stamps _meta.userId               (c424502)
[✓] buildAcpAgent + sandbox → RUN_USER_ID → AcpAgent({userId})  (f6e39f0)
[✓] spawn injection         → RUN_USER_ID at #spawnFor + prod systemVars  (c47116a)
[~] frontend                → resolveContext userId → session.actor_user_id WIRED + verified
                              (route-auth sets c.get(userId); POST /api/sessions → DO /init);
                              only the real chat sign-in e2e remains (manual, OAuth-gated)
[✓] dynamic per-message     → wrapCodingAgent forwards meta.userId; AcpAgent honors per-turn
                              over per-run (a22b2ef)
```

## Load-bearing gotchas (do not relearn the hard way)
- **`packages/acp-client` compiles to `dist`**; the node lane imports the built `dist`. After
  editing its `src`, run `npm run build --prefix packages/acp-client` (fresh installs do it via
  `prepare`). Typecheck reads `src` and can be green while the runtime runs stale `dist`.
- **omp needs `authenticate` + an explicit model** (`setSessionConfigOption configId:"model"`).
  Empty omp replies were the *model* (default `ollama-cloud/deepseek-v4-pro` had no creds), not
  auth. Primary is `omp` + `zai/glm-5-turbo` (set in `src/lib/agent/acp-registry.ts`).
- **`RESERVED_SYSTEM_KEYS` has a taxonomy tripwire** (`system-var-merge.test.ts` +
  `test/fixtures/expected-surface.ts`). Any add to the set REQUIRES updating both — by design.
- **Trust rule:** userId is authenticated once at `resolveContext()`; the control plane stamps
  it; the sandbox/agent NEVER derives it. `RUN_USER_ID` reserved + system-wins enforces this.

## One-command sanity checks
- Full local stack, real omp: `npx tsx scripts/local-acp-process-e2e.ts`
- Raw ACP inspector + identity on the wire: `npx tsx scripts/acp-harness.ts omp --compact --user u_42`
- CI-safe full stack: `npm run test:node`
