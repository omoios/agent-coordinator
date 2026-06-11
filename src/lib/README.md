# src/lib — Hexagonal Port/Adapter Layer

Every external dependency in the agent platform is a **port**: an interface, at least one real adapter, one in-memory **Fake** adapter, a shared contract test, and a **fault catalog** (enumerated failure modes with typed-error-or-notify semantics). Ports are grouped into 5 planes and stored by subdirectory; the shared port infrastructure lives in `ports/` (the conformance `registry.ts` + the `disruptor.ts` fault injector).

The **composition root** is `controller/create-controller.ts` — the one file that imports concrete adapters and wires them into the controller. This constraint is enforced at build time by `scripts/check-composition-root.ts`: importing an adapter anywhere else in `src/` fails the build. Every port is also required to have a fake + non-empty faults, enforced by `test/ports/conformance-registry.test.ts`.

## Port directories (15 subdirectories, 16 registered ports)

| Directory | Port(s) | Purpose |
|---|---|---|
| `sandbox/` | SandboxProvider, SandboxBridge | Compute lifecycle (Modal, Daytona, LocalProcess); sandbox-side bridge protocol |
| `agent/` | CodingAgent | Agent runtime (OpenCode, ACP, direct LLM loop) |
| `controller/` | EventSink | Controller + `create-controller.ts` (the composition root); event persistence |
| `transport/` | TransportChannel | WebSocket, SSE+POST, in-process channel |
| `session/` | SessionStateLog | DO-SQLite / Postgres session state + event log |
| `record/` | Repository | Durable record store (D1, Postgres) |
| `scm/` | SourceControl | Git operations (GitHub App + OAuth, GitLab) |
| `secrets/` | SecretsManager | Credential lifecycle (AES-GCM D1, KMS; mint/revoke) |
| `gateway/` | ModelGateway | LLM routing (LiteLLM, Bifrost, direct providers) |
| `identity/` | IdentityTenancy | Authentication, tenant resolution, authorization |
| `ingress/` | IngressTrigger | Request normalization (web, Slack, GitHub webhook, cron) |
| `blob/` | BlobStore | Artifact storage (Modal image store, R2) |
| `observability/` | Observability | OpenTelemetry tracing, metrics, structured logging |
| `metering/` | Metering | Usage tracking, quota enforcement, billing |
| `tools/` | ToolPort | MCP tool registry + invocation |

The 16th port (SandboxBridge) lives under `sandbox/local-bridge/` — it shares the sandbox directory because both bridge and provider operate on the same compute boundary.

## Related docs

- `docs/design/sandboxes-and-snapshots/port-catalog.md` — the full port inventory (interfaces, fault catalogs, adapter ladders, standards adopted)
- `docs/decisions/` — ADRs and cutover decision records
- `AGENTS.md` — project-level state and session continuity
