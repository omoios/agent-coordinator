import { z } from "zod";

/**
 * Platform events — the org-scoped real-time signals broadcast over
 * `GET /api/events/ws`. The chat's `EventsClient`
 * (`packages/sdk/src/events.ts`) is the consumer; this module is the
 * server-side source of truth that must stay name-compatible with it.
 *
 * Keep the `EventTypes` map identical to the SDK's. The two intentionally
 * duplicate (the SDK ships to consumers and cannot import from the worker),
 * so any change here must land in `packages/sdk/src/events.ts` too.
 */
export const EventTypes = {
  RunStatusChanged: "run.status_changed",
  SessionCreated: "session.created",
  SessionDeleted: "session.deleted",
  SecretUpdated: "secret.updated",
  SecretDeleted: "secret.deleted",
  EnvironmentChanged: "environment.changed",
  AuditEvent: "audit.event",
} as const;

export type EventType = (typeof EventTypes)[keyof typeof EventTypes];

/**
 * Wire shape of a single platform event. `type` is open (string) so producers
 * can emit new event kinds without a schema bump, but the known kinds live in
 * `EventTypes`. `orgId` is always the authoritative org of the producer — the
 * DO is addressed by `org:${orgId}` so a client only ever sees its own org's
 * events (tenant isolation by construction).
 */
export const platformEventSchema = z.object({
  type: z.string().min(1),
  orgId: z.string().min(1),
  data: z.record(z.string(), z.unknown()),
  timestamp: z.string().min(1),
});

export type PlatformEvent = z.infer<typeof platformEventSchema>;
