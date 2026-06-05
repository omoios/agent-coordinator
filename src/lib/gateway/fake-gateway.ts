import type { ModelGateway, RunKey } from "./model-gateway";

interface MintRecord {
  key: string;
  baseUrl: string;
  expiresAt: number | null;
  allowedRoutes: string[];
  maxSpendCents: number | null;
}

interface CallRecord {
  method: "mintRunKey" | "getUsage" | "revokeRunKey";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- intentional opaque record; see below
  args: Record<string, unknown>;
}

/**
 * In-memory FakeGateway for tests and the all-Fakes walking skeleton.
 *
 * - Records every method invocation in `calls` for assertion.
 * - Exposes `setUsage` to seed spend data and `isRevoked` to query revoke state.
 * - THROWS when `mintRunKey` receives an empty `allowedRoutes` array.
 *
 * DI: constructor accepts optional `{ baseUrl, now }` overrides.
 */
export class FakeGateway implements ModelGateway {
  readonly name = "fake";

  /** Ordered log of every method invocation. Test-accessible for routing/spend assertions. */
  readonly calls: Array<CallRecord & { result?: unknown }> = [];

  readonly #mints = new Map<string, MintRecord>();
  readonly #usage = new Map<string, { spentCents: number; tokens: number }>();
  readonly #revoked = new Set<string>();
  readonly #baseUrl: string;
  readonly #now: () => number;
  #keyCounter = 0;

  constructor(opts?: { baseUrl?: string; now?: () => number }) {
    this.#baseUrl = opts?.baseUrl ?? "http://fake-gateway.invalid";
    this.#now = opts?.now ?? (() => Date.now());
  }

  async mintRunKey(input: {
    runId: string;
    allowedRoutes: string[];
    maxSpendCents?: number | null;
    ttlSeconds?: number;
  }): Promise<RunKey> {
    if (input.allowedRoutes.length === 0) {
      const err = new Error("allowedRoutes must not be empty");
      this.calls.push({ method: "mintRunKey", args: input as unknown as Record<string, unknown>, result: err });
      throw err;
    }

    this.#keyCounter++;
    const key = `fake-key-${this.#keyCounter}`;
    const expiresAt =
      input.ttlSeconds != null ? this.#now() + input.ttlSeconds * 1000 : null;

    const record: MintRecord = {
      key,
      baseUrl: this.#baseUrl,
      expiresAt,
      allowedRoutes: input.allowedRoutes,
      maxSpendCents: input.maxSpendCents ?? null,
    };
    this.#mints.set(input.runId, record);

    const result: RunKey = { key, baseUrl: this.#baseUrl, expiresAt };
    this.calls.push({ method: "mintRunKey", args: input as unknown as Record<string, unknown>, result });
    return result;
  }

  async getUsage(runId: string): Promise<{ spentCents: number; tokens: number }> {
    const usage = this.#usage.get(runId) ?? { spentCents: 0, tokens: 0 };
    this.calls.push({ method: "getUsage", args: { runId }, result: usage });
    return usage;
  }

  async revokeRunKey(runId: string): Promise<void> {
    this.#revoked.add(runId);
    this.calls.push({ method: "revokeRunKey", args: { runId } });
  }

  // ── Test helpers ───────────────────────────────────────────────

  /** Seed usage data for a run before calling getUsage. */
  setUsage(runId: string, usage: { spentCents: number; tokens: number }): void {
    this.#usage.set(runId, usage);
  }

  /** Query whether revokeRunKey was called for this runId. */
  isRevoked(runId: string): boolean {
    return this.#revoked.has(runId);
  }
}
