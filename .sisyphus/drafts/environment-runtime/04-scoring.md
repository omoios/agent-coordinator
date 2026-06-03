# Scoring — Environment Profiles

## Criteria

| # | Criterion | Score | Evidence |
|---|-----------|-------|----------|
| 1 | **CRUD Entity** — environment_profile, _version, _issue tables + API + SDK + page | 8 | Full entity exists. All CRUD operations work. Version tracking on create/update. |
| 2 | **Org/Team Scoping** — Profiles scoped within tenant, optional team binding | 9 | Org-filtered queries. Optional `teamId` validated in-org. |
| 3 | **Runtime Effect** — doSpawn reads profile and threads to Modal | 0 | doSpawn never reads the profile. **Zero runtime effect.** |
| 4 | **Warm Images** — repo_images table, build cron, completion callback | 0 | Table doesn't exist. Cron references wrong DB. Unwired. |
| 5 | **Validation** — Validation runs, _issue writing, status flipping | 1 | _issue table is dead. validationStatus only via manual PUT. |
| 6 | **Autodiscovery** — Detective/Builder/Verifier agents | 0 | Not started. |
| 7 | **Docker Strategy** — Digest-pinned bases, sidecar model | 0 | Not started. |
| 8 | **Repo Validation** — Repo fields joined to installation_repository | 2 | Free strings, no FK validation. Same pre-fix pattern as secrets. |

**Overall**: **2.5/10** (weighted: Runtime Effect is the critical gap at 40% weight)

## Target: 9.5+

| Fix | Expected Delta |
|-----|----------------|
| doSpawn reads profile (THE CORE GAP) | +4.0 |
| Warm image table + cron | +1.5 |
| Validation + _issue writing | +0.8 |
| Autodiscovery | +0.5 |
| Docker strategy | +0.3 |
| Repo validation | +0.2 |
| **Projected** | **~9.8/10** |
