# Environment Profiles (Full Lifecycle) — Implementation Plan

## Status: ⚠️  Pre-Implementation (Design Complete)

**Build status**: ~40% done. CRUD entity exists (tables, API, SDK, page). **Zero runtime effect** — `doSpawn` never reads a profile. Plus warm images, autodiscovery, and docker strategy unbuilt.

### Documents

| # | Document | Coverage |
|---|----------|----------|
| 1 | [Surface Mapping](01-surface-mapping.md) | All env surfaces: schema, CRUD, SDK, web page, spawn path, cron |
| 2 | [Flow Analysis](02-flow-analysis.md) | Create/update/delete flows, spawn read path (currently missing), warm-image build flow |
| 3 | [Gap Analysis](03-gap-analysis.md) | 6 verified gaps with severity, root cause, fix direction |
| 4 | [Scoring](04-scoring.md) | 6 criteria, current score, target 9.5+ |
| 5 | [Design & Roadmap](05-design-and-roadmap.md) | Design decisions, wave plan, effort |
| 6 | [Parallelization & Coordination](06-parallelization.md) | What can run in parallel with other subsystems |

### TL;DR

1. ✅ **Environment profile entity** — Schema, CRUD, API, SDK, web page
2. ✅ **Version tracking** — `_version` table auto-written on create/update
3. ✅ **Org/team filtering** — Scoped within tenant
4. ❌ **`doSpawn` reads profile** — **THE CORE GAP**: profiles exist but do nothing at spawn time
5. ❌ **Warm image builds** — `repo_images` table absent; cron reads wrong DB; unwired
6. ❌ **Autodiscovery agents** — No Detective/Builder/Verifier
7. ❌ **Validation/issue writing** — `_issue` table is dead; `validationStatus` only via manual PUT
8. ❌ **Docker image strategy** — No digest-pinning, no sidecar/workspace split

**Design refs**: `docs/design/background-agent-platform/06-environments-and-docker/environment-profiles.md`, `06-environments-and-docker/environment-autodiscovery.md`, `06-environments-and-docker/docker-image-strategy.md`
