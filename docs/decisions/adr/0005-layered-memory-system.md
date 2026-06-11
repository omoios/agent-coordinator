# ADR-0005 — Layered memory; repo docs are the source of truth

- **Status:** Proposed — **DRAFT, confirm**
- **Source:** Kevin 2026-06-05
- **Date:** 2026-06-05

## Context

We keep losing context across agents and sessions. A retrospective pack nearly evaporated
in a zip; an agent built `SANDBOX_RUNTIME=controller` with no idea of our decisions; the
"why" lived in one giant chat. Kevin tried memory **cloud-only** — "big bad move." He wants
a **layered** memory he can be adamant about and reference constantly.

## Decision (proposed shape — confirm tiers)

Layered, with the durable tier in the repo:

| Tier | Where | Holds | Lifetime |
|---|---|---|---|
| **L0 — Always-on** | `AGENTS.md` | The hardened rules + the current-state pointer | every session, auto |
| **L1 — Source of truth** | `docs/decisions/` + `docs/design/` (this packet) | ADRs, action log, fault catalog, current state | permanent, in git |
| **L2 — Index/recall** | local memory store (claude-mem / Hindsight, **local**) | searchable session history, "I remember that" cross-refs | durable, machine-local |
| **L3 — Raw capture** | exported chat sessions, zips, voice transcripts | the firehose, mined into L1/L2 then archived | archive |

Rules:
- **L1 (repo docs) is authoritative.** Memory stores *point at* it; they don't replace it.
  If L2 and L1 disagree, L1 wins and L2 gets corrected.
- **Cloud is at most a mirror, never the only copy.** The local + in-repo copy is canonical.
- New durable facts get written to L1 (an ADR or the action log) the same session they're
  decided — not left in chat.

## Realization (2026-06-05) — the learnings layer is built

L1 now has a concrete **learnings sub-layer** (Kevin's "recent-hot / old-archived, LLM-updated"
idea):
- `docs/decisions/learnings.md` — **hot** store, ~20 most-recent durable lessons, loads each
  session. Distinct from decisions (`adr/`) and actions (`action-log.md`).
- `docs/decisions/learnings-archive/YYYY-MM.md` — **cold**, loaded on demand only. Overflow
  rotates down monthly so the hot context stays small without losing the record.
- **Milestone trigger (not yet wired):** on a tagged milestone, an LLM pass appends new
  learnings, rotates overflow, updates `current-state.md` + `action-log.md`. Until the hook
  exists, done by hand at session end. Candidate hooks in `rules-for-agents.md`.

## Harness caveat (load-bearing) — see learnings L-009

**Claude Code loads only `AGENTS.md`** (the `CLAUDE.md` symlink); the `.opencode/rules/*.md`
blocks auto-load in **OpenCode only**. So a fresh Claude Code instance has the rules as a
*pointer*, not inlined. When "moving the rules over + resetting the instance," the
architectural-rules content must be reachable from AGENTS.md's body or an explicit read step,
or the reset instance won't carry the charter. This packet is harness-neutral by design.

## Consequences

- An out-of-context agent can be made in-context by reading L0 → L1, in order, before code.
- Open — **D-c:** confirm the exact tiers and which local store backs L2. Today: Claude Code
  → claude-mem (local transcripts) + a file-memory bank; OMP → Hindsight. Decide whether to
  consolidate or keep split-brain with L1 as the join.
