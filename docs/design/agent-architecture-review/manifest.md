# Manifest

> **Status:** As-built review — point-in-time analysis of the current codebase. Verify against the working tree; the living, authoritative gap list is `docs/gaps-and-issues/`.

This is the only summary of filesystem changes. All review output is contained under `docs/design/agent-architecture-review/`. No source/application/config/schema/migration/Docker file was created, edited, or deleted.

This review compares the codebase to the COMPLETE design pack at `docs/design/background-agent-platform/`, produced per its `prompts/codebase-architecture-review-prompt.md` via a 6-specialist fan-out + coordinator (10/10 cross-checks hold).

## Refresh — 2026-06-02

The review outputs were **re-verified against the current codebase** (~15h+ after the original audit) via a 5-way subsystem fan-out (data layer · model access · auth/keys/security · sandbox/runtime/env · product/evals/obs). The codebase had advanced substantially in the interim, so the following review docs were edited **in place** to current state (original audit preserved in git history on branch `docs/architecture-review-complete-pack`):
- `final-report.md` — rewritten to verified current state (roadmap rollup, corrected alignment table, what-flipped-to-built, remaining gaps, answered questions).
- `current-architecture.md` — stale claims corrected inline with `⟦2026-06-02⟧` markers (the Mermaid diagram is left as the original snapshot).
- `gaps-and-risks.md` — authoritative status-delta table prepended; per-item prose retained for evidence.
- `subsystem-map.md` — corrected maturity-delta table prepended; original table + diagram retained.
- `recommended-next-slices.md` — per-slice `⟦Status 2026-06-02⟧` headers added (Slices 1/4/5 done; 2/3/6 partial; 7 not started).

Headline flips since the original audit: PostgreSQL + durable run store (Slice 4) **built**; model gateway + run-scoped virtual keys (Slice 6) **built**; API-key scopes + rate limit + expiry **built**; GitHub org→repo entitlement (Slice 1) **built** (shadow default); teams/RBAC **added**; all 5 product pages **routed**. Still open: signed AgentRunContract, SandboxProvider adapter (Modal hardwired), environment-profiles-in-a-run, evals, memory. No `src/` application/config/schema/migration file was modified by this refresh — only the review docs in this directory.

## Required review outputs
- `docs/design/agent-architecture-review/current-architecture.md`
- `docs/design/agent-architecture-review/final-report.md`
- `docs/design/agent-architecture-review/gaps-and-risks.md`
- `docs/design/agent-architecture-review/recommended-next-slices.md`
- `docs/design/agent-architecture-review/subsystem-map.md`
- `docs/design/agent-architecture-review/manifest.md` (this file)

## Specialist notes (`_agent-notes/`)
- `docs/design/agent-architecture-review/_agent-notes/1-frontend.md`
- `docs/design/agent-architecture-review/_agent-notes/2-backend.md`
- `docs/design/agent-architecture-review/_agent-notes/3-data.md`
- `docs/design/agent-architecture-review/_agent-notes/4-security.md`
- `docs/design/agent-architecture-review/_agent-notes/5-agent-runtime.md`
- `docs/design/agent-architecture-review/_agent-notes/6-product.md`
- `docs/design/agent-architecture-review/_agent-notes/coordinator-verification.md`

## Setup (per task instructions, outside the review output)
- Extracted `background-agent-complete-design-pack.zip` -> `docs/design/background-agent-platform/` (input pack; not modified).
