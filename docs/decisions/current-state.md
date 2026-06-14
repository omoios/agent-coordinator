# Current state — where we are, where to pick up

> **DRAFT — confirm.** Read this second (after `README.md`), before the code. Update it at
> the end of every work session. Snapshot date: 2026-06-12.
>
> 🛠️ **The active fix backlog is [`docs/MASTER-FIX-PLAN.md`](../MASTER-FIX-PLAN.md)** (8 grounded workstreams from the 2026-06-12 doc-rot + infra-reality audits). Read it before infra/cleanup work.
>
> **Executed 2026-06-12 (post-audit cuts on `main`):** killed the dead repo-image stack + **removed D1 entirely** (Postgres-via-Hyperdrive only; SQLite stays inside DOs) — WS3+WS1 (`3a4a692`); CI gate parity + the conformance/fault-coverage tripwire — WS5 (`cbec281`); **Void abandoned for the control plane** (chat-only; entry stays `src/index.ts`) — WS6.
>
> **Since the 2026-06-07 snapshot below, these landed on `main`** (verified by
> `npm run verify:claims`, report `docs/handoff/claim-evidence-2026-06-12.md`): S6 ACP
> agent path (real OpenCode via ACP), the god-object decomposition (SessionDO → `src/do/session/*`,
> worker → per-domain Hono routers), the `DirectProviderGateway` (BYOK-direct, `MODEL_GATEWAY=direct`),
> the per-request pg-pool fix (`1b5ff35`), the Environment Detective autodiscovery, and the
> Modal composite-image path (`agent_runtime_layer`, proven live 2026-06-11). The W1b cutover
> narrative below (S1–S5) is still accurate; S6 is the addition.

## The one-paragraph frame

We are converting a super-coupled, Modal-hardwired, single-tenant-fork system into a
**hexagonal ports-&-adapters** system where every external dependency is a swappable adapter
behind an interface, and every port is proven by a **contract test + a fault catalog** that
runs identically against fakes and real adapters. The goal of the moment: a **walking
skeleton** — the full prompt → stream → `execution_complete` loop running with zero cloud
infra — then grow it outward rung by rung (ADR-0006), swapping Modal off the critical path
(ADR-0004) and reaching the frontend.

## What's built (in git)

- **Port layer** — 15 ports under `src/lib/*` (the 14-port registry + Conformance Registry),
  each with an in-memory **Fake** + a fault catalog. Commit `a312ead`.
- **Closed-loop proof, in isolation (green):**
  - `test/integration/walking-skeleton.test.ts` — full run lifecycle in-memory, no infra.
  - `test/integration/disruption.test.ts` — break each seam → assert fail-closed.
  - `test/ports/conformance-registry.test.ts` — drop a fake / add a port w/o fake+faults → red.
  - `test/sandbox/provider-conformance.test.ts`, `test/agent/coding-agent-conformance.test.ts`.
- **Bridge↔DO conformance harness** — `packages/sandbox-runtime/tests/harness/`
  (`protocol.py`, `fake_control_plane.py`, `mock_opencode.py`, `test_bridge_conformance.py`).
  This is the more-evolved version (ahead of the `test_conformance.zip` snapshot).
- **Bridge-protocol TS↔Python parity** — `src/schemas/bridge-protocol.generated.ts` +
  `test/bridge-protocol-parity.test.ts`.
- **Design** — `docs/design/sandboxes-and-snapshots/` + the recovered retrospective at
  `docs/design/architecture-retrospective/`.
- **W1b cutover — S1–S5 landed** (controller mode through the real DO; real adapters
  swapped one port at a time, each conformance + fault green):
  - **S1** `SANDBOX_RUNTIME=controller` through the real SessionDO with fakes;
    `DoAgentController` wired in the DO. `controller-mode-do.test.ts` +
    `controller-mode-disruption-do.test.ts` green. ADR-0007 → Accepted.
  - **S2** `SqlEventSink` — durable DO-SQLite EventSink, monotonic `(runId, seq)`,
    broadcast preserved (`CompositeDurableSink`). Commit `e6dccd8`.
  - **S3** `DoSqliteSessionState` over the `SqlExecutor` port + `DisruptingSessionState`
    fault tests. Commits `d2d6877`/`be18f16`.
  - **S4** `DoWebSocketChannel` over a `WebSocketHub` seam + shared `runChannelContract`
    harness. Commit `746176c`.
  - **S5** `LocalProvider` — filesystem/in-memory `SandboxProvider`, full 13-state FSM
    (local-first; layer 1 of 3: local → sandbox → Modal). Commit `3823880`.

## Committed this session (was "working tree")

- The decisions packet (`docs/decisions/`) incl. `why-cutover.md` + the doc map, the
  recovered retrospective, the S2–S5 adapters, and the cutover-guide updates — all in git.
- Parked for later: `docs/decisions/parked/auth-toggle.patch` (dev auth bypass, **out of
  cutover scope** — see learnings L-010).

## The big shift this session

- **Decision to scrap hard Modal coupling** (billing + secrets-injection never worked + not
  fun). Modal → one adapter; **local-disk adapter first**. (ADR-0004)
- **Own interfaces shaped by ACP/MCP/OTel/OpenAI**; swap LiteLLM's adapter, keep the shape.
  (ADR-0003)
- **Layered memory, repo docs authoritative**, cloud at most a mirror. (ADR-0005)


## Where to pick up — S1–S5 DONE; next is the real agent path

S1–S4 landed as planned; **S5 = `LocalProvider`** (local-first) landed 2026-06-07 — the
original Modal-S5 is demoted to **S5-cloud**, a later swap behind the same port (ADR-0004,
PC-01). All controller seams proven via contract + disruption tests through the real
SessionDO. Plan + statuses: `sprints/epic-01-w1b-cutover.md`.
**Remaining in E01:** S6 (Real CodingAgent — OpenCode), S7 (Real Gateway — LiteLLM),
S5-cloud (Modal, the cloud swap), then S8 (the flip — delete the inline Modal path). Per
the local-first ladder, the flip can run on the local loop before Modal is added.

> **Update 2026-06-14 (`19b4282`):** S6/S7/S5-cloud port bundles are CODE-COMPLETE + green,
> prod-safe (no `session-do.ts` change). **S7** `ModelGateway` bundle fixed (was a dual-port
> mismatch: registry fake on the old 3-method iface vs real adapters on the 8-method one) —
> `FakeModelGateway` + `DisruptingModelGateway` + conformance (fake AND `DirectProviderGateway`)
> + all 5 faults, zero waived. **S6** CodingAgent: registry drift fixed, the 3 waived faults
> (never-idle-hang / garbled-update / schema-drift) now covered (disruptor seams 16/17/18),
> real-agent conformance runner added (`scripts/local-process-provider-conformance.ts`);
> `OpenCodeAgent` stays opt-in (needs a live server). **S5-cloud** `ModalProvider` wired into
> `buildControllerRuntime` behind `SANDBOX_PROVIDER=modal` (FakeProvider still the default →
> byte-identical prod), conformance green via stubbed fetch. tsc clean; 171 cutover tests green.
> **ONLY S8 remains** — the prod flip: GATED on D-a/D-b + the sidebook migration (clone-token /
> tenant-secret / gateway-mint / audit / circuit-breaker out of `doSpawn` into the controller)
> + a STAGED rollout (dual-mode soak, then delete). PORTFOLIO-CLOSEOUT.md cut S7/S8 from
> v1.0.0 (prod works on `MODEL_GATEWAY=direct`); reversing that is Kevin's call.

### Backlog (after the cutover lands)
- Fakes for cross-cutting ports without one (identity, blob, observability, metering).
- Frontend reach (Phase D) — (c) from ADR-0007 follow-ups, deferred.

## Open decisions (need Kevin) — see decision-log.md

- **D-a** how hard to scrap Modal · **D-b** which gateway interface to swap to ·
  **D-c** exact memory tiers · **D-d** minimum frontend reach for "closed."
