/**
 * AgentRunContract — the sandbox's source of truth, passed by reference (Slice 6,
 * agent-run-contract). Ported from the `agent-run-contract` skill starter artifact.
 *
 * Typed/validatable version of
 *   docs/design/background-agent-platform/templates/agent-run-contract.example.json
 * Spec: docs/design/background-agent-platform/12-data-models/run-contracts.md
 *
 * Validate at BOTH ends — never trust an unparsed contract. The mint site (control
 * plane) and the verify site (sandbox bridge) share `parseRunContract`. Runtime
 * wiring into doSpawn + the contract-fetch endpoint + the bridge fetch is a tracked
 * follow-up; this module is the build-imported, tested source of truth for the shape.
 *
 * Provider-neutral (.opencode/rules/provider-neutrality.md): there is NO default
 * route and NO provider key here — the sandbox gets a run-scoped LiteLLM virtual key
 * out-of-band and calls `baseUrl`.
 */
import { z } from "zod";

const RepoContract = z.object({
  id: z.string(),
  fullName: z.string(), // "acme/web-app"
  baseBranch: z.string(),
  workingBranch: z.string(), // "agent/run_123"
});

const EnvironmentContract = z.object({
  id: z.string(),
  name: z.string(),
  profileId: z.string(),
  setupCommands: z.array(z.string()).default([]),
  testCommands: z.array(z.string()).default([]),
  egress: z.enum(["open", "control-plane-only"]).optional(),
});

/**
 * Model access is gateway-only. There is NO provider key here — the sandbox gets a
 * run-scoped LiteLLM virtual key out-of-band and calls `baseUrl`.
 */
const ModelContract = z.object({
  // The gateway ADAPTER name (provider-neutral, no default): "litellm" today,
  // "portkey"/"own" as we roll our own key-minting gateway. NOT a provider name —
  // see docs/design/sandboxes-and-snapshots/architecture-ports.md §5.
  gateway: z.enum(["litellm", "portkey", "own"]),
  baseUrl: z.string().url(),
  defaultRoute: z.string(),
  allowedRoutes: z.array(z.string()).min(1),
});

/** Enforced, not advisory. */
const PolicyContract = z.object({
  allowedPaths: z.array(z.string()).default([]),
  blockedPaths: z.array(z.string()).default([]),
  requireApprovalFor: z.array(z.string()).default([]),
  maxRuntimeSeconds: z.number().int().positive(),
  // Nullable: declared but UNENFORCED today (see policy-enforcement.ts). null = no
  // cap asserted. Flip to a real cap only when spend tracking enforces it.
  maxSpendCents: z.number().int().nonnegative().nullable(),
  agentMode: z.enum(["read_only", "draft_pr", "open_pr"]).optional(),
  allowNetwork: z.boolean().optional(),
});

const ObservabilityContract = z.object({
  traceId: z.string(),
  logLevel: z.enum(["quiet", "normal", "verbose"]).default("normal"),
  retainPrompts: z.boolean().default(false),
});

export const AgentRunContract = z.object({
  tenantId: z.string(),
  workspaceId: z.string(),
  runId: z.string(),
  repo: RepoContract,
  environment: EnvironmentContract,
  model: ModelContract,
  policy: PolicyContract,
  observability: ObservabilityContract,
  /** Authenticated run owner — stamped by the control plane from resolveContext;
   * the sandbox never derives it. Rides to the agent as RUN_USER_ID + ACP _meta. */
  principal: z.object({ userId: z.string() }).optional(),
  // Present in the data model (run-contracts.md) though absent from the JSON example —
  // add as the webhook/event sinks land.
  callbacks: z
    .object({
      webhookUrl: z.string().url().optional(),
      eventsWs: z.string().url().optional(),
      contractFetchUrl: z.string().url().optional(),
    })
    .partial()
    .optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type AgentRunContract = z.infer<typeof AgentRunContract>;

/** Parse-or-throw. The chosen route must be within `allowedRoutes`. */
export function parseRunContract(input: unknown): AgentRunContract {
  const contract = AgentRunContract.parse(input);
  if (!contract.model.allowedRoutes.includes(contract.model.defaultRoute)) {
    throw new Error(
      `defaultRoute "${contract.model.defaultRoute}" not in allowedRoutes`,
    );
  }
  return contract;
}
