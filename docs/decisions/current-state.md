# Current state — where we are, where to pick up

> **DRAFT — confirm.** Read this second (after `README.md`), before the code. Update it at
> the end of every work session. Snapshot date: 2026-06-05.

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
- **Controller-mode bridgehead (W1b S1)** — `SANDBOX_RUNTIME=controller` through the real
  SessionDO with fakes; `DoAgentController` wired in the DO. Committed.
  `test/integration/controller-mode-do.test.ts` +
  `test/integration/controller-mode-disruption-do.test.ts` green. ADR-0007 → Accepted.

## What's in the working tree, NOT committed

- `AGENTS.md` edits (uncommitted scratch).
- **This packet** (`docs/decisions/`) + the recovered pack copy — all additive, untracked.

## The big shift this session

- **Decision to scrap hard Modal coupling** (billing + secrets-injection never worked + not
  fun). Modal → one adapter; **local-disk adapter first**. (ADR-0004)
- **Own interfaces shaped by ACP/MCP/OTel/OpenAI**; swap LiteLLM's adapter, keep the shape.
  (ADR-0003)
- **Layered memory, repo docs authoritative**, cloud at most a mirror. (ADR-0005)


## Where to pick up — NEXT SPRINT: S3 (Real SessionState port)

S1 (controller-mode bridgehead through real DO with fakes) landed 2026-06-05. S2 (Real
EventSink — durable DO SQLite with monotonic `(runId, seq)`, broadcast preserved) landed
2026-06-06. All controller seams proven via contract + disruption tests through the real
SessionDO; ADR-0007 promoted to Accepted. The old numbered path (0–4) is superseded by the
sprint plan in `docs/decisions/sprints/epic-01-w1b-cutover.md`.

**Next: S3 — Real SessionState port** (DO SQLite with hibernate→wake round-trip).
Then S4 (Real WebSocketChannel), S5–7 (real Modal, OpenCode, LiteLLM adapters), and
finally S8 (the flip — delete inline Modal path).

### Backlog (after S3–S4 land)
- Fakes for cross-cutting ports without one (identity, blob, observability, metering).
- Frontend reach (Phase D) — (c) from ADR-0007 follow-ups, deferred.

## Open decisions (need Kevin) — see decision-log.md

- **D-a** how hard to scrap Modal · **D-b** which gateway interface to swap to ·
  **D-c** exact memory tiers · **D-d** minimum frontend reach for "closed."
