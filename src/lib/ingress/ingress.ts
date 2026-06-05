/**
 * Ingress — port for verifying and normalizing inbound HTTP requests
 * (architecture-ports.md §3).
 *
 * Every adapter (FakeIngress, GitHubWebhookIngress, etc.) implements this
 * contract so the control plane can validate authenticity, detect replays,
 * and project a caller's raw request into a typed SessionRequest.
 */

export interface RawRequest {
  source: string;
  headers: Record<string, string>;
  body: string;
}

export interface SessionRequest {
  source: string;
  tenantId: string;
  repo?: string;
  prompt?: string;
  idempotencyKey: string;
}

export interface IngressTrigger {
  /** Adapter label — "fake"; never a default. */
  readonly name: string;

  /**
   * Verify the authenticity and freshness of a raw request.
   *
   * Returns `false` when:
   * - The signature check fails (e.g. bad / missing `x-signature` header).
   * - The request body carries an `idempotencyKey` that has already been
   *   recorded (replay).
   *
   * Returns `true` when both checks pass.
   * A body that cannot be parsed as JSON is treated as unverifiable and
   * returns `false`.
   */
  verify(raw: RawRequest): Promise<boolean>;

  /**
   * Normalize a verified raw request into a typed SessionRequest.
   *
   * MUST reject (throw) when:
   * - The body is malformed JSON.
   * - The body is valid JSON but lacks a `tenantId` field.
   *
   * MUST record the extracted `idempotencyKey` so that subsequent
   * `verify()` calls can detect replays.
   */
  normalize(raw: RawRequest): Promise<SessionRequest>;
}
