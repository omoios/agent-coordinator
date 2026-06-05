# Model Routing Policy

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Route examples

```txt
planning.deep
coding.default
coding.cheap
summarize.fast
eval.strict
review.security
```

## Routing inputs

- task type
- agent role
- tenant policy
- repo sensitivity
- budget remaining
- complexity
- eval strictness
- provider availability

## Example role mapping

```txt
Planner -> strong model
Searcher -> cheap fast model
Implementer -> coding model
Tester -> cheap coding/reasoning model
Reviewer -> strong reviewer model
Summarizer -> small model
```

## Controls

- max spend per run
- max spend per role
- fallback routes
- tenant disallowed models
- BYOK-only routes
- platform-key routes
