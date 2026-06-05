# Interaction Flows + Disruption Map

> **Status:** Proposed map (authored 2026-06-05). The ports in `./port-catalog.md`
> compose into a handful of canonical flows. This doc names every flow, every
> **seam** between ports, and — for each seam — the disruption to inject and the
> graceful-degradation invariant that must hold. The chaos layer + disruption
> suite (`src/lib/ports/disruptor.ts`, `test/integration/disruption.test.ts`)
> exercise the core flow's seams; the per-port fault suites + the conformance
> registry cover the rest.

## 1. Why map the interactions

A port passing its own contract test in isolation is necessary but not
sufficient — bugs live at the **seams**, where one port's output is another's
input under failure. "Figure out all the interactions, then figure out how to
disrupt them": enumerate the composed flows, then break each seam on purpose and
assert the system fails *closed* (typed error / notify) — never silent
corruption, never a crash, never a half-written run.

## 2. Flow A — birth of a run (Ingress → spawn → first prompt)

```
Ingress.verify+normalize                    [seam 1] bad sig / replay / malformed → reject, no session
   → Identity.authenticate+resolveTenant     [seam 2] expired cred / wrong tenant → 401, no spawn
       → Identity.authorize                  [seam 3] deny → 403, no spawn
   → SessionState.append(created)+enqueue     [seam 4] write race / cursor gap → ordered, no lost prompt
   → Controller.startRun(contract):
        ModelGateway.mintRunKey               [seam 5] 429 / quota → typed error, run not started, key not leaked
        SecretsManager.mint + get             [seam 6] missing / cross-tenant → fail CLOSED (never another tenant's secret)
        SandboxProvider.create                [seam 7] spawn fail / tunnel timeout → typed error, no half-sandbox, key revoked
        CodingAgent.startSession              [seam 8] agent boot fail → stop+destroy sandbox, no orphan
   → Transport.connect (sandbox dials in)     [seam 9] fatal handshake (401/410) → no retry storm; non-fatal → reconnect
   → Observability span over the whole flow   [seam 10] broken propagation → still completes (degrade telemetry, not the run)
   → Metering.meter(spawn)                    [seam 11] metering lag / double-count → idempotent, run unaffected
```

## 3. Flow B — a prompt turn (the event pump)

```
Controller.prompt(runId, content, model)
   → CodingAgent.prompt → stream<AgentEvent>  [seam 12] error mid-stream → `error` event CAPTURED, not lost
                                              [seam 13] never-idle hang → SSE/prompt timeout → terminal error
   → for each event: EventSink.append          [seam 14] append fails → surfaced; dup (run_id,seq) → idempotent
                                              [seam 15] non-monotonic seq → ordered at read, gap tolerated
   → Transport.send(critical) + ack            [seam 16] disconnect → re-sent until ack; duplicate → deduped
   → ModelGateway.complete (in sandbox)        [seam 17] context-length / 401 → typed error event, run survives
```

## 4. Flow C — snapshot / restore / reattach (durability)

```
Controller.snapshot(runId, reason)
   → SandboxProvider.snapshot → SnapshotRef     [seam 18] snapshot GC'd / cross-provider ref → typed error on restore
   → BlobStore.put(snapshot bytes) + pin        [seam 19] handle not persisted before death → durable handle FIRST, then stop
Controller.onHeartbeatLost(runId)
   → wait window ≥ provider reconnect ceiling   [seam 20] window < ceiling → race (FM4) → window is configurable, ≥ ceiling
   → provider.getStatus → reattach | restore    [seam 21] dead + no snapshot → cancel; dead + snapshot → restore
Controller.recoverOrphans (after restart)       [seam 22] T1 per-session only → needs the run registry (catalog §8.5)
```

## 5. Flow D — teardown (fail-closed cleanup)

```
terminal transition (complete | cancel | reclaim)
   → flush run to the EventSink/record           [seam 23] flush best-effort → on-ingestion writes mean no loss
   → revoke: gateway key, sandbox token, GitHub   [seam 24] revoke fails → log; creds are short-TTL anyway
   → SandboxProvider.stop → destroy               [seam 25] stop fails → force-stop; destroy idempotent
   → Metering.usageEvent(final)                   [seam 26] double-count on retry → idempotencyKey
```

## 6. The disruption invariant (every seam)

For each seam, inject the fault and assert exactly one of:
1. **Reject** — a typed error propagates; the caller can branch on it.
2. **Notify** — the failure surfaces as an `error`/status event the client sees.

…and NEVER:
- a thrown-and-swallowed crash that leaves the run in a half state,
- a silent success that hides the failure,
- a cross-tenant leak (seams 2, 3, 6 must fail **closed**),
- lost ordering / lost critical events (seams 14–16).

## 7. What the suite exercises now vs. catalogs

- **Exercised executable** (`test/integration/disruption.test.ts` over the core
  Controller flow, seams 7, 8, 12, 14): provider.create failure, agent boot
  failure, agent error mid-stream, sink append failure — each asserted to fail
  closed with no corruption. (Seam 13, never-idle hang, is NOT covered here — the
  in-memory controller has no prompt timeout; that defense lives in the SSE/agent
  tier with the real adapter, see §8.)
- **Per-port fault suites** cover the single-seam faults (seams 1–6, 9, 17–26)
  against each Fake.
- **Cataloged for the cloud rungs**: seams that only manifest with real adapters
  (real disconnect, real OOM, real snapshot GC) are listed in the fault catalog
  and become live tests when the real adapter lands (testing tier 3,
  `./architecture-ports.md`).
- **Fault catalog vs. executed:** `src/lib/ports/registry.ts` *catalogs* every
  port's faults; the per-port + disruption suites *execute* the Tier-0 subset.
  Not every cataloged fault is bound to a test yet (gateway 429/401, secrets
  expired/revoked, transport connect-faults are Tier-3 — live when the real
  adapter lands). The registry asserts catalog completeness, not execution
  completeness; binding each fault to a test is a tracked enhancement.

## 8. Findings surfaced by disruption (living list)

> The point of disruption is to *generate* "how it doesn't work" data. Findings
> the suite surfaces are recorded here (and become fix tasks or accepted
> trade-offs), not silently passed over. Initial entries from the core-flow run
> are appended by `test/integration/disruption.test.ts`'s assertions; see that
> file's comments for any seam that degrades less than gracefully today.

**Findings (current):**
- **Seam 8 — orphaned sandbox. ✅ FIXED.** `DoAgentController.startRun` wraps
  `agent.startSession` in try/catch and `provider.destroy(handle)`s the sandbox
  (best-effort) on failure before re-throwing — so a failed attach no longer
  leaks compute. Proven by `test/integration/disruption.test.ts` (seam 8 asserts
  `destroy` was invoked).
- **Seam 13 — no prompt timeout.** The in-memory controller's prompt loop has no
  timeout; a never-ending agent stream hangs `prompt()`. The real defense is the
  SSE-inactivity timeout in the agent/transport tier (Tier-3, real OpenCode).
- **Seam 14 — prompt-pump abort.** A single `EventSink.append` failure aborts the
  whole prompt pump (subsequent events dropped). Fail-closed (surfaced) but not
  resilient. *Fix:* isolate per-event append (retry / dead-letter).
