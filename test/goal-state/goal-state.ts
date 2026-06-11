/**
 * Goal-State acceptance — a reusable way to test for an END GOAL by encoding it
 * as PREDICATES over real, observed STATE, then printing each predicate's
 * observed value as evidence. "Done" becomes a data verdict, not a claim.
 *
 * A predicate is tagged with the LAYER that can honestly observe it:
 *   - "deterministic": provable in `npm test` against real control-plane code +
 *     the test Postgres (no live Modal/model/GitHub).
 *   - "live": only an actual run against real infra can produce the state
 *     (e.g. the real spawn payload, an execution_complete, warm-vs-cold timing).
 *
 * The evaluator never silently passes a live predicate in the deterministic
 * lane — it reports PENDING_LIVE so an unproven step can't masquerade as done.
 */

export type PredicateLayer = "deterministic" | "live";

export interface CheckResult {
  ok: boolean;
  /** The actual value observed in real state (printed as evidence). */
  observed: unknown;
  /** What the goal requires (printed alongside observed). */
  expected: unknown;
}

export interface Predicate<S> {
  id: string;
  describe: string;
  layer: PredicateLayer;
  check: (state: S) => CheckResult;
}

export type PredicateStatus = "PASS" | "FAIL" | "PENDING_LIVE";

export interface PredicateOutcome {
  id: string;
  describe: string;
  layer: PredicateLayer;
  status: PredicateStatus;
  observed: unknown;
  expected: unknown;
}

export interface GoalReport {
  goal: string;
  outcomes: PredicateOutcome[];
  /** Every deterministic predicate evaluated to PASS. */
  deterministicPassed: boolean;
  /** Count of live predicates not yet evaluated (awaiting the live collector). */
  livePending: number;
}

/**
 * Evaluate a goal against a collected state snapshot.
 * `runLive`: when false, live predicates are reported PENDING_LIVE (not run);
 * when true, they are evaluated against `state` (which a live collector filled).
 */
export function evaluateGoal<S>(
  goal: string,
  predicates: Predicate<S>[],
  state: S,
  opts: { runLive: boolean },
): GoalReport {
  const outcomes: PredicateOutcome[] = [];
  let deterministicPassed = true;
  let livePending = 0;

  for (const p of predicates) {
    if (p.layer === "live" && !opts.runLive) {
      livePending++;
      outcomes.push({
        id: p.id,
        describe: p.describe,
        layer: p.layer,
        status: "PENDING_LIVE",
        observed: "(not collected in the deterministic lane)",
        expected: "(requires the live collector / greenlit smoke)",
      });
      continue;
    }
    const r = p.check(state);
    const status: PredicateStatus = r.ok ? "PASS" : "FAIL";
    if (p.layer === "deterministic" && !r.ok) deterministicPassed = false;
    outcomes.push({
      id: p.id,
      describe: p.describe,
      layer: p.layer,
      status,
      observed: r.observed,
      expected: r.expected,
    });
  }

  return { goal, outcomes, deterministicPassed, livePending };
}

/** Render the report as readable evidence (one line per predicate). */
export function formatReport(r: GoalReport): string {
  const mark: Record<PredicateStatus, string> = {
    PASS: "PASS",
    FAIL: "FAIL",
    PENDING_LIVE: "PEND",
  };
  const lines = [`GOAL: ${r.goal}`];
  for (const o of r.outcomes) {
    lines.push(
      `  [${mark[o.status]}] ${o.id} (${o.layer}) ${o.describe}\n` +
        `        observed=${JSON.stringify(o.observed)} expected=${JSON.stringify(o.expected)}`,
    );
  }
  lines.push(
    `  => deterministic: ${r.deterministicPassed ? "ALL PASS" : "FAILED"}; live pending: ${r.livePending}`,
  );
  return lines.join("\n");
}
