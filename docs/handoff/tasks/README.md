# ACP cutover — dispatch packets

Three agent-ready work orders that implement `../acp-durable-transport-design.md`.
**Read that design doc's §0 first** — it is the binding contract (system wiring,
the inter-agent seam, and the gate each task must ship). These packets are the
per-agent slices; the design doc is authoritative on any conflict.

## Dispatch order (dependencies are real)
```
T1  durable ACP transport      ── no deps ── LANDS FIRST (exports the seam T2/T3 import)
      │
      ├──▶ T2  DO ACP integration      (depends on T1; serializes on session-do.ts)
      └──▶ T3  sandbox runtime + min Modal (depends on T1; parallel with T2)
                    │
                    └──▶ T4  MCP provisioning (depends on T2; later — packet TBD)
```
- **T1 must land first** — it exports `DurableFrameTransport`, `isCritical`,
  `durableAcpStream` (design §0.2). T2/T3 build the wrong thing without them.
- **T2 ∥ T3** can run concurrently (different files). T2 touches `src/do/session-do.ts`
  (the most-contended file) — serialize any other session-do.ts work behind it.
- **T4** (MCP provisioning + Secrets resolution) follows T2; packet to be written then.

## Every task, non-negotiable (design §0.3–§0.5)
- Keep the **standing gate suite** green (§0.3).
- **Update the allow/forbid-list gates** for any new adapter (composition-root,
  registry, adapter-coverage) — an unlisted adapter silently escapes them.
- **Ship the new invariant's gate** (§0.4) — the task is not done without it.
- **Handoff-integrity ritual** (§0.5): re-introduce the fault, confirm the gate
  goes red, before claiming done.

## Guiding principles (Kevin, 2026-06-07)
Simple before complex · make it work reliably · know it works (a gate, not prose) ·
local-first then cloud (same code, swapped adapters). See `../open-questions-and-notes.md`.
