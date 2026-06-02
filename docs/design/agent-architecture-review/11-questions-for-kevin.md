# Questions for Kevin

> Unresolved product/architecture decisions that materially change what gets built and in what order. Each is phrased so an answer unblocks a concrete next step. Grounded in the verified gap between the current code and the architecture pack.

## Provider strategy

1. **Is Modal the only sandbox provider for v1, or is multi-provider a real near-term requirement?** Today Modal is hardwired into the DO and the Modal SDK is imported directly in the data plane (no `SandboxProvider` interface). If Modal-only is acceptable for v1, the seam can be a thin refactor done lazily; if Docker/Daytona/K8s are coming, the interface should land before more Modal-specifics accrete in the ~2,000-line DO. *(Pack 03 makes provider-neutrality the central principle; the code does the opposite.)*

2. **Do you want a local Docker provider as a development/debugging tier?** The pack recommends building Docker first to debug the architecture cheaply. The project jumped straight to Modal. Worth it now, or skip?

## Run contract & token model

3. **Should the sandbox keep receiving config pushed at spawn (env vars + `SESSION_CONFIG`), or move to the pack's pull-the-contract model with a signed, short-TTL, capability-scoped run token?** The current token is two opaque UUIDs with no `exp`/`run_id`/`capabilities` and is not rotated on retry. This decision gates revocability, per-run least privilege, and the JIT secret-delivery design — and it is the anchor that environments/policies/preferences/evals all attach to.

## Secrets & BYOK

4. **Is BYOK going to stay direct env-var passthrough, or do you want a model proxy?** Direct passthrough is simplest and is what exists; a proxy is the only way to centrally enforce tenant/model limits, meter, redact, and fail over — and to do BYOK without changing the runtime. This is a real fork: building environments/usage limits on top of direct passthrough is throwaway work if a proxy lands later.

5. **Should `provider_usage` ever block a run (spend caps), or remain post-hoc accounting only?** Today it is written after the fact on `step_finish`; there is no pre-call gate. Enforcement realistically requires the model proxy from Q4.

## GitHub isolation

6. **What is the intended tenant→repo entitlement model — one shared GitHub App across all tenants, or per-tenant installations?** The current code mints write tokens by `(owner, repo)` with no org check, which is exploitable under a single shared App. The fix (entitlement tables + checks) is a Tier-1 blocker, but the exact model (per-tenant App install vs a shared App + an allowlist) changes the schema and the connect flow.

## Domain placement

7. **Where should EnvironmentProfile, PolicyFile, PreferenceProfile, and Memory live — D1 (Drizzle), per-DO SQLite, or a new store (e.g. R2-backed markdown + a `agent_files` table)?** None exist today. The pack proposes a Postgres tier for markdown/versions + object storage for artifacts + a vector index. Cloudflare has no managed Postgres or vector index bound here (D1 + DO SQLite only, no R2/KV). This is a platform decision: stay D1+R2, or introduce an external Postgres/vector store?

8. **Is agent memory in scope at all for the first multi-tenant beta, and if so, must the propose→approve gate be present from day one?** The pack treats unguarded shared memory as a safety risk. If memory is post-beta, the storage decision in Q7 can be deferred.

## UI / product

9. **Which package is the canonical product UI — `packages/web` (real SDK, thin) or `packages/chat` (polished cards, mock-default)?** They share no components or theme and are effectively two prototypes. The answer determines whether we de-mock `chat` onto the real event stream or port `chat`'s card library into `web`.

10. **Which of the five pages are in scope for the beta?** Only Chat Workspace exists (partial). Diff/PR Review and Agent Rules/Environment are entirely missing and need new backend resources (PR concept, environment profiles) before they can be built. Is a beta “chat + run history” only, or does it need the review/rules pages?

## Evals

11. **Are evals in scope for the beta?** None exist (only a `smoke_test` event). If yes, the cheapest start is command + diff/path evals bound to repo/environment (no grader model). If no, this whole pack domain can wait.

## Lifecycle

12. **Should idle sessions snapshot and resumes restore?** The Modal warm/snapshot/restore endpoints are built but never called from the control plane. Wiring them is small but implies a cost/UX model (how long before snapshot, when to evict) worth confirming.
