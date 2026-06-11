# Rules for agents — staging area (→ graduates into AGENTS.md)

> These are the always-on rules we want active *every* session. They live here while they
> harden; once a rule has proven itself, it graduates into `AGENTS.md` (L0 memory) so it
> activates automatically. Marked **[staged]** until graduated, **[live]** once in AGENTS.md.

## Build rules

1. **[staged] A port is a bundle, not an interface.**
   `(interface, ≥1 real adapter, 1 fake adapter, 1 contract test, 1 fault catalog)`. Don't
   land a half-port. (ADR-0002)
2. **[staged] Definition of done = passing contract + fault tests, never prose.** Phrase
   tasks as "implement X that passes these tests." (ADR-0002)
3. **[staged] Never weaken a negative/fail-closed test to go green.** A registry tuned until
   everything passes is worse than none. After a hard pass, re-introduce a known fault and
   confirm red (handoff integrity check). (fault-catalog.md)
4. **[staged] The interface is stable; the adapter changes.** Swap vendors (Modal, LiteLLM)
   by writing a new adapter against the same interface — never by changing the core's shape.
   (ADR-0003, ADR-0004)
5. **[staged] Verify present-day platform facts against live docs, not memory** (Cloudflare
   DO observability export, Modal lifecycle, gateway routing). (recovered pack `06`)
6. **[staged] One credential mode, green end-to-end, before the next.** Never run two
   half-configured credential paths. (fault-catalog F4)

## Memory / continuity rules

7. **[staged] Repo docs are the source of truth (L1); memory stores point at them.** If a
   memory store disagrees with `docs/decisions/`, the repo wins and the store gets corrected.
   Cloud memory is at most a mirror, never the only copy. (ADR-0005)
8. **[staged] Write durable facts the session they're decided.** A decision → an ADR; an
   action → `action-log.md`; "where we are" → `current-state.md`. Don't leave it in chat.
9. **[staged] An out-of-context agent gets in context by reading L0 (AGENTS.md) → L1
   (`docs/decisions/`) before touching code.** (ADR-0005, ADR-0007)

## Candidate hooks (to investigate — harness-dependent)

> Kevin: the other agent can identify hooks; we haven't wired any yet. Candidates where a
> hook would enforce a rule automatically "on both sides":
- **Pre-commit / pre-PR:** block if a touched `src/lib/<port>/` has no matching contract +
  fault test (enforces rule 1).
- **Session start:** surface `current-state.md` + open decisions (enforces rule 9).
- **Conformance gate in CI:** the registry red-build is already this for ports; extend to
  the bridge `protocol.json` parity (fault-catalog F5).
