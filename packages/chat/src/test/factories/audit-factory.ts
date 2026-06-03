export interface AuditEntry {
  id: string;
  time: string;
  actor: string;
  event: string;
  details: string;
  orgId: string;
  sessionId?: string;
}

function createAuditEntryId(seed?: string): string {
  return seed ? `evt_${seed}` : `evt_${Math.random().toString(36).slice(2, 8)}`;
}

export function fakeAuditEntry(overrides?: Partial<AuditEntry>): AuditEntry {
  return {
    id: createAuditEntryId(),
    time: new Date().toISOString(),
    actor: "user_demo",
    event: "session.created",
    details: "Created a new session",
    orgId: "org_demo",
    ...overrides,
  };
}

export function fakeAuditEntries(count = 5, overrides?: Partial<AuditEntry>): AuditEntry[] {
  const events = [
    "session.created",
    "run.completed",
    "secret.updated",
    "apiKey.created",
    "run.failed",
  ];

  return Array.from({ length: count }, (_, index) =>
    fakeAuditEntry({
      event: events[index % events.length],
      ...overrides,
      id: overrides?.id ?? createAuditEntryId(String(index)),
    }),
  );
}
