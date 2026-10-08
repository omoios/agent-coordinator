# Parallelization & Coordination — Environment Profiles

## Parallel Execution

| Wave | Can run with | File overlap |
|------|--------------|--------------|
| Wave 1: doSpawn reads profile | API Key Wave 1-2, Identity Wave 1 | `src/do/session-do.ts` (HIGH) |
| Wave 2: Warm images + cron | Governance Wave 1, Identity Wave 2 | `src/index.ts` (MEDIUM), cron file |
| Wave 3: Validation + issues | API Key Wave 3, Governance Wave 2 | `src/index.ts` |
| Wave 4: Detective agent | Anything | NEW files only |
| Wave 5: Builder + Verifier | After Wave 4 | NEW files only |
| Wave 6: Docker + repo validation | After Wave 1 | `src/db/app-schema.ts` |

## File Contention

| File | Waves | Risk |
|------|-------|------|
| `src/do/session-do.ts` | 1 | HIGH — doSpawn/createConfig is the most-edited function in the codebase |
| `src/index.ts` | 2, 3 | MEDIUM — cron export + validate route |
| `src/db/app-schema.ts` | 2, 6 | LOW — new tables + columns |
| `src/cron/repo-image-build.ts` | 2 | MEDIUM — rewrite |

## Coordination Notes

- **Wave 1 is the single highest-impact item in the entire priority plan** — Env profiles exist but do nothing. This fixes that. It's also the only wave with HIGH file contention on `session-do.ts`.
- **Coordinate Wave 1 with Sandbox Wave 1** — Both touch `doSpawn`. Env Wave 1 should merge first (adds profile reading), then Sandbox Wave 1 (extracts provider interface). The provider extraction will naturally include the profile-reading code.
- **Waves 4-5 (autodiscovery) create new files only** — No coordination needed. Can happen in parallel with everything.
- **Wave 2 is currently referencing a non-existent table** — Don't merge without creating `repo_images` first.
