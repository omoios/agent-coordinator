/**
 * Design-pack-slices build wiring (Slice 4 + 6 + 7 artifacts).
 *
 * The three design-pack starter artifacts used to live only under `.claude/skills/`
 * and were never imported by any `src/` code — "dead artifacts". This test imports
 * all three from their `src/` homes, so they are part of the build (a broken import
 * or a drift in the Zod shape / TS interface fails the suite) WITHOUT the risky
 * runtime spawn wiring (minting the contract in doSpawn, the contract-fetch endpoint,
 * the ModalAdapter refactor) — those stay a documented follow-up.
 *
 *   1. agent_runs / agent_run_events schema  — src/db/agent-runs-schema.ts
 *   2. AgentRunContract Zod schema + parser  — src/contracts/agent-run-contract.ts
 *   3. SandboxProvider interface             — src/lib/sandbox-provider.ts
 *
 * Asserts the run-store tables carry the non-negotiable tenant/run indexes
 * (multi-tenant-invariants.md), the contract parses a valid payload + rejects bad
 * ones, and the provider interface typechecks against a stub implementation.
 */
import { describe, it, expect } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";

import { agentRuns, agentRunEvents } from "../src/db/agent-runs-schema";
import {
  AgentRunContract,
  parseRunContract,
  type AgentRunContract as AgentRunContractType,
} from "../src/contracts/agent-run-contract";
import type {
  SandboxProvider,
  SandboxHandle,
  CreateSandboxInput,
  CommandEnvelope,
  SandboxStatus,
} from "../src/lib/sandbox-provider";

function indexColumnNames(table: typeof agentRuns | typeof agentRunEvents) {
  // drizzle exposes index name -> ordered column names via getTableConfig.
  const { indexes } = getTableConfig(table);
  const byName: Record<string, string[]> = {};
  for (const idx of indexes) {
    const cols = idx.config.columns
      .map((c) => ("name" in c ? (c as { name: string }).name : String(c)))
      .filter(Boolean);
    byName[idx.config.name ?? ""] = cols;
  }
  return byName;
}

describe("agent-runs-schema (Slice 4 — durable run store)", () => {
  it("re-exports the canonical agent_runs / agent_run_events tables", () => {
    expect(getTableConfig(agentRuns).name).toBe("agent_runs");
    expect(getTableConfig(agentRunEvents).name).toBe("agent_run_events");
  });

  it("agent_runs carries tenant_id and the tenant index", () => {
    const cols = getTableConfig(agentRuns).columns.map((c) => c.name);
    expect(cols).toContain("tenant_id");
    const idx = indexColumnNames(agentRuns);
    expect(idx["agent_runs_tenant_idx"]).toEqual(["tenant_id"]);
  });

  it("agent_run_events carries the (run_id, seq) and tenant indexes", () => {
    const cols = getTableConfig(agentRunEvents).columns.map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(["run_id", "tenant_id", "seq"]));
    const idx = indexColumnNames(agentRunEvents);
    expect(idx["agent_run_events_run_idx"]).toEqual(["run_id", "seq"]);
    expect(idx["agent_run_events_tenant_idx"]).toEqual(["tenant_id"]);
  });
});

describe("AgentRunContract (Slice 6 — signed run contract)", () => {
  const validContract: AgentRunContractType = {
    tenantId: "org_123",
    workspaceId: "org_123",
    runId: "run_123",
    repo: {
      id: "repo_1",
      fullName: "acme/web-app",
      baseBranch: "main",
      workingBranch: "agent/run_123",
    },
    environment: {
      id: "env_1",
      name: "default",
      profileId: "profile_1",
      setupCommands: ["npm install"],
      testCommands: ["npm test"],
    },
    model: {
      gateway: "litellm",
      baseUrl: "https://litellm.omoios.dev",
      defaultRoute: "openai/gpt-4o",
      allowedRoutes: ["openai/gpt-4o", "anthropic/claude-sonnet-4"],
    },
    policy: {
      allowedPaths: [],
      blockedPaths: [],
      requireApprovalFor: [],
      maxRuntimeSeconds: 3600,
      maxSpendCents: 100,
    },
    observability: {
      traceId: "trace_abc",
      logLevel: "normal",
      retainPrompts: false,
    },
  };

  it("parses a well-formed contract", () => {
    const parsed = parseRunContract(validContract);
    expect(parsed.runId).toBe("run_123");
    expect(parsed.model.defaultRoute).toBe("openai/gpt-4o");
  });

  it("rejects a defaultRoute that is not in allowedRoutes", () => {
    expect(() =>
      parseRunContract({
        ...validContract,
        model: {
          ...validContract.model,
          defaultRoute: "openai/not-allowed",
        },
      }),
    ).toThrow(/not in allowedRoutes/);
  });

  it("accepts known gateways (litellm/portkey/own) but rejects a non-gateway value", () => {
    for (const gateway of ["litellm", "portkey", "own"]) {
      const ok = AgentRunContract.safeParse({
        ...validContract,
        model: { ...validContract.model, gateway },
      });
      expect(ok.success, `gateway "${gateway}" should be accepted`).toBe(true);
    }
    // A provider name ("anthropic") is not a gateway adapter name.
    const bad = AgentRunContract.safeParse({
      ...validContract,
      model: { ...validContract.model, gateway: "anthropic" },
    });
    expect(bad.success).toBe(false);
  });

  it("rejects a malformed payload (missing repo)", () => {
    const { repo: _repo, ...withoutRepo } = validContract;
    expect(() => parseRunContract(withoutRepo)).toThrow();
  });
});

describe("SandboxProvider (Slice 7 — provider adapter contract)", () => {
  it("typechecks against a stub implementation", async () => {
    // A stub adapter must satisfy the full interface for this to compile.
    class StubProvider implements SandboxProvider {
      async create(input: CreateSandboxInput): Promise<SandboxHandle> {
        return { provider: "modal", id: input.runId };
      }
      async sendCommand(
        _handle: SandboxHandle,
        command: CommandEnvelope,
      ): Promise<{ ackId: string }> {
        return { ackId: command.idempotencyKey };
      }
      async stop(_handle: SandboxHandle): Promise<void> {}
      async destroy(_handle: SandboxHandle): Promise<void> {}
      async getStatus(_handle: SandboxHandle): Promise<SandboxStatus> {
        return { state: "running", lastHeartbeatAt: Date.now() };
      }
    }

    const provider: SandboxProvider = new StubProvider();
    const handle = await provider.create({
      runId: "run_123",
      tenantId: "org_123",
      controlPlaneUrl: "https://control.example",
      runToken: "short-lived-token",
      baseImage: "ghcr.io/acme/base:latest",
    });
    expect(handle).toEqual({ provider: "modal", id: "run_123" });

    const ack = await provider.sendCommand(handle, {
      sequence: 1,
      idempotencyKey: "key_1",
      command: { type: "start" },
    });
    expect(ack.ackId).toBe("key_1");

    const status = await provider.getStatus(handle);
    expect(status.state).toBe("running");
  });
});
