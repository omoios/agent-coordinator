// Pure derivation of a run's REAL activity from its persisted session history.
//
// A run IS a session (runId === sessionId), so the agent's actual work is the
// persisted event log fetched via the SDK history surface
// (`Session.history()` → `MessageHistory[]`). This module folds that log into a
// typed, render-ready structure WITHOUT fabricating anything: the summary is
// the agent's own final text, and actions/changed-files come straight from the
// `tool_call` events the bridge emitted (tool name + the tool input the call
// carried). Panels with no derivable data stay honest-empty at the call site.
//
// Reuses the SDK's `eventRowsToStreamEvents` mapper (the same StreamEvent shape
// the live socket and history rehydration use) so this never drifts from how a
// turn renders elsewhere.

import type { MessageHistory } from "@agent-coordinator/sdk";
import { eventRowsToStreamEvents } from "@agent-coordinator/sdk";

/** A single tool action the agent performed, derived from a `tool_call` event. */
export interface RunAction {
  /** Tool name as emitted by the agent bridge (e.g. "edit", "write", "bash"). */
  tool: string;
  /** Resolved file path, for tools whose args carried one. */
  file?: string;
  /** Removed text — the `old` side of an edit. Rendered as a red block. */
  removed?: string;
  /** Added text — the `new` side of an edit. Rendered as a green block. */
  added?: string;
  /** Written/patch body (write/patch tools). Rendered neutral (not a diff). */
  content?: string;
}

/** The agent's real, derived activity for a run. */
export interface RunActivity {
  /** The agent's final assistant text — its own summary of the run. */
  summary?: string;
  /** Every tool action in first-seen order, deduped by call id. */
  actions: RunAction[];
  /** Distinct file paths touched by file-editing tools, in first-seen order. */
  changedFiles: string[];
}

// Tool names (lowercased) that mutate files — used to derive the changed-file
// list. `read`/`bash`/search tools are actions but not file changes.
const FILE_EDIT_TOOLS: Record<string, true> = {
  edit: true,
  write: true,
  patch: true,
  multiedit: true,
  multi_edit: true,
};

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

// The actual change a file-edit call carried, as STRUCTURED parts (never a
// pre-formatted "+/-" string — the renderer colors whole removed/added blocks,
// so edit content whose own lines start with +/- can't be mis-signaled). Only
// what the event payload contained; never fabricated. Multi-variant keys cover
// opencode camelCase and Claude-style snake_case tool inputs.
function resolveChange(args: Record<string, unknown>): {
  removed?: string;
  added?: string;
  content?: string;
} {
  const removed =
    str(args.oldString) ?? str(args.old_string) ?? str(args.oldStr) ?? str(args.old);
  const added =
    str(args.newString) ?? str(args.new_string) ?? str(args.newStr) ?? str(args.new);
  if (removed !== undefined || added !== undefined) {
    return {
      ...(removed !== undefined ? { removed } : {}),
      ...(added !== undefined ? { added } : {}),
    };
  }
  const content = str(args.content) ?? str(args.patchText) ?? str(args.patch);
  return content !== undefined ? { content } : {};
}

/**
 * Fold a run's persisted history into its real activity. Pure and total: an
 * empty/eventless history yields `{ actions: [], changedFiles: [] }` with no
 * summary, which the caller renders as honest-empty panels.
 */
export function deriveRunActivity(history: readonly MessageHistory[]): RunActivity {
  const actions: RunAction[] = [];
  const callIdToIndex = new Map<string, number>();
  const changedFiles: string[] = [];
  const seenFiles = new Set<string>();
  let summary: string | undefined;

  for (const { events } of history) {
    for (const ev of eventRowsToStreamEvents(events)) {
      if (ev.type === "token") {
        // Persisted token rows carry the full accumulated snapshot; the last
        // one across the run is the agent's final assistant text.
        if (ev.accumulated) summary = ev.accumulated;
        continue;
      }
      if (ev.type !== "tool_call") continue;

      const args =
        typeof ev.args === "object" && ev.args !== null
          ? (ev.args as Record<string, unknown>)
          : {};
      const file = str(args.filePath) ?? str(args.file_path) ?? str(args.path) ?? str(args.file);
      const change = resolveChange(args);
      const action: RunAction = {
        tool: ev.tool,
        ...(file ? { file } : {}),
        ...change,
      };

      // A call may be persisted multiple times (pending → completed); the later
      // payload (richer args/output) wins, but keeps its first-seen position.
      const existing = ev.callId ? callIdToIndex.get(ev.callId) : undefined;
      if (existing !== undefined) {
        actions[existing] = action;
      } else {
        if (ev.callId) callIdToIndex.set(ev.callId, actions.length);
        actions.push(action);
      }

      if (file && FILE_EDIT_TOOLS[ev.tool.toLowerCase()] && !seenFiles.has(file)) {
        seenFiles.add(file);
        changedFiles.push(file);
      }
    }
  }

  return { ...(summary ? { summary } : {}), actions, changedFiles };
}
