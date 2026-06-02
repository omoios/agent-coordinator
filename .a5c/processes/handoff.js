/**
 * @process agent-coordinator/governance-handoff
 * @description Execute docs/handoff/next-steps-handoff.md (T1–T6) as a deterministic,
 *   journaled run: each task is delegated to the coding agent, then a hard GREEN GATE
 *   (`npm run typecheck` + `npm test`) must pass before advancing. Human breakpoints
 *   guard the risky/demo points (plan review, the T3 demo checkpoint, before T5, the
 *   stretch T6). Sequential task spine — intra-task fan-out is the agent's call per
 *   the handoff "Execution playbook".
 *
 * @inputs  { startAt?: 'T1'..'T6', only?: string[], maxFixAttempts?: number }
 * @outputs { success: boolean, completed: string[], gates: object }
 *
 * Run (in an omp session, after `omp plugin install @a5c-ai/babysitter-omp`):
 *   /call run the process .a5c/processes/handoff.js#process
 *   /yolo  …same, autonomous (still stops at red gates + breakpoints)
 *
 * Methodology basis (library/): plan-and-execute (linear spine) + tdd-quality-convergence
 * (gate-driven retry-until-green). Specializations in play: backend-development,
 * data-engineering-analytics (T1), sdk-platform-development (T2), web-development (T3),
 * security-compliance (T5).
 *
 * ADR: run == session (1:1), matching docs/handoff §T1. The gate is the authority —
 * the agent never self-certifies; only `npm run typecheck` + `npm test` advance the spine.
 */

import { defineTask } from '@a5c-ai/babysitter-sdk';

// The T1–T6 spine, straight from docs/handoff/next-steps-handoff.md §1.
const SPINE = [
  { id: 'T1', title: 'Durable run record (agent_runs + agent_run_events + DO flush)' },
  { id: 'T2', title: 'Run History read API (GET /api/runs) + SDK runs resource' },
  { id: 'T3', title: 'Run History page', breakpointAfter: true }, // demoable checkpoint
  { id: 'T4', title: 'Scripted one-API-call governed-run demo' },
  { id: 'T5', title: 'Wire LiteLLM gateway into spawn (no raw BYOK in sandbox)', breakpointBefore: true },
  { id: 'T6', title: 'Diff/PR review page + approval card (stretch)', breakpointBefore: true, optional: true },
];

const indexOfId = (id) => SPINE.findIndex((t) => t.id === id);

export async function process(inputs, ctx) {
  const { startAt = 'T1', only = null, maxFixAttempts = 3 } = inputs || {};

  const plan = SPINE.filter(
    (t) => (only ? only.includes(t.id) : true) && indexOfId(t.id) >= indexOfId(startAt),
  );

  // Up-front plan review (mirrors tdd-quality-convergence's "approve plan" gate).
  const review = await ctx.breakpoint({
    question: `Execute handoff tasks [${plan.map((t) => t.id).join(', ')}] in order, ` +
      `with a green gate (npm run typecheck + npm test) after each. Approve to begin?`,
    title: 'Handoff Plan Review',
    context: { runId: ctx.runId, files: [{ path: 'docs/handoff/next-steps-handoff.md', format: 'markdown' }] },
  });
  if (!review.approved) return { success: false, stoppedAt: 'plan', reason: review.feedback, completed: [], gates: {} };

  const completed = [];
  const gates = {};

  for (const t of plan) {
    // Pre-task human gate for risky/security-critical steps (T5) and stretch (T6).
    if (t.breakpointBefore) {
      const ok = await ctx.breakpoint({
        question: `Start ${t.id} — ${t.title}? ${t.id === 'T5'
          ? 'Touches doSpawn / hot shared file src/do/session-do.ts and removes raw BYOK — security-critical.'
          : 'Optional stretch task.'}`,
        title: `Approve ${t.id}`,
        context: { runId: ctx.runId, files: [{ path: 'docs/handoff/next-steps-handoff.md', format: 'markdown' }] },
      });
      if (!ok.approved) {
        if (t.optional) { ctx.log(`Skipping optional ${t.id} (not approved)`); continue; }
        return { success: false, stoppedAt: t.id, reason: ok.feedback || 'not approved', completed, gates };
      }
    }

    // Implement → gate → retry-with-feedback until green (quality convergence).
    let attempt = 0;
    let green = false;
    let gate = null;
    let feedback = null;
    while (attempt < maxFixAttempts && !green) {
      attempt += 1;
      await ctx.task(implementHandoffTask, { taskId: t.id, title: t.title, attempt, feedback });
      gate = await ctx.task(greenGateTask, { taskId: t.id, attempt });
      green = !!gate.passed;
      if (!green) {
        feedback = gate.summary;
        ctx.log(`${t.id} green gate FAILED (attempt ${attempt}/${maxFixAttempts})`, { exitCode: gate.exitCode });
      }
    }
    gates[t.id] = { passed: green, attempts: attempt };

    // Never advance the spine on red. Hand to a human after the budget is spent.
    if (!green) {
      const decision = await ctx.breakpoint({
        question: `${t.id} still RED after ${attempt} attempts (npm run typecheck / npm test). ` +
          `Fix manually then approve to continue, or reject to abort.`,
        title: `${t.id} gate red`,
        context: { runId: ctx.runId, files: [{ path: `artifacts/${t.id}-gate.txt`, format: 'code', language: 'text' }] },
      });
      if (!decision.approved) return { success: false, stoppedAt: t.id, reason: 'green gate red', completed, gates };
    }

    completed.push(t.id);

    // Demoable checkpoint after T3 (handoff: "good place to stop and show someone").
    if (t.breakpointAfter) {
      await ctx.breakpoint({
        question: `${t.id} complete and green — this is the demoable governance checkpoint ` +
          `(Run History page live). Review, then continue to T4?`,
        title: `Checkpoint after ${t.id}`,
        context: { runId: ctx.runId },
      });
    }
  }

  return {
    success: true,
    completed,
    gates,
    metadata: { processId: 'agent-coordinator/governance-handoff', timestamp: ctx.now() },
  };
}

// ============================================================================
// TASK DEFINITIONS
// ============================================================================

/**
 * Delegate one handoff task to the coding agent. The agent reads the handoff,
 * implements exactly that task, and honors the guardrails + execution playbook.
 * It MUST NOT run the gates or self-certify — the orchestrator owns the gate.
 */
export const implementHandoffTask = defineTask('handoff-implement', (args, taskCtx) => ({
  kind: 'agent',
  title: `Implement ${args.taskId}: ${args.title}${args.attempt > 1 ? ` (fix attempt ${args.attempt})` : ''}`,
  description: 'Delegate one handoff task to the coding agent',
  agent: {
    name: 'control-plane-engineer',
    prompt: {
      role: 'staff engineer on the agent-coordinator Cloudflare Worker control plane',
      task: `Implement task ${args.taskId} ("${args.title}") exactly as specified in docs/handoff/next-steps-handoff.md.`,
      context: {
        taskId: args.taskId,
        handoff: 'docs/handoff/next-steps-handoff.md',
        attempt: args.attempt,
        previousGateFeedback: args.feedback || null,
      },
      instructions: [
        'Open docs/handoff/next-steps-handoff.md, find this task in §1, and follow its Files / Steps / Acceptance verbatim.',
        'Honor §2 Guardrails: fail-closed resolveContext; DO-ID tenant isolation (${orgId}:${sessionId}); grandfathered scope-less keys; the positive (=== "1") dev gate; audit + Postgres flush stay best-effort (try/catch + log), NEVER blocking the live run; log secret/key NAMES only, never values.',
        'Follow the Execution playbook: scout with explore subagents before editing; keep hot shared files (src/do/session-do.ts, src/index.ts) edited inside ONE agent; use isolated subagents only for genuinely independent files.',
        'If previousGateFeedback is present, this is a FIX pass — address exactly those `npm run typecheck` / `npm test` failures and nothing else.',
        'Do NOT run the gates and do NOT declare done — the orchestrator runs `npm run typecheck` + `npm test` as the authority.',
        'Make only the changes this task requires; leave the app working and demoable.',
      ],
      outputFormat: 'JSON with summary (string) and filesChanged (array of strings)',
    },
    outputSchema: {
      type: 'object',
      required: ['summary', 'filesChanged'],
      properties: {
        summary: { type: 'string' },
        filesChanged: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  io: {
    inputJsonPath: `tasks/${taskCtx.effectId}/input.json`,
    outputJsonPath: `tasks/${taskCtx.effectId}/result.json`,
  },
  labels: ['handoff', 'implement', args.taskId],
}));

/**
 * The GREEN GATE: `npm run typecheck` + `npm test` must both pass. Writes
 * { passed, exitCode, summary } so the process can decide; always exits 0 so a
 * failing gate is data (passed:false), not a crashed task. Full log → artifacts/.
 */
export const greenGateTask = defineTask('green-gate', (args, taskCtx) => ({
  kind: 'shell',
  title: `Green gate ${args.taskId} — npm run typecheck + npm test`,
  description: 'Block progression unless typecheck and tests both pass',
  shell: {
    command: [
      'set +e',
      `mkdir -p "tasks/${taskCtx.effectId}" artifacts`,
      `LOG="artifacts/${args.taskId}-gate.txt"`,
      'echo "== npm run typecheck ==" > "$LOG"',
      'npm run typecheck >> "$LOG" 2>&1; tc=$?',
      'echo "== npm test ==" >> "$LOG"',
      'npm test >> "$LOG" 2>&1; tt=$?',
      '[ $tc -eq 0 ] && [ $tt -eq 0 ] && PASS=true || PASS=false',
      'SUMMARY=$(node -e \'console.log(JSON.stringify(require("fs").readFileSync(process.argv[1],"utf8").split("\\n").slice(-50).join("\\n")))\' "$LOG")',
      `printf '{"passed":%s,"exitCode":%s,"summary":%s}\\n' "$PASS" "$((tc|tt))" "$SUMMARY" > "tasks/${taskCtx.effectId}/result.json"`,
    ].join('\n'),
  },
  io: {
    inputJsonPath: `tasks/${taskCtx.effectId}/input.json`,
    outputJsonPath: `tasks/${taskCtx.effectId}/result.json`,
  },
  labels: ['gate', 'quality', args.taskId],
}));
