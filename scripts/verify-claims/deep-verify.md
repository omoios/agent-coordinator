# deep-verify — the ultrathink + orchestrate pass

The static/test/build tiers (`verify-claims.sh`) prove the code **compiles and its
tests pass**. They cannot judge whether a slice is *wired end-to-end* or silently
degraded — that needs reading + reasoning. This pass adds that depth by
**orchestrating subagents**: one read-only `explore` agent per major-change slice,
each forced to return a structured verdict, all in parallel.

## The pattern (ultrathink + orchestrate)

- **ultrathink** = the two reasoning ends you (the driving agent) own:
  **decompose** "everything works" into independent slices, and **synthesize** the
  returned verdicts into one answer + a residual-risk list.
- **orchestrate** = the deterministic middle: a single `eval` workflow that runs
  `parallel(agent(...))` — N subagents concurrently, each verifying one slice.

```
decompose (you)  →  parallel(agent × N) (orchestrate)  →  synthesize (you)
```

## Run it

The slice set lives in `deep-verify-slices.json` (`{ slice-name: brief }`). Drive it
from an `eval` cell:

```python
import json
SLICES = json.loads(read("scripts/verify-claims/deep-verify-slices.json"))

VERDICT_SCHEMA = {
  "type": "object",
  "properties": {
    "area": {"type": "string"},
    "verdict": {"type": "string", "enum": ["WORKS", "PARTIAL", "BROKEN"]},
    "evidence": {"type": "array", "items": {"type": "string"}},
    "gaps": {"type": "array", "items": {"type": "string"}},
    "residual_risk": {"type": "string"},
  },
  "required": ["area", "verdict", "evidence", "gaps", "residual_risk"],
}

PREAMBLE = ("Deep-verify ONE slice of agent-coordinator. The static greps + full "
  "vitest suite + typecheck already PASS — your job is the deeper question: is this "
  "slice wired end-to-end, or is something stubbed / fake / silently degraded that a "
  "grep would miss? Read the named files. Return WORKS / PARTIAL / BROKEN with "
  "file:line evidence, named gaps, and real residual risk. Do NOT edit.\n\nSLICE: ")

def verify(a, b):
    return agent(PREAMBLE + b, agent_type="explore", schema=VERDICT_SCHEMA, label=a)

verdicts = parallel([(lambda a=a, b=b: verify(a, b)) for a, b in SLICES.items()])
```

Then synthesize: tally `WORKS/PARTIAL/BROKEN`, list every gap + residual risk, and
append the section to `docs/handoff/claim-evidence-<date>.md`.

## Why subagents (not one big read)

The slices are independent and read-heavy. A parallel fan-out is faster and keeps
each agent's context small + focused, so each verdict is deep rather than shallow.
`explore` agents are **read-only** — they investigate and report; they never edit.
The orchestrator applies any fix (or, for deliberate-v1 gaps, records them as
findings rather than "fixing" a design decision).

## Reading the verdicts

- **WORKS** — wired end-to-end, real (not fake) adapters, covered by a real test.
- **PARTIAL** — works, but carries a named gap (often a deliberate v1 choice or a
  CI-coverage hole). Read the gap; decide fix-now vs backlog.
- **BROKEN** — the slice does not do what it claims. Fix before shipping.

A PARTIAL is not a failure of the workflow — it is the workflow doing its job:
surfacing the exact residual risk a green test suite hides.
