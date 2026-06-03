import type { SessionRow } from "@agent-coordinator/sdk";

function createSessionId(seed?: string): string {
  return seed ? `ses_${seed}` : `ses_${Math.random().toString(36).slice(2, 8)}`;
}

export function fakeSession(overrides?: Partial<SessionRow>): SessionRow {
  const now = new Date().toISOString();

  return {
    id: createSessionId(),
    organizationId: "org_demo",
    createdByUserId: "user_demo",
    title: "Sample session",
    status: "active",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

export function fakeSessions(count = 3, overrides?: Partial<SessionRow>): SessionRow[] {
  return Array.from({ length: count }, (_, index) =>
    fakeSession({
      title: `Session ${index + 1}`,
      ...overrides,
      id: overrides?.id ?? createSessionId(String(index)),
    }),
  );
}
