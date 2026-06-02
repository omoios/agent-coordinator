# Storage, Memory, Policies, and Skills — Current vs Intended

> Read-only architecture review. Branch `docs/agent-architecture-review`. Evidence cited as `file:line`.
> Compares the **current** implementation against `docs/design/background-agent-architecture-pack/06-storage-memory-policies-skills.md`.

## TL;DR

Storage today is **two-tier and code-driven**: D1 (Drizzle) for control-plane metadata, and a **private per-DO SQLite** for all run state. There is **no object storage** (no R2 or KV bindings exist in `wrangler.jsonc`), **no vector index**, **no virtual filesystem abstraction**, and crucially **no agent Memory store, no DB-backed policy/skill files, and no memory-candidate approval flow** — the core of pack §06. Skills exist only as **static `SKILL.md` files baked into the sandbox image**. Run events *are* append-only and replayable, which is the one part of the pack that maps cleanly.

Verdict legend: **Exists clearly** / **Exists partially** / **Implied but missing** / **Not present**.

---

## 1. What is stored in the database?

### D1 (the pack's "Postgres" tier) — **Exists partially**

`src/db/app-schema.ts` + generated Better Auth tables. Migrations `drizzle/0000…0008`.

| Table | Holds |
|---|---|
| `session_index` (`app-schema.ts:5-26`) | session id, org, creator, title, status, timestamps (tenant routing source of truth) |
| `audit_log` (`:28-49`) | action / target / metadata (non-blocking writes) |
| `tenant_secret` (`:51-92`) | encrypted per-tenant secrets (see doc 06) |
| `provider_usage` (`:94-115`) | post-hoc cost/token accounting per `step_finish` |

The pack's "Postgres: metadata, permissions, **markdown files, versions, run events**" is only half-met — metadata yes, but **no `agent_files`, no `agent_file_versions`, no run-event store in D1**.

### Per-DO private SQLite (the run-scope store) — **Exists clearly**

Recreated idempotently each constructor in `initSchema` (`src/do/session-do.ts:73-193`): `session, participants, messages, events, artifacts, sandbox_state, ws_client_mapping`. This is where the actual run lives. It is **per-session and not durable cross-session in the pack's sense** (it hibernates with the DO and is keyed `${orgId}:${sessionId}`).

## 2. What is in object storage? (R2 / snapshots)

**Not present (control-plane side).**

- `wrangler.jsonc` declares **only** `d1_databases` and `durable_objects` — **no `r2_buckets`, no `kv_namespaces`**. `R2*` symbols appear only in the generated `worker-configuration.d.ts` (Cloudflare ambient types) and are unused.
- The pack wants object storage for "large logs, diffs, patches, screenshots, traces, archived workspaces" and an `agent_artifacts(storage_key, …)` table. The local `artifacts` table (`session-do.ts:147-154`) stores only `type / url / metadata` — a **URL pointer** (presumably to a Modal-hosted tunnel/snapshot), with no control-plane-managed object store behind it.
- **Snapshots** are Modal *image* snapshots: `snapshot_id` / `snapshot_image_id` in `sandbox_state` (`session-do.ts:162-163`), updated on the `snapshot_ready` event (`:526-531`). The pack's "snapshots contain dependencies/setup, not live keys" is satisfied by construction (keys are runtime-injected, doc 06).
- **Dead-code caveat:** the snapshot cleanup cron (`src/cron/repo-image-build.ts:287,310`) queries a `session_snapshots` D1 table that **does not exist** in the Drizzle schema or any migration, and the cron itself is not wired into the Worker's default export. Both the table reference and the cron are non-functional today.

## 3. What is ephemeral?

**Exists clearly.** The sandbox filesystem `/workspace` (cloned repo + temp files + generated patches): `entrypoint.py:85`, `bridge.py:211`. Write operations are path-constrained to `/workspace/` to prevent escape (`bridge.py:626-666`). This maps cleanly to the pack's "Ephemeral Sandbox Disk".

## 4. Is there a virtual filesystem abstraction?

**Not present.** The pack proposes a virtual agent FS mapping path prefixes to backends (`/workspace`, `/policies`, `/memories`, `/skills`, `/runs`, `/artifacts`, `/secrets`). The only path concept in the code is the real `/workspace` directory. There is no `/policies`, `/memories`, `/runs`, or `/skills` virtual view, and no path-to-backend router.

## 5. Is agent memory writable by agents or approval-based? (Is a Memory store even present?)

**Not present.** This is the largest gap against pack §06.

- No `agent_files` / `agent_file_versions` tables (grep empty across `src/` + `drizzle/`).
- No `memory_candidates` table, and **no propose→approve→durable flow**.
- No read-only / proposed / writable memory classes.
- Nothing an agent writes survives the run except (a) the git branch/PR it pushes and (b) verbatim event rows in the per-DO SQLite. There is no shared, tenant-scoped, approval-gated memory of any kind.

The pack's central safety principle — "do not let the agent freely mutate shared memory; use propose→approve" — has no implementation to apply to, because there is no shared memory store.

## 6. Are run events append-only? (events table)

**Exists clearly.** The `events` table (`session-do.ts:136-144`) is **INSERT-only** — the sole statement touching it is `INSERT INTO events …` (`:581`); there is no `UPDATE events` or `DELETE FROM events` anywhere. Events are replayable per message via `getMessageEvents` (`:712, 898-…`, ordered by `created_at ASC`). Critical events (`execution_complete`, `error`, `snapshot_ready`, `push_complete/error`) carry an `ackId` and are re-sent until acked. This is the one piece of pack §06 ("run events", "replay events") that is genuinely realized — but it lives in **per-DO SQLite**, not the durable Postgres + object-storage `runs/` model the pack envisions, so cross-session run history and `events.jsonl` artifacts do not exist.

## 7. Skills, policies, and MCP — what exists

- **Skills: static, image-baked.** Bundled `SKILL.md` files are copied into `.opencode/skills` at startup (`entrypoint.py:356-376`). They are **not** tenant/team/repo-scoped, not durable, not versioned, and not editable via UI. The pack's scoped skill store (`/skills/org|team|repo`) is **Implied but missing**.
- **Policies: Not present.** No `/policies` store, no org/team/repo/env policy files, no `PolicyFile` model.
- **MCP config: validated-but-unwired.** `src/lib/mcp-config.ts` validates user-supplied MCP servers (rejects shell metacharacters, path traversal, absolute paths — `validateMcpServers:260`), but has **zero production imports** (grep `from .*mcp-config` outside the file itself + tests is empty). It is the natural channel for agent tool/skill extension but is not connected to spawn.

---

## Storage map (current)

```mermaid
flowchart TB
  subgraph CP[Control plane - Cloudflare Worker]
    D1[(D1 Drizzle\nsession_index, audit_log,\ntenant_secret, provider_usage)]
    subgraph DO[SessionDO per session]
      SQ[(private SQLite\nsession, messages,\nevents append-only,\nartifacts, sandbox_state)]
    end
  end
  subgraph DP[Data plane - Modal]
    SBX[/workspace ephemeral FS/]
    SNAP[(Modal image snapshots)]
  end
  DO -->|spawn| SBX
  SBX -->|snapshot_ready| SNAP
  SBX -->|events over WSS| SQ
  classDef missing fill:#fdd,stroke:#900;
  OBJ[Object storage R2\nNOT PRESENT]:::missing
  MEM[Agent memory store\nNOT PRESENT]:::missing
  POL[Policy / Skill store\nNOT PRESENT]:::missing
  VEC[Vector index\nNOT PRESENT]:::missing
```

## Gap summary (Storage / Memory / Policies / Skills)

| Domain object (pack §06) | Status | Evidence |
|---|---|---|
| Metadata DB (Postgres tier) | Exists partially | D1 `app-schema.ts` (metadata only, no files/versions) |
| Run-scope store | Exists clearly | per-DO SQLite `session-do.ts:73-193` |
| Run events append-only + replay | Exists clearly | INSERT-only `session-do.ts:581`, `getMessageEvents:898` |
| Ephemeral sandbox disk | Exists clearly | `/workspace` `entrypoint.py:85`, `bridge.py:626-666` |
| Object storage (logs/diffs/screenshots) | Not present | no `r2_buckets`/`kv_namespaces` in `wrangler.jsonc` |
| `agent_artifacts(storage_key)` | Implied but missing | local `artifacts` = url pointer only `session-do.ts:147-154` |
| Vector index (semantic recall) | Not present | grep empty |
| Virtual filesystem abstraction | Not present | only real `/workspace` |
| `agent_files` / `agent_file_versions` | Not present | grep empty |
| Agent Memory store (read-only/proposed/writable) | Not present | grep empty |
| `memory_candidates` + approval flow | Not present | grep empty |
| Policy store (org/team/repo/env) | Not present | grep empty |
| Skill store (scoped, durable, versioned) | Implied but missing | static baked `SKILL.md` `entrypoint.py:356-376` |
| MCP config wiring | Exists partially | `mcp-config.ts` validated but unimported in prod |
| Snapshot cleanup cron + `session_snapshots` | Not present (dead) | `cron/repo-image-build.ts:287` references nonexistent table; cron unwired |
