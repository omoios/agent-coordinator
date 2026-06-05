# Run States — Lifecycle State Machine

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

## What it is

An agent run has a lifecycle — it doesn't just start and finish. It goes
through phases: planning, searching, editing, testing, awaiting approval,
and finally completing or failing. The UI should reflect which phase the run
is in.

The current app uses a single `isRunning: boolean`. This is too coarse.

---

## Flat view

```
Current:    idle → running → done

Target:     idle → planning → searching → editing → testing
                → awaiting_approval → pr_ready → completed
                → failed (any state)
```

Each state maps to a visual indicator (spinner color, icon, status badge).
The `ContextPanel` shows the current state prominently.

---

## Structured state machine

```ts
type RunState =
  | "idle"                // no active run
  | "planning"            // agent is thinking / making a plan
  | "searching"           // agent is reading files, grep, glob
  | "editing"             // agent is making changes
  | "testing"             // agent is running tests/commands
  | "awaiting_approval"   // agent needs human decision
  | "pr_ready"            // agent has opened a PR
  | "completed"           // run finished successfully
  | "failed";             // run ended with error

// Transitions:
idle → planning           // user submits task
planning → searching      // plan complete, searching codebase
searching → editing       // found relevant files, editing
editing → testing         // changes made, running tests
testing → planning        // tests failed, re-planning
testing → awaiting_approval  // tests passed, needs PR approval
awaiting_approval → editing   // user requested changes
awaiting_approval → pr_ready  // user approved, PR opened
awaiting_approval → completed // user approved (no PR), done
pr_ready → completed      // PR merged (user action, not agent)
pr_ready → editing        // changes requested on PR
* → failed                // error or user cancelled
```

---

## Real TypeScript (extending the Zustand store)

```ts
// Additional state in ChatStore
interface ChatState {
  // ... existing state
  runState: RunState;
  runMetadata: {
    cost: number;            // cents
    durationMs: number;
    model: string;
    repoOwner: string;
    repoName: string;
    branch: string;
  };
  setRunState: (state: RunState) => void;
  startRun: (task: string, metadata: Partial<RunMetadata>) => void;
  abortRun: () => void;
  completeRun: (result: RunResult) => void;
}
```

The runtime adapter would emit `state` transition events alongside the content
parts, and the store would update `runState` accordingly. This gives the UI
a way to show progress without inspecting individual tool calls.

---

## Visual mapping

| State | Icon | Color | ContextPanel indicator |
|---|---|---|---|
| `idle` | — | — | Hidden |
| `planning` | Brain | Yellow/gold | "Planning..." |
| `searching` | Search | Blue | "Searching codebase" |
| `editing` | Pencil | Blue | "Editing files" |
| `testing` | Flask | Purple | "Running tests" |
| `awaiting_approval` | HelpCircle | Orange | "Awaiting your approval" |
| `pr_ready` | GitPullRequest | Green | "PR ready — #42" |
| `completed` | CheckCircle | Green | "Run complete" |
| `failed` | XCircle | Red | "Run failed" |

---

## What this enables

```txt
ContextPanel during a run:

  Status: 🔍 Searching codebase
  Files found: 3
  Matches: 14

  5 seconds later...

  Status: ✏️ Editing files
  Changed: src/auth/session.test.ts
  Tests: pending

  10 seconds later...

  Status: 🧪 Running tests
  Command: pnpm test auth
  Progress: ████████░░ 8/12 passed

  5 seconds later...

  Status: ⏸️ Awaiting your approval
  PR: Draft PR "Fix auth session expiry"
  Files: 1 changed, 2 added, 2 removed
  Tests: ✅ 12/12 passed
  Actions: [Approve] [Request changes] [Discard]
```

This is a significant UX improvement over a single spinner or `isRunning`
flag. The user always knows what the agent is doing and what to expect next.