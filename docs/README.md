# docs/

Brief summaries of documents in this directory. When a new doc is added, add an
entry here with a one-line description.

**New here?** Start with the [**project README**](../README.md) (what it is + the live demo), then
[`../CODEBASE_MAP.md`](../CODEBASE_MAP.md) (navigation map for the entire codebase) and the design
rationale in [`decisions/`](./decisions/). For internal status — what is **actually built vs. planned** —
the working list is [`gaps-and-issues/`](./gaps-and-issues/).

---

| File | Summary |
|------|---------|
| `background-agent-design-chatgpt.md` | Original ChatGPT conversation that seeded the background-agent platform design |
| `capability-roadmap.md` | Feature roadmap — what's built, in progress, and planned |
| `chat-app-plan.md` | Architecture plan for the chat app (packages/chat) |
| `consumer-saas-example.md` | Downstream consumer pattern — how a SaaS would use the agent-coordinator |
| `control-plane-design.md` | Design doc for the Cloudflare Worker control plane |
| `debugging.md` | Debugging strategies and common issues |
| `demo.md` | Demo walkthrough script |
| `deploying.md` | Day-to-day deploy / "push it up" runbook (assumes first-time setup is done) |
| `getting-started.md` | First-time end-to-end setup: control plane → Modal → sandbox → OpenCode → LLM |
| `github-workz-auth-setup.md` | Setup guide for GitHub OAuth + Better Auth |
| `isolation-policy.md` | Multi-tenant isolation design and invariants |
| `platform-definition-of-done.md` | Definition of done for platform work |
| `real-modal-loop-status.md` | Status of real-mode Modal integration work |

### Subdirectories

| Directory | Summary |
|-----------|---------|
| `decisions/` | **START HERE — the living source of truth for the hexagonal cutover.** `why-cutover.md` (why + what NOT to do) → `current-state.md` → `adr/`. Its `README.md` has the full **map of where every doc is**. |
| `adr/` | Architecture Decision Records (legacy top-level; the active ADRs live in `decisions/adr/`) |
| `design/` | Design pack + the recovered `architecture-retrospective/` (M1–M7, conformance model, port registry) |
| `gaps-and-issues/` | **Catalog of all known gaps, missing backends, un-wired features, and architectural debt** — most actionable docs |
| `handoff/` | Session handoff documents |
| `archive/` | Retired research notes + superseded scratch docs (kept for provenance, not authoritative) |
| `references/` | Deep-dive reference docs (01–05: DO, spawn flow, bridge protocol, etc.) — [reading order](./references/README.md) |
| `runbooks/` | Operational debugging procedures — [index](./runbooks/README.md) |
| `upstream-reference/` | Upstream reference materials (vendored; different product/naming — not authoritative for this repo) |

---

## Documentation conventions

These docs are **topic-first** (organized by subsystem), and each doc declares its **kind of truth**
with a visible status banner so a reader who deep-links to any leaf file knows what they're looking at
without having to trace back to a parent README. The convention was set by the
[2026-06-05 docs state audit](./gaps-and-issues/2026-06-05-docs-state-audit.md).

**Status-banner legend** — every state-bearing doc opens with one of:

| Banner | Means |
|--------|-------|
| `> **Status:** Target design …` | The intended system. **Not** a description of current code. |
| `> **Status:** As-built review …` | Point-in-time analysis of the real codebase. Verify against the tree. |
| `> **Status:** Proposed design …` | Designed, awaiting/under implementation. Not current reality. |
| `> **Status:** Open questions …` | Unresolved — do not read as settled. |
| `> **Status:** Current-state snapshot …` / `Status snapshot …` | Dated; allowed to go stale. |

**Writing rules** (keep these so the topic-first structure stays legible without new folders):

1. **Present tense = implemented reality only.** If it isn't shipped, write *will*, *should*, *target*, or *planned*.
2. **Every state-bearing doc opens with a `> **Status:**` banner** (see legend). Visible prose, never frontmatter-only.
3. **Unresolved items live in a marked place** — `design/background-agent-platform/13-active-explorations/` or an `## Open Questions` section — never buried mid-paragraph in a target doc.
4. **One authoritative list per concern.** When two docs cover the same gaps/roadmap, the living one says so at the top and the other points to it. (The living gap list is `gaps-and-issues/`.)
5. **Status snapshots carry a date and a "verify against the tree" note** — they are allowed to decay, so say so out loud.
6. **At each directory level, scope narrows.** Parent `README` orients; leaf files add detail and never silently contradict the parent.