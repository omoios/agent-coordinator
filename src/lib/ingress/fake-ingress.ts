/**
 * FakeIngress — in-memory IngressTrigger for tests (architecture-ports.md §7).
 *
 * - Signature verification: compares `x-signature` header against `sig:<secret>`.
 * - Replay detection: tracks idempotency keys in a caller-supplied or internal Set.
 * - Normalise: JSON-decodes the body, validates `tenantId`, records key.
 *
 * DI: constructor accepts optional `{ secret, seenKeys }` overrides.
 * Pass a shared `seenKeys` Set to seed known keys or inspect recorded ones.
 */

import type { IngressTrigger, RawRequest, SessionRequest } from "./ingress";

export class FakeIngress implements IngressTrigger {
  readonly name = "fake";

  readonly #secret: string;
  readonly #seenKeys: Set<string>;

  constructor(opts?: { secret?: string; seenKeys?: Set<string> }) {
    this.#secret = opts?.secret ?? "";
    this.#seenKeys = opts?.seenKeys ?? new Set();
  }

  async verify(raw: RawRequest): Promise<boolean> {
    // ── Signature check ──────────────────────────────────────────
    const expectedSig = `sig:${this.#secret}`;
    if (raw.headers["x-signature"] !== expectedSig) {
      return false;
    }

    // ── Replay check ─────────────────────────────────────────────
    let parsed: { idempotencyKey?: unknown };
    try {
      parsed = JSON.parse(raw.body);
    } catch {
      return false;
    }

    if (
      typeof parsed.idempotencyKey === "string" &&
      parsed.idempotencyKey.length > 0 &&
      this.#seenKeys.has(parsed.idempotencyKey)
    ) {
      return false;
    }

    return true;
  }

  async normalize(raw: RawRequest): Promise<SessionRequest> {
    // ── Parse ────────────────────────────────────────────────────
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw.body);
    } catch {
      throw new Error("Malformed JSON in request body");
    }

    // ── Validate ─────────────────────────────────────────────────
    if (typeof parsed.tenantId !== "string" || parsed.tenantId.length === 0) {
      throw new Error("Missing or invalid tenantId in request body");
    }

    // ── Project ──────────────────────────────────────────────────
    const sessionRequest: SessionRequest = {
      source: raw.source,
      tenantId: parsed.tenantId,
      repo: typeof parsed.repo === "string" ? parsed.repo : undefined,
      prompt: typeof parsed.prompt === "string" ? parsed.prompt : undefined,
      idempotencyKey:
        typeof parsed.idempotencyKey === "string" ? parsed.idempotencyKey : "",
    };

    // ── Record idempotencyKey for replay detection ───────────────
    if (sessionRequest.idempotencyKey.length > 0) {
      this.#seenKeys.add(sessionRequest.idempotencyKey);
    }

    return sessionRequest;
  }
}
