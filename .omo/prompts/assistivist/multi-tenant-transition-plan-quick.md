# Multi-Tenant Model Transition — Plan Generator Prompt (Quick Version)

Compact version for direct Plan agent invocation. Paste into a fresh session.

---

```markdown
Design a phased implementation plan for transitioning agent-coordinator to full
multi-tenant model provider support. Read the 9 Sisyphus draft documents at
`.sisyphus/drafts/multi-tenant-model-provider/` first — they contain surface
mapping, flow analysis, 13 verified gaps, adversarial scoring (current 3.94/10),
design alternatives, and authorization boundaries. Also reference branch
`multi-tenant-model-analysis` for partial fixes.

The plan must address 5 outcomes:
1. **Provider-neutral credential injection** — any provider's API key injected
   into any sandbox
2. **Repo-scoped secret filtering** — exclusion lists + repo-private secrets
   via `tenant_secret` schema extension
3. **Observability & conflict detection** — structured logs for credential
   injection, provider selection, prompt routing
4. **Eliminate shared-key SPOF** — Modal `llm-secrets` must not silently
   override tenant keys
5. **Production-grade error surfaces** — clear failures, not silent degradation

Tech stack: TypeScript Cloudflare Worker (D1 + Durable Objects + Better Auth) +
Modal Python infra + sandbox-runtime (Python/JS). Providers: Anthropic, OpenAI,
Fireworks, Google, Groq, OpenRouter, DeepSeek, Together, Z.ai, Ollama Cloud.

For each outcome, specify: milestones, concrete file changes, test approach,
risks. Phase plan with atomic tasks, test gates between phases, and rollback
strategy. Use `write-auth --smoke <model>` as the primary smoke test mechanism.
Output structured plan with dependency graph, verification matrix, and checklist.
Each phase must be independently testable and revertible.
```
