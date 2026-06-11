# 05 — Testing, conformance & fault catalogs

The model that turns "flaky and undiagnosable" into "fails loudly at a named
boundary."

## The unit of testing is the port

For every port (`04`):

1. **Interface** — language-neutral, with `TenantContext` threaded through.
2. **Real adapter(s)** — the production implementation(s).
3. **Fake adapter** — an in-process implementation with no external infra.
4. **Contract test** — one suite that runs against **every** adapter (real and
   fake). This is what guarantees dev↔prod parity: the fake and the real thing
   must behave identically against the contract.
5. **Fault catalog** — the named failure modes the adapter must handle, each an
   injectable test.

"Done" for a port = all adapters pass the contract test **and** the fault catalog.

## The contract is the cross-language join

Where a boundary spans Python and TypeScript (the bridge↔DO protocol is the
canonical case), the contract is a shared artifact both languages load and assert
against:

- A single source of truth enumerating events, commands, the critical set, the
  ackId format, and the handshake (the bridge harness's `protocol.py`).
- Export it (`protocol.json`) and assert on the TS side that the DO handles every
  event the bridge can emit and emits only commands the bridge understands.
- Assert on the Python side that the bridge's `CRITICAL_EVENT_TYPES` matches the
  contract.

Result: the bridge, the contract, and the DO cannot drift apart without a red
build — the failure mode `DEVIATIONS.md` only warns about in prose.

## The bridge harness (first concrete instance)

Lives at `packages/sandbox-runtime/tests/harness/`:

| File | Role |
|------|------|
| `protocol.py` | The wire contract (events, commands, critical set, ackId, handshake). |
| `fake_control_plane.py` | Real WebSocket server playing the DO side; same SHA-256 auth; can reject at handshake (401/410). |
| `mock_opencode.py` | pytest-httpx mock of OpenCode's HTTP/SSE; doubles as docs of the SSE contract (pinned 1.14.35). |
| `test_bridge_conformance.py` | Contract pins (no I/O) + e2e: happy path, reconnect-replay, fatal handshake, bad token. |

Run:
```
cd packages/sandbox-runtime
pytest tests/harness -v   # add pytest-httpx>=0.34.0 to dev deps first
```

A green run = the bridge's protocol logic, ACK choreography, and reconnect
behavior work with no Modal, no Cloudflare, no OpenCode binary.

## Fault catalogs are load-bearing

The fault catalog per port is where the "crazy amount of variation" lives. The
named cross-cutting failure modes map to ports:

- **disconnections, reconnection replays, fatal handshakes** → Transport/Channel
- **billing problems** → Metering/Billing (and Model Gateway: 429, quota)
- **contract breakages** → every port, caught by the registry (schema/version
  mismatch)

**Do not weaken a fault case to make a build green.** The negative tests —
especially fail-closed cases like cross-tenant secret reads — are the most
valuable assertions in the registry and the easiest to quietly soften. A registry
tuned until everything passes is worse than none: it reports "fine" when you are
not. Treat the fault catalog as the spec, not as scaffolding.

## High-value tests to keep if you keep few

1. **DO routing-key resolution** — a `session_id`-only bridge dial reaches the DO
   holding the matching `auth_token_hash`. (Probes M2, the syncing problem.)
2. **At-least-once reconnect** — unacked critical event + dropped socket → same
   ackId re-sent on reconnect. (Probes the sync guarantee directly.)
3. **Cross-tenant fail-closed** — tenant A cannot read tenant B's secrets /
   sessions / repos. (Probes M1, the tenancy boundary.)
4. **Credential end-to-end** — prompt → `execution_complete(success=true)` via the
   one chosen credential mode; stripped-key + unrouted-model surfaces
   `provider_auth_error`, not a hang. (Probes M4.)
5. **Bridge↔DO event-set conformance** — both languages assert against the shared
   contract. (Probes the drift class.)

## Handoff integrity check

After an agent has been through the registry, spot-check that it still has teeth:
re-introduce a known fault (e.g., a cross-tenant read) and confirm a test goes
red. If everything passes after a pass that was supposed to be hard, assume a
contract or fault got declawed and find it.
