# Sandboxes & Snapshots — Design & Plan

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

> Status: **Proposed** (no code changed yet). Authored 2026-06-02.
> Authoritative target model: `docs/design/background-agent-platform/05-sandboxes-and-agent-controller/*`,
> `docs/design/background-agent-platform/12-data-models/run-contracts.md`.
> Executable task tracker: `.sisyphus/plans/sandboxes-and-snapshots-plan.md`.
> Deep design reference: `./target-architecture.md`.

Goal: make the data plane support **swappable sandbox providers** and a **robust
snapshot/restore system**. Both are blocked by the same root cause — the control
plane talks to Modal *by name* instead of through a portable run contract + a
provider adapter. Fix that seam once and both capabilities unlock.

---

## 1. Why this exists

Two stated objectives:
1. **Run different sandboxes** (Docker / Daytona / Kubernetes, not just Modal).
2. **Robust snapshotting** (capture filesystem state, resume from it, retain/GC it).

Today neither works, despite the *data plane already having the primitives*. Modal
implements `snapshot_filesystem()` / `restore_from_snapshot` and exposes
`api_snapshot_sandbox` / `api_restore_sandbox` — but the **control plane never
calls them**, and the spawn path is hardwired to Modal's pydantic schema. The work
is mostly **control-plane wiring + a contract/adapter seam + policy**, not new
data-plane capability.

---

## 2. Current state (verified against code)

| Area | What exists | Evidence |
|---|---|---|
| Provider coupling | DO builds Modal snake_case payload and calls Modal endpoints by name | `src/do/session-do.ts:1511-1524,1641-1677` |
| Control-plane Modal surface | `api_create_sandbox` (spawn), `api_stop_sandbox` (stop); cron uses `api_build_repo_image`/`api_delete_image` | `session-do.ts:1652,1897`; `cron/repo-image-build.ts:187,375` |
| Commands | Outbound WS hub (sandbox dials in); ack via dedup key `eventType:messageId` (not sequence numbers) | `session-do.ts` WS hub; ack logic ~`:461-476` |
| Modal fs snapshot | `snapshot_filesystem()` → Image; `take_snapshot`/`restore_from_snapshot` | `modal-infra/src/sandbox/manager.py:515,590` |
| Modal snapshot/restore endpoints | `api_snapshot_sandbox`, `api_restore_sandbox` (with `reason` enum) | `modal-infra/src/web_api.py:305,404` |
| **Snapshot wiring** | **None** — DO sends WS `{type:"snapshot"}`, marks `snapshotting`, stores an **OpenCode session id** as `snapshot_id` | `session-do.ts:661-673,526-531` |
| **Restore wiring** | **None** — resume = cold `doSpawn` (fresh sandbox + git clone); `createConfig` never passes `snapshot_id`/`repo_image_id` | `session-do.ts:1511-1524`; grep of `src/` for `api_restore` empty |
| Snapshot id semantics | `snapshot_id` (OpenCode session) vs `snapshot_image_id` (Modal image / repo image, used only by cron) are **conflated and disconnected** | `session-do.ts:162-163`; `cron/repo-image-build.ts:266` |
| Lifecycle states | 8 operational statuses; `snapshotting` used but **not in the type union** | `session-do.ts:45,672` |
| Stop/cleanup | `stopSandbox` calls `api_stop_sandbox` + flips status; **no** final snapshot, **no** credential revocation | `session-do.ts:1886-1913` |
| Warm pools | `warm_sandbox`/`api_warm_sandbox` exist; **dead from control plane** | `manager.py:480`; grep empty in `src/` |
| Run contract | None — raw env config pushed inline; no `tenant_id/workspace_id/run_id/policy/observability/callbacks`; opaque unsigned token | `session-do.ts:1511-1524` |
| Agent Controller | None — lifecycle spread across DO + Modal manager | — |

---

## 3. The gap matrix (the core)

Pack model: `provider-adapters.md` (interface + multi-provider), `agent-controller.md`
(controller), `sandbox-lifecycle.md` (states + heartbeat + cleanup-revokes),
`command-channel.md`, `run-contracts.md` (signed `AgentRunContract`).

| Capability | Designed | Built | Blocked on |
|---|:---:|:---:|---|
| `SandboxProvider` interface | ✓ | ✗ | Modal hardwired in DO spawn |
| Multiple providers (Docker/Daytona/K8s) | ✓ | ✗ | no adapter seam |
| `AgentRunContract` (portable, signed) | ✓ | ✗ | ad-hoc env config |
| Snapshot **capture** wired | ✓ | ✗ | DO never calls `api_snapshot_sandbox` |
| **Restore-to-resume** wired | ✓ | ✗ | DO never calls `api_restore_sandbox`; cold create only |
| Snapshot **retention/GC** | ✓ | ✗ | images "persist indefinitely" |
| 12-state lifecycle | ✓ | partial (8, +orphan) | thin state machine |
| Heartbeat-loss protocol | ✓ | partial | watchdog exists; no degrade→reconnect→query→cancel chain |
| Cleanup revokes credentials | ✓ | ✗ | stop only flips status |
| Command channel: seq #s + approve/reject/run_command | ✓ | partial | dedup keys, no approval cmds |
| Agent Controller service | ✓ | ✗ | lifecycle spread across DO/manager |

---

## 4. Target architecture (summary)

Full design in **`./decoupled-architecture.md`** (the current authoritative keystone;
`./target-architecture.md` is superseded prior art, kept for history). Headlines:

1. **`AgentRunContract`** — a typed, portable description of a run
   (`tenant/workspace/run/repo/environment/model/policy/observability/callbacks`)
   that replaces the ad-hoc `createConfig`. Delivered inline first; **signed +
   fetched-by-reference** as a follow-on phase. This is what makes both
   provider-swap and restore portable.
2. **`SandboxProvider` interface** — `create / restore / snapshot / stop / destroy /
   getStatus`. `sendCommand` stays on the existing WS hub (already
   provider-agnostic). All Modal snake_case mapping + token/correlation moves
   **into a `ModalProvider` adapter**; the DO calls the interface.
3. **Snapshot capture** — the DO calls `provider.snapshot(handle, reason)` →
   `api_snapshot_sandbox` → stores the **Modal filesystem image ref** in a clearly
   named field, distinct from the OpenCode session id. Fix the
   `snapshot_id`/`snapshot_image_id` semantics collision; add `snapshotting` (and
   the new states) to the status type.
4. **Restore-to-resume** — `doSpawn` chooses `provider.restore(contract,
   snapshotRef)` when a valid snapshot exists (skips git clone via
   `RESTORED_FROM_SNAPSHOT`), falling back to cold `create` on miss/failure.
5. **Retention/GC** — a snapshot retention policy (keep last N + TTL, delete on
   session archive via `api_delete_image`) so images don't leak/cost forever.
6. **Lifecycle + cleanup** — expand the state machine toward the pack's set, add a
   heartbeat-loss protocol, and make cleanup **revoke** the auth token / GitHub
   token (and, later, the run token + virtual key) and apply the snapshot policy.
7. **Command channel** — monotonic sequence numbers + idempotency, and the
   `approve/reject/run_command/open_pr/request_changes` commands (the approval ones
   coordinate with the approvals data model).

---

## 5. Phased roadmap (execution order)

Ordered so the seam lands first (unblocking everything), then snapshot capture →
restore → retention, then lifecycle hardening, then the second provider proves the
seam.

| Phase | Title | Depends on | Collision risk |
|---|---|---|---|
| **0** | Coordination + `session-do.ts` contention plan | — | shares `session-do.ts` with active plans |
| **1** | `AgentRunContract` type + builder (replace `createConfig`) | 0 | medium (`session-do.ts` spawn) |
| **2** | `SandboxProvider` interface + `ModalProvider` adapter | 1 | medium (`session-do.ts` spawn) |
| **3** | Snapshot **capture** wiring + id-semantics fix + status enum | 2 | medium |
| **4** | **Restore-to-resume** (restore-or-create in `doSpawn`) | 3 | medium |
| **5** | Snapshot retention/GC policy | 3,4 | low (new module + cron) |
| **6** | Lifecycle state machine + heartbeat/cleanup revocation | 2 | medium |
| **7** | Command channel sequencing + approval commands | 6 + approvals model | low |
| **8** | Second provider adapter (Docker/Daytona stub) + contract signing/fetch | 2,1 | low |

---

## 6. Coordination with active agents (READ FIRST)

`.sisyphus/boulder.json` → agent `atlas` is executing
`multi-tenant-backend-confidence-plan.md`, and the proposed
`secrets-and-environments-scoping-plan.md` (Phase 4) **also** edits the DO spawn
path. **`src/do/session-do.ts` is the single most contended file across all three
plans.**

Hard rules:
- **Phases 1-4 and 6 all rewrite the `doSpawn` / spawn-config region** of
  `session-do.ts`. They MUST NOT run concurrently with the active multi-tenant
  plan's spawn-injection tasks (T3) or the secrets plan's Phase 4. Land those
  first, then rebase this work onto the result.
- The **adapter extraction (Phase 2)** is the right convergence point: once
  `doSpawn` calls `provider.create(contract)`, the secret-injection logic lives in
  the contract builder, not inline — which *reduces* future contention. Sequence so
  the adapter lands *after* the secret-scope work, then both plans target the
  adapter, not raw Modal calls.
- Any new migration (snapshot retention metadata, lifecycle columns) claims its
  number in `.sisyphus/notepads/migration-registry.md` (created in the secrets
  plan's Phase 0) to avoid number collisions.

---

## 7. Decisions to resolve

Recommended defaults are in `target-architecture.md`; none block authoring.

1. **Snapshot trigger policy** — inactivity-only vs inactivity + pre-timeout +
   execution_complete. Recommend **all three** (the Modal `reason` enum already
   supports them).
2. **Restore default** — always restore when a valid snapshot exists, fall back to
   cold create on miss/failure. Recommend **restore-first with fallback**.
3. **Retention** — keep last N snapshots per session + TTL, delete on archive.
   Recommend **last-1 + 7-day TTL + delete-on-archive**.
4. **Contract delivery** — inline structured now vs signed + fetched-by-reference.
   Recommend **phased**: inline (P1) → signed reference (P8).
5. **Provider selection** — env default vs per-org setting vs per-run. Recommend
   **env default + per-run override field on the contract**.
6. **Snapshot type for resume** — Modal **filesystem image** (full workspace) vs
   OpenCode **session export** (conversation). Recommend **filesystem image is the
   resume mechanism**; keep the OpenCode session id as separate conversation
   metadata, renamed to remove the `snapshot_id` ambiguity.

---

## 8. Files in this design set

- `README.md` — this file (state, gap matrix, roadmap, coordination, decisions).
- **`decoupled-architecture.md`** — KEYSTONE (authoritative): reconciled interfaces
  (`SandboxProvider`, `CodingAgent`, `AgentController`), the 3-plane model, topology options +
  recommendation, lifecycle/heartbeat/cleanup, the event-durability fix.
- **`implementation-plan.md`** — parallelizable task DAG (S0 spike · G0–G3 green batches · M0/W
  serial wiring) with the zero-hand-resolution merge model. Authoritative for file paths.
- `provider-landscape.md` — per-provider (Modal/Daytona/e2b/Fly/Railway/Docker/K8s) API surface,
  persistence model, GPU caveats, and the `SandboxProvider` mapping table.
- `failure-modes.md` — FMEA of the current data plane (17 failure modes + edge cases),
  data-loss analysis, timeout-misalignment table.
- `testability.md` — FakeProvider/FakeCodingAgent contract suites + the fault-injection matrix.
- `provider-mechanics-and-selection.md` — **research-grounded** (2026-06-05, adversarially
  verified 24/25 claims): the WS-drops-on-snapshot invariant, the fs-vs-memory snapshot
  taxonomy, the DO-hibernation validation, Daytona's egress tier-gating, and what leaks through
  the adapter (snapshot ref + egress policy). Connectivity/reliability companion to
  `provider-landscape.md` (which covers SDK API surface + GPU). Flags one Modal-isolation
  contradiction to reconcile (gVisor vs "shares kernel").
- `local-to-prod-playbook.md` — testing pyramid + the Wrangler dev-tunnel unlock for local
  full-loop testing, the local→staging→prod promotion ladder, stability failure-modes, CI
  strategy. Operational companion to `testability.md`.
- `target-architecture.md` — earlier proposed design; **superseded** by `decoupled-architecture.md`
  for interface shapes (kept as prior art / rationale).
- `.sisyphus/plans/sandboxes-and-snapshots-plan.md` — executable, task-tracked plan.

> **Authority:** when docs disagree on interface shapes, type/field names, or file paths,
> `decoupled-architecture.md` + `implementation-plan.md` win (post-review reconciliation —
> this supersedes the working brief's R2 enumeration and `target-architecture.md`'s shapes).
