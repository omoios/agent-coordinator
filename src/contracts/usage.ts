import { z } from "zod";

/**
 * Usage aggregation (Slice — Usage/billing read surface). Derived entirely from
 * the durable `agent_runs` records, tenant-scoped to the caller's org. No billing
 * is invented beyond the columns that already exist: run count, sandbox runtime,
 * and accumulated model spend. All aggregates are computed server-side so the UI
 * never re-derives them from a partial run list.
 */
export const UsageTotalsSchema = z.object({
  /** Number of runs flushed for the org. */
  runs: z.number(),
  /** Sum of `runtime_ms` across runs (sandbox wall-clock). */
  runtimeMs: z.number(),
  /** Sum of `model_spend_usd` across runs (USD). */
  modelSpendUsd: z.number(),
});

export type UsageTotals = z.infer<typeof UsageTotalsSchema>;

export const UsageByRepoSchema = z.object({
  /** "owner/name", or "unknown" when the run carried no repo binding. */
  repo: z.string(),
  runs: z.number(),
  modelSpendUsd: z.number(),
  runtimeMs: z.number(),
});

export type UsageByRepo = z.infer<typeof UsageByRepoSchema>;

export const UsageByKeySchema = z.object({
  /** The Better Auth apikey id, or null for runs initiated by a human principal. */
  apiKeyId: z.string().nullable(),
  /** Resolved key name when known, else null (human runs / deleted key). */
  name: z.string().nullable(),
  runs: z.number(),
  modelSpendUsd: z.number(),
  runtimeMs: z.number(),
});

export type UsageByKey = z.infer<typeof UsageByKeySchema>;

export const UsageSummarySchema = z.object({
  /** Tenant the aggregates belong to (the caller's org). */
  organizationId: z.string(),
  totals: UsageTotalsSchema,
  byRepo: z.array(UsageByRepoSchema),
  byKey: z.array(UsageByKeySchema),
});

export type UsageSummary = z.infer<typeof UsageSummarySchema>;
