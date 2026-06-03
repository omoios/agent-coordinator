import type { PlatformEvent } from "../schemas/platform-event";

/**
 * The minimal binding surface needed to address an OrgEventsDO. Both the
 * worker's `Bindings` and the DO's `Env` satisfy this, so HTTP handlers and the
 * SessionDO can share one push helper.
 */
export interface OrgEventsBinding {
  ORG_EVENTS?: DurableObjectNamespace;
}

/**
 * Stable DO name for an org's event hub. The route and every producer MUST use
 * this so they all reach the same per-org DO. The `org:` prefix mirrors the
 * SessionDO's `${org}:${session}` convention and keeps the namespace tenant-keyed.
 */
export function orgEventsDoName(organizationId: string): string {
  return `org:${organizationId}`;
}

/**
 * Fire-and-forget broadcast of a platform event to the org's OrgEventsDO.
 *
 * Best-effort by design: the originating mutation (session create, secret
 * write, run completion) has already committed and MUST NOT fail or block on
 * the notification. Errors are swallowed. When `ORG_EVENTS` is unbound (older
 * deploys / some test bindings) this is a no-op.
 *
 * The caller is responsible for passing the producer's authoritative
 * `event.orgId` — this helper routes strictly by that value, so a producer can
 * never address another tenant's hub.
 */
export async function pushOrgEvent(
  env: OrgEventsBinding,
  event: PlatformEvent,
): Promise<void> {
  if (!env.ORG_EVENTS) return;
  try {
    const id = env.ORG_EVENTS.idFromName(orgEventsDoName(event.orgId));
    const stub = env.ORG_EVENTS.get(id);
    await stub.fetch("http://org-events/publish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
    });
  } catch {
    // best-effort — the mutation already succeeded; never propagate.
  }
}
