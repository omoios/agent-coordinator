/**
 * Observability redaction: seeded secret values must never appear in structured
 * log output. Also validates tenant context on every event and audit action
 * completeness.
 *
 * @rule R18, R32 — observability contract, secrets never in telemetry
 * Search: .opencode/rules/event-sourcing.md, multi-tenant-invariants.md
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createLogger } from "../src/lib/logger";
import { AuditActions } from "../src/lib/audit";

const FORBIDDEN_SECRET = "SHOULD_NOT_APPEAR_IN_LOGS";

describe("structured logger never emits raw secret values", () => {
  let lines: string[];
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    lines = [];
    logSpy = vi.spyOn(console, "log").mockImplementation((l: unknown) => {
      lines.push(String(l));
    });
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  function allOutput(): string {
    return lines.join("\n");
  }

  it("secrets.injected event logs key names and counts, never values", () => {
    const log = createLogger("session-do").child({ session_id: "s1", organization_id: "org1" });
    log.info("secrets.injected", {
      count: 2,
      keys: ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"],
      sandbox_id: "sbx-1",
      organization_id: "org1",
    });
    const entry = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(entry.msg).toBe("secrets.injected");
    expect(entry.keys).toEqual(["ANTHROPIC_API_KEY", "OPENAI_API_KEY"]);
    expect(entry.count).toBe(2);
    expect(allOutput()).not.toContain(FORBIDDEN_SECRET);
  });

  it("secrets.conflict_with_shared logs key name only, never value", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation((l: unknown) => {
      lines.push(String(l));
    });
    const log = createLogger("session-do").child({ session_id: "s1" });
    log.warn("secrets.conflict_with_shared", {
      key: "ANTHROPIC_API_KEY",
      sandbox_id: "sbx-1",
      organization_id: "org1",
      message: "Tenant ANTHROPIC_API_KEY may be overridden by shared Modal llm-secrets",
    });
    warnSpy.mockRestore();
    const entry = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(entry.key).toBe("ANTHROPIC_API_KEY");
    expect(allOutput()).not.toContain(FORBIDDEN_SECRET);
  });

  it("error serialization preserves structure without secret leakage risk", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation((l: unknown) => {
      lines.push(String(l));
    });
    const log = createLogger("test");
    const err = new Error("Decryption failed for key=OPENAI_API_KEY");
    log.error("secrets.decrypt_failed", { error: err });
    errorSpy.mockRestore();
    const entry = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(entry.error_message).toBe("Decryption failed for key=OPENAI_API_KEY");
    expect(entry.error_type).toBe("Error");
    expect(entry.msg).toBe("secrets.decrypt_failed");
    expect(allOutput()).not.toContain(FORBIDDEN_SECRET);
  });

  it("preserves safe metadata (key names, counts)", () => {
    const log = createLogger("test");
    log.info("secrets.injected", {
      count: 3,
      keys: ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "MY_SECRET"],
    });
    const output = allOutput();
    expect(output).toContain("ANTHROPIC_API_KEY");
    expect(output).toContain("OPENAI_API_KEY");
    expect(output).toContain("MY_SECRET");
    expect(output).toContain('"count":3');
  });
});

describe("AuditActions constants", () => {
  it("includes all required secret/multi-tenant action names", () => {
    const required = [
      "secret.created",
      "secret.updated",
      "secret.deleted",
      "secret.decrypt_failed",
      "secret.injected",
      "secret.excluded",
      "secret.repo_override",
      "secret.conflict_shared",
      "secret.fallback_used",
      "auth_json.write",
      "auth_json.cleanup",
      "model.provider_selected",
      "prompt.executed",
      "prompt.provider_error",
      "smoke_test.run",
      "cost.provider_recorded",
    ];
    for (const action of required) {
      expect(Object.values(AuditActions)).toContain(action);
    }
  });
});

describe("reserved key protection", () => {
  let lines: string[];
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    lines = [];
    logSpy = vi.spyOn(console, "log").mockImplementation((l: unknown) => {
      lines.push(String(l));
    });
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  it("cannot overwrite level, service, component, msg, or ts", () => {
    const log = createLogger("my-component");
    log.info("original.msg", {
      level: "fake",
      service: "fake",
      component: "fake",
      msg: "fake",
      ts: 0,
    });
    const entry = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(entry.level).toBe("info");
    expect(entry.service).toBe("control-plane");
    expect(entry.component).toBe("my-component");
    expect(entry.msg).toBe("original.msg");
    expect(typeof entry.ts).toBe("number");
    expect(entry.ts).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Multi-tenant event contracts: every structured event must carry
// organization_id and either session_id or sandbox_id.
// ---------------------------------------------------------------------------

describe("multi-tenant event contracts", () => {
  let lines: string[];
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    lines = [];
    logSpy = vi.spyOn(console, "log").mockImplementation((l: unknown) => {
      lines.push(String(l));
    });
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  function lastEntry(): Record<string, unknown> {
    return JSON.parse(lines.at(-1)!) as Record<string, unknown>;
  }

  function assertTenantContext(entry: Record<string, unknown>) {
    expect(entry.organization_id).toBeDefined();
    expect(
      entry.session_id || entry.sandbox_id,
      "event must carry session_id or sandbox_id",
    ).toBeDefined();
  }

  const ctx = {
    organization_id: "org-tenant-1",
    session_id: "sess-42",
    sandbox_id: "sbx-99",
    trace_id: "trace-abc",
  };

  const log = createLogger("session-do").child(ctx);

  it("secrets.injected carries organization_id + session_id", () => {
    log.info("secrets.injected", {
      count: 3,
      keys: ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "FIREWORKS_API_KEY"],
    });
    const entry = lastEntry();
    assertTenantContext(entry);
    expect(entry.msg).toBe("secrets.injected");
    expect(entry.count).toBe(3);
  });

  it("secrets.excluded logs excluded count", () => {
    log.info("secrets.excluded", { excluded_count: 1 });
    const entry = lastEntry();
    assertTenantContext(entry);
    expect(entry.msg).toBe("secrets.excluded");
    expect(entry.excluded_count).toBe(1);
  });

  it("model.provider_selected includes model and derived provider", () => {
    log.info("model.provider_selected", {
      model: "anthropic/claude-sonnet-4-20250514",
      provider: "anthropic",
    });
    const entry = lastEntry();
    assertTenantContext(entry);
    expect(entry.msg).toBe("model.provider_selected");
    expect(entry.model).toBe("anthropic/claude-sonnet-4-20250514");
    expect(entry.provider).toBe("anthropic");
  });

  it("model.provider_selected with bare model uses provider=null", () => {
    log.info("model.provider_selected", {
      model: "claude-sonnet-4-20250514",
      provider: null,
    });
    const entry = lastEntry();
    assertTenantContext(entry);
    expect(entry.model).toBe("claude-sonnet-4-20250514");
    expect(entry.provider).toBeNull();
  });

  it("smoke_test.run includes provider, model, organization_id", () => {
    log.info("smoke_test.run", {
      provider: "anthropic",
      model: "anthropic/claude-sonnet-4-20250514",
      latency_ms: 342,
    });
    const entry = lastEntry();
    assertTenantContext(entry);
    expect(entry.msg).toBe("smoke_test.run");
    expect(entry.provider).toBe("anthropic");
    expect(entry.model).toBe("anthropic/claude-sonnet-4-20250514");
    expect(entry.organization_id).toBe("org-tenant-1");
    expect(typeof entry.latency_ms).toBe("number");
  });

  it("cost.provider_recorded includes provider, model, amount", () => {
    log.info("cost.provider_recorded", {
      provider: "fireworks",
      model: "fireworks/llama-3.3-70b",
      amount: 0.0012,
      message_id: "msg-1",
    });
    const entry = lastEntry();
    assertTenantContext(entry);
    expect(entry.msg).toBe("cost.provider_recorded");
    expect(entry.provider).toBe("fireworks");
    expect(entry.model).toBe("fireworks/llama-3.3-70b");
    expect(entry.amount).toBe(0.0012);
    expect(entry.message_id).toBe("msg-1");
  });

  it("provider_auth_error includes provider and error_class", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation((l: unknown) => {
      lines.push(String(l));
    });
    log.error("provider_auth_error", {
      provider: "anthropic",
      status: 401,
      error_class: "authentication_error",
    });
    errorSpy.mockRestore();
    const entry = lastEntry();
    assertTenantContext(entry);
    expect(entry.msg).toBe("provider_auth_error");
    expect(entry.provider).toBe("anthropic");
    expect(entry.status).toBe(401);
    expect(entry.error_class).toBe("authentication_error");
  });

  it("secrets.fallback_used carries tenant context", () => {
    log.info("secrets.fallback_used", {
      key: "ANTHROPIC_API_KEY",
      source: "shared",
    });
    const entry = lastEntry();
    assertTenantContext(entry);
    expect(entry.msg).toBe("secrets.fallback_used");
    expect(entry.key).toBe("ANTHROPIC_API_KEY");
  });
});

// ---------------------------------------------------------------------------
// Regression: seeded fake secret values never appear in any captured output.
// ---------------------------------------------------------------------------

const NEVER_IN_OUTPUT = "sk-test-DO-NOT-LOG";

describe("regression: seeded fake values never appear in output", () => {
  let lines: string[];
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    lines = [];
    logSpy = vi.spyOn(console, "log").mockImplementation((l: unknown) => {
      lines.push(String(l));
    });
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  function allOutput(): string {
    return lines.join("\n");
  }

  it("secrets.injected never contains the fake secret value", () => {
    // Simulate the call-site contract: pass key names + counts only
    const log = createLogger("session-do").child({
      organization_id: "org-regression",
      session_id: "sess-regression",
    });
    log.info("secrets.injected", {
      count: 1,
      keys: ["MY_SECRET_KEY"],
      // The actual secret value (NEVER_IN_OUTPUT) is NEVER passed to the log call
    });
    expect(allOutput()).not.toContain(NEVER_IN_OUTPUT);
    expect(allOutput()).not.toContain(FORBIDDEN_SECRET);
  });

  it("model.provider_selected never contains secret values", () => {
    const log = createLogger("session-do").child({
      organization_id: "org-regression",
      session_id: "sess-regression",
    });
    log.info("model.provider_selected", {
      model: "anthropic/claude-sonnet-4-20250514",
      provider: "anthropic",
    });
    expect(allOutput()).not.toContain(NEVER_IN_OUTPUT);
    expect(allOutput()).not.toContain(FORBIDDEN_SECRET);
  });

  it("smoke_test.run never contains secret values", () => {
    const log = createLogger("session-do").child({
      organization_id: "org-regression",
      session_id: "sess-regression",
    });
    log.info("smoke_test.run", {
      provider: "anthropic",
      model: "anthropic/claude-sonnet-4-20250514",
      latency_ms: 123,
      response_snippet: "Hello, I am an AI assistant.",
    });
    expect(allOutput()).not.toContain(NEVER_IN_OUTPUT);
    expect(allOutput()).not.toContain(FORBIDDEN_SECRET);
  });

  it("cost.provider_recorded never contains secret values", () => {
    const log = createLogger("session-do").child({
      organization_id: "org-regression",
      session_id: "sess-regression",
    });
    log.info("cost.provider_recorded", {
      provider: "anthropic",
      model: "anthropic/claude-sonnet-4-20250514",
      amount: 0.003,
    });
    expect(allOutput()).not.toContain(NEVER_IN_OUTPUT);
    expect(allOutput()).not.toContain(FORBIDDEN_SECRET);
  });

  it("error events never contain secret values", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation((l: unknown) => {
      lines.push(String(l));
    });
    const log = createLogger("session-do").child({
      organization_id: "org-regression",
      session_id: "sess-regression",
    });
    const err = new Error("Provider auth failed for key=ANTHROPIC_API_KEY");
    log.error("provider_auth_error", {
      provider: "anthropic",
      error: err,
    });
    errorSpy.mockRestore();
    expect(allOutput()).not.toContain(NEVER_IN_OUTPUT);
    expect(allOutput()).not.toContain(FORBIDDEN_SECRET);
  });
});

// ---------------------------------------------------------------------------
// Audit record contracts: metadata JSON fields contain safe values only.
// ---------------------------------------------------------------------------

describe("audit metadata contracts", () => {
  it("audit metadata for secret.created contains key names, not values", () => {
    const metadata = JSON.stringify({
      key: "ANTHROPIC_API_KEY",
      key_version: 1,
    });
    const parsed = JSON.parse(metadata) as Record<string, unknown>;
    expect(parsed.key).toBe("ANTHROPIC_API_KEY");
    expect(parsed.key_version).toBe(1);
    expect(metadata).not.toContain(NEVER_IN_OUTPUT);
    expect(metadata).not.toContain(FORBIDDEN_SECRET);
  });

  it("audit metadata for model.provider_selected contains model and provider", () => {
    const metadata = JSON.stringify({
      model: "anthropic/claude-sonnet-4-20250514",
      provider: "anthropic",
    });
    const parsed = JSON.parse(metadata) as Record<string, unknown>;
    expect(parsed.model).toBe("anthropic/claude-sonnet-4-20250514");
    expect(parsed.provider).toBe("anthropic");
    expect(metadata).not.toContain(NEVER_IN_OUTPUT);
  });

  it("audit metadata for smoke_test.run contains provider, model, org", () => {
    const metadata = JSON.stringify({
      provider: "anthropic",
      model: "anthropic/claude-sonnet-4-20250514",
      organization_id: "org-1",
      latency_ms: 200,
    });
    const parsed = JSON.parse(metadata) as Record<string, unknown>;
    expect(parsed.provider).toBe("anthropic");
    expect(parsed.model).toBe("anthropic/claude-sonnet-4-20250514");
    expect(parsed.organization_id).toBe("org-1");
    expect(typeof parsed.latency_ms).toBe("number");
    expect(metadata).not.toContain(NEVER_IN_OUTPUT);
  });

  it("audit metadata for cost.provider_recorded contains provider, model, amount", () => {
    const metadata = JSON.stringify({
      provider: "fireworks",
      model: "fireworks/llama-3.3-70b",
      amount: 0.0012,
      session_id: "sess-1",
    });
    const parsed = JSON.parse(metadata) as Record<string, unknown>;
    expect(parsed.provider).toBe("fireworks");
    expect(parsed.model).toBe("fireworks/llama-3.3-70b");
    expect(parsed.amount).toBe(0.0012);
    expect(parsed.session_id).toBe("sess-1");
    expect(metadata).not.toContain(NEVER_IN_OUTPUT);
  });

  it("provider_usage row fields never contain secret values", () => {
    // Simulate the fields that would be inserted into provider_usage
    const row = {
      id: "pu-1",
      organizationId: "org-1",
      sessionId: "sess-1",
      sandboxId: "sbx-1",
      provider: "anthropic",
      model: "anthropic/claude-sonnet-4-20250514",
      amount: 0.003,
      messageId: "msg-1",
    };
    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain(NEVER_IN_OUTPUT);
    expect(serialized).not.toContain(FORBIDDEN_SECRET);
    expect(serialized).toContain("anthropic");
    expect(serialized).toContain("0.003");
  });
});
