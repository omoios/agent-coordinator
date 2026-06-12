/**
 * agent_runs + agent_run_events — durable run record + event sink (Slice 4,
 * tenant-data-boundary). Named home for the design-pack run-store tables.
 *
 * The authoritative pgTable definitions live in `./pg/schema.ts` (already migrated
 * via drizzle-pg/0001 and consumed by the SessionDO flush path, the /api/usage
 * roll-up, and the api-key-policy concurrency check). This module re-exports them
 * under the path the design pack and the `tenant-data-boundary` skill reference, so
 *   import { agentRuns, agentRunEvents } from "../db/agent-runs-schema"
 * resolves without a second, drifting table definition.
 *
 * ADR: docs/decisions/adr/0009-run-store-and-data-boundary.md (Accepted — Postgres via Hyperdrive).
 * Spec: docs/design/background-agent-platform/12-data-models/conceptual-schema.md.
 *
 * Invariants (.opencode/rules/): `tenant_id` (= organization_id) on every row;
 * provider is DERIVED from the model string, never stored as an independent
 * default. Required indexes:
 *   - agent_runs_tenant_idx        on tenant_id
 *   - agent_run_events_run_idx     on (run_id, seq)
 *   - agent_run_events_tenant_idx  on tenant_id
 */
export {
  agentRuns,
  agentRunEvents,
  agentRunApprovals,
} from "./pg/schema";
