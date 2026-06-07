# Session Export — S6 ACP Coding Agent (cutover guide truth-fixes → real OpenCode end-to-end)

> Exported on request. This is the durable record of everything done in this
> work session, plus exactly where the raw session transcript lives and how to
> extract it.

## TL;DR

Drove the hexagonal cutover from "S1–S5 landed, agent is a stub" to **a real
OpenCode coding agent streaming through the controller end-to-end via native
ACP**, behind a vendor-neutral, transport-injected interface — and fixed a real
multi-turn event-loss bug found while wiring the full flow. Along the way: made
the cutover guide tell the truth (killed fabricated examples), added a
probabilistic SOLID-gate hook, a CI gate, and headless test harnesses.

## Commits (oldest → newest in this session)

| Hash | What |
|---|---|
| `5edd053` | docs: why-cutover front-of-packet doc + scope-creep learning (L-010) |
| `71dc7b1` | docs: topic map of where every doc is |
| `17bad90` | docs: reconcile plan with reality — S1–S5 done, LocalProvider is S5, Modal demoted |
| `777febe` | docs(cutover): wire Traces page to **real** captured data; kill fabricated examples + stale counts |
| `d81a3e9` | docs(cutover): de-brittle DataFlow/Logging line refs |
| `339e50a` | test(acceptance): headless full-iteration harness (no frontend) |
| `3832377` | ci: gate composition-root (hard); report architectural-rules (non-blocking) |
| `7ba3e6e` | feat(agent): ACP CodingAgent adapter (S6) — drive real OpenCode via native ACP |
| `0a14b23` | feat(agent): ACP adapter via official SDK + opt-in conformance |
| `dd6e32e` | chore(deps): add `@agentclientprotocol/sdk@^0.25.0` |
| `993c631` | refactor(agent): generic `AcpAgent` with injected transport (drizzle-style) |
| `629ee31` | fix(controller): re-sequence agent events to run-monotonic seq (multi-turn) |

Full diff: `git log -p 777febe^..HEAD` · patches: `git format-patch 777febe^..HEAD -o /tmp/session-patches`

## What was built / changed

### New production code
- `src/lib/agent/acp-agent.ts` — **generic `AcpAgent`** (any ACP agent). Lifecycle
  (initialize/newSession/prompt), `Client` handler (permission auto-approve +
  cwd-scoped fs read/write), `session/update → AgentEvent` mapping. Agent-specific
  part is an **injected `AcpTransport`** (drizzle-style): `spawnAcpTransport(cmd,args,cwd)`.
  Overridable `policy` and `mapUpdate`. Node-runtime only.
- `src/lib/agent/opencode-acp-agent.ts` — one-line **preset**: `openCodeAcpAgent({cwd})`
  = `AcpAgent` + `spawnAcpTransport("opencode",["acp"],cwd)`.
- `src/lib/controller/create-local-controller.ts` — `buildLocalControllerRuntime`
  with an **injectable `agent`** (Fake by default, real ACP when injected). Node-side
  composition; never imported by the DO (Workers).

### Changed production code
- `src/lib/controller/controller-impl.ts` — **multi-turn fix**: re-sequence each
  appended event to a run-monotonic `seq` (was: per-message seq collided with the
  `(runId, seq)` sink key → silent multi-turn event loss). Single-turn seqs unchanged.
- `test/agent/coding-agent-conformance.test.ts` — refactored to a shared
  `runCodingAgentConformanceSuite(label, makeAgent)` driver run against
  FakeCodingAgent + EchoCodingAgent (swap agents in one line).

### Tests (Workers-pool vitest)
- `test/acceptance/controller-acceptance.test.ts` — real DO + WS + controller path (fakes).
- `test/acceptance/headless-iteration.test.ts` — multi-turn over raw HTTP+WS, no UI.
- `test/real-pipeline-trace.test.ts` — real DO + WS, OLD inline path (honestly labelled).

### Node runner scripts (in `scripts/`, gitignored → force-added)
| Script | What it proves | Run |
|---|---|---|
| `local-loop.ts` | Real `LocalProvider` + scripted fake, deterministic golden contract | `npx tsx scripts/local-loop.ts` |
| `opencode-acp-loop.ts` | Real OpenCode streams through the controller via ACP | `npx tsx scripts/opencode-acp-loop.ts` |
| `opencode-acp-conformance.ts` | Real agent satisfies the CodingAgent K-invariants (opt-in) | `npx tsx scripts/opencode-acp-conformance.ts` |
| `acp-full-flow.ts` | Multi-turn data flow start→finish through the real agent | `npx tsx scripts/acp-full-flow.ts` |
| `extract-trace-json.ts` | Pull real captured traces into the cutover guide | via `npm run trace:capture` |

> Throwaway probes left UNcommitted (scratch, gitignored): `scripts/acp-spike.mjs`,
> `scripts/acp-tooluse-probe.mjs`.

### Cutover guide (docs/cutover-guide)
Truth-fixes: Traces page now renders **real** captured data (was a setTimeout
animation over fabricated JSON); replaced fabricated S5/S6 code examples with
verbatim source; fixed stale test counts (236/1135 → 315); SystemGraph rProv
Modal→LocalProvider; de-brittled DataFlow/Logging line refs.

### Harness / CI (outside the repo, or CI)
- `~/.config/opencode/hooks/solid-gate.mjs` — probabilistic pragmatic-SOLID
  PreToolUse gate (deterministic v1; flip to non-deterministic via env
  `SOLID_GATE_ASK_P`/`SOLID_GATE_MIDDLE_P`/`SOLID_GATE_COOLDOWN_MIN`). Registered in
  `~/.claude/settings.json`.
- `.github/workflows/ci.yml` — composition-root gate (hard) + architectural-rules (report).

## Key decisions & findings
- **Native ACP > SSE bridge.** `opencode acp` speaks ACP v1 over JSON-RPC/stdio and
  streams incrementally (proven). The 866-line SSE `opencode-agent.ts` + its 10-flake
  catalog is now superseded (left in place; deleting it would clear 2 of 3 R33 violations).
- **OpenCode runs tools in-process** — emits `tool_call`/`tool_call_update` notifications,
  sends ZERO agent→client requests. So fs/terminal client handlers are NOT needed for
  OpenCode (probe-confirmed); built fs read/write anyway (cheap), skipped terminal.
- **Multi-turn event-loss bug** (fixed): `(runId, seq)` sink key vs per-message agent seq.
- **Runtime split is load-bearing**: the DO is Workers (no `child_process`) → stays on
  Fake/Echo; the real ACP agent runs in the **Node** controller composition.

## Verification state at export
- 359 tests green (38 files): cutover surface + acceptance + agent conformance + sandbox/session/transport/controller.
- Full typecheck clean; composition-root guard OK; architectural-rules = 3 pre-existing R33 (not mine).
- Real agent: `acp-full-flow` 2 turns OK; `opencode-acp-conformance` 8/8 against a live model.

---

## Where the session transcript lives + how to extract it

This harness writes per-session transcripts to the **claude-mem store**:

```
~/.claude/projects/-Users-kevinhill-Coding-Projects-agent-coordinator/
  <session-uuid>.jsonl                    # one file per session (main thread)
  <session-uuid>/subagents/*.jsonl        # every subagent's transcript + .meta.json
  <session-uuid>/tool-results/*.txt       # spilled/large tool outputs
  <session-uuid>/workflows/*.json         # eval-tool workflow journals
  memory/*.md                             # claude-mem distilled summaries (cross-session)
```

The OMP/Hindsight mirror (per AGENTS.md "Agent memory & continuity") is the
cloud store; the local raw truth is the JSONL above.

### Find this session's transcript (most-recently-modified)
```bash
DIR=~/.claude/projects/-Users-kevinhill-Coding-Projects-agent-coordinator
ls -t "$DIR"/*.jsonl | head -1            # newest = current session
```

### Extract / convert it
```bash
SESSION=$(ls -t "$DIR"/*.jsonl | head -1)

# 1. Readable role+text transcript
jq -r 'select(.message.content) | "\(.message.role // .type): " +
       (if (.message.content|type)=="string" then .message.content
        else ([.message.content[]? | .text // .name // ""] | join(" ")) end)' "$SESSION"

# 2. Just user + assistant prose
jq -r 'select(.type=="user" or .type=="assistant")
       | .message.content' "$SESSION"

# 3. Every tool call made
jq -r 'select(.message.content[]?.type=="tool_use")
       | .message.content[] | select(.type=="tool_use") | .name' "$SESSION"

# 4. Bundle the whole session (main + subagents + tool results) into one archive
tar -czf ~/session-export.tgz -C "$DIR" \
    "$(basename "$SESSION")" "$(basename "${SESSION%.jsonl}")"

# 5. Git side of the work
git log -p 777febe^..HEAD > ~/session-code-changes.patch
git format-patch 777febe^..HEAD -o ~/session-patches
```

### This export doc
`docs/handoff/session-export-acp-s6.md` (this file) — commit it to keep the
human-readable record alongside the code.
