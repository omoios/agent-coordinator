# Documentation State Audit — 2026-06-05

> Produced by the `documentation-state-auditor` skill. Scope: the entire `docs/` tree
> (218 markdown files) plus `.sisyphus/plans/`. Goal: make the *kinds of truth* — what
> **exists now** vs. what is **planned** vs. what is **unresolved** — legible with the
> lightest structure that fits the project.

## Overall Assessment

**Confusion risk: MEDIUM.**

This is not a neglected docs tree. It already has real orientation infrastructure — a top-level
`docs/README.md` index, a strong `docs/design/README.md` front door with an explicit reading order,
and a `gaps-and-issues/` catalog with per-entry status markers. The bones are good.

The risk is not *missing* structure; it is **collision between three overlapping truth systems**
that all describe the same product at different times:

1. **Target design** — `docs/design/background-agent-platform/` (84 files): what we *want*.
2. **As-built review** — `docs/design/agent-architecture-review/`: what *diverges*.
3. **Live gap catalog** — `docs/gaps-and-issues/` (49 files): what is *still broken/missing*.

A new reader landing in the design pack cannot reliably tell, file by file, whether a present-tense
sentence describes shipped behavior or an aspiration. That is the core issue, and it is concentrated
in a few predictable places rather than spread evenly.

## What Readers Will Misread

- **The design pack reads as built.** `docs/design/background-agent-platform/02-architecture/*`,
  `05-sandboxes-and-agent-controller/*`, and `07-storage-memory-policies-skills/*` describe systems
  in the present tense, but several (storage/memory/policy/skills subsystems, swappable providers)
  are **target-state, not implemented**. The folder is correctly labeled "Reference / target" in the
  index — but a reader who deep-links to a leaf file loses that framing.
- **Two gap analyses, unclear precedence.** `docs/design/agent-architecture-review/gaps-and-risks.md`
  and `docs/gaps-and-issues/gaps-and-issues.md` both enumerate gaps. The review is a point-in-time
  design artifact; the catalog is the *living* list. Nothing at the top of either says which is
  authoritative *today*. (The catalog is — it has dated, per-entry status markers.)
- **Status-snapshot docs masquerade as evergreen.** `docs/real-modal-loop-status.md`,
  `docs/capability-roadmap.md`, and `docs/gaps-and-issues/remaining-to-100.md` are point-in-time
  status, but sit beside evergreen runbooks (`debugging.md`, `deploying.md`) with no visual signal
  that they decay.
- **`handoff/` is session-scoped history presented as docs.** `docs/handoff/*` are valuable but are
  *narrative history*, not current-state reference. A new reader can mistake the latest handoff for
  "the current state of the project."
- **Two deploy guides, indistinguishable by name.** `docs/deploying.md` (day-to-day push) and
  `docs/deployment-guide.md` (first-time end-to-end setup) are *complementary* and cross-reference
  each other — but the filenames don't reveal the split, so readers open the wrong one first.
- **Upstream vs. ours.** `docs/upstream-reference/*` is vendored upstream material (different
  product naming, `OPENAI_MODELS.md`, etc.). It's correctly namespaced, but a search hit there can
  be mistaken for this repo's own docs.

## Best-Fit Methodology

**Topic-first with explicit status sections inside each doc** (the skill's third methodology) —
*not* a `current/ target/ questions/` directory split.

Why: the project is **mature and large**, readers navigate by subsystem (auth, sandboxes, secrets,
data boundary), and implementation + design genuinely need to live close together by topic. A
time-horizon directory split would shatter each subsystem across three folders and multiply
maintenance cost across 218 files — the opposite of the "smallest change" principle.

What it gains: readers keep the existing, working topic tree and the good index docs.
What it gives up: it depends on **writing discipline** — every mixed doc must carry a visible
status header. That discipline is enforced by the Writing Rules below, not by folders.

## Reader Path (progressive disclosure)

The current tree **mostly supports** progressive disclosure: `docs/README.md` →
`docs/design/README.md` → pack `README.md` → leaf is a legible path. Two gaps:

1. **Leaf files don't carry their state.** Orientation lives only at the branch `README.md`; once a
   reader deep-links past it, the framing is gone. Fix with a one-line status banner per doc (cheap).
2. **No single "what is true *right now*" entry.** The reader path explains the *design*, but the
   fastest answer to "what actually works today?" is scattered across `capability-roadmap.md`,
   `remaining-to-100.md`, and the gap catalog. A short `docs/CURRENT-STATE.md` (or promoting the gap
   catalog's role) would anchor it.

## Concrete Changes

**Done in this pass (safe, mechanical):**
- ✅ Removed `docs/.DS_Store` (junk).
- ✅ Removed `docs/design/background-agent-platform/07-storage-memory-policies-skills.bak/` — a
  superseded flat draft (not git-tracked), fully replaced by the live `subsystems/` structure.

**Recommended next (in priority order):**
1. **Add a one-line status banner to every design-pack and status doc.** Format:
   `> **Status:** Target design — not yet implemented.` / `> **Status:** Current as of YYYY-MM-DD.`
   Start with the highest-misread files listed above. This is the single highest-leverage change.
2. **Declare authority between the two gap analyses.** Add one line at the top of
   `agent-architecture-review/gaps-and-risks.md`: *"Point-in-time review (2026-06-XX). The living,
   authoritative list is `docs/gaps-and-issues/`."*
3. **Mark the status-snapshot docs as decaying.** Prefix `real-modal-loop-status.md`,
   `capability-roadmap.md`, and `remaining-to-100.md` with a dated `> **Status snapshot — verify
   against the working tree.**` banner.
4. **Label `handoff/` as history.** Add a `docs/handoff/README.md`: *"Session handoff narratives, in
   time order. History, not current-state reference — for what's true now, see `docs/README.md`."*
5. **Rename the deploy guides for legibility** (optional): `deploying.md` → `deploy-runbook.md`,
   `deployment-guide.md` → `deploy-first-time-setup.md`. Keep the existing cross-references.
6. **Add a top banner to `docs/upstream-reference/README` (or a stub)**: *"Vendored upstream
   material. Different product/naming. Not authoritative for this repo."*

None of items 1–6 move topic content or break links; they add visible state where prose currently
hides it.

## Writing Rules

Keep these going so the topic-first structure stays legible without new folders:

1. **Present tense = implemented reality only.** If it isn't shipped, write `will`, `should`,
   `target`, or `planned`.
2. **Every design/status doc opens with a one-line `> **Status:**` banner** (Target / Current as of
   DATE / Snapshot). Visible prose, never frontmatter-only.
3. **Unresolved items live in a marked place** — `13-active-explorations/` in the pack, or an
   `## Open Questions` section — never buried mid-paragraph in a target doc.
4. **One authoritative list per concern.** When two docs cover the same gaps/roadmap, the living one
   says so at the top and the other points to it.
5. **Status snapshots carry a date and a "verify against the tree" note** — they are allowed to go
   stale, so say so out loud.
6. **At each directory level, scope narrows.** Parent `README` orients; leaf files add detail and
   never silently contradict the parent.
