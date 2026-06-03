import { SELF } from 'cloudflare:test';
import { describe, it, expect, beforeAll } from 'vitest';
import { signupPrincipal, resetSchema } from './helpers/auth';

describe('WebSocket DO Routing', () => {
  let primaryCookie: string;
  let primarySessionId: string;

  beforeAll(async () => {
    await resetSchema();

    const principal = await signupPrincipal('ws-primary');
    primaryCookie = principal.cookie;

    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: primaryCookie },
      body: JSON.stringify({ title: 'WS Test Session' }),
    });
    expect(createRes.status).toBe(201);
    primarySessionId = ((await createRes.json()) as { id: string }).id;
  });

  it('returns 401 without authentication', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions/fake-id/ws');
    expect(res.status).toBe(401);

    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Unauthorized');
  });

  it('returns 404 for non-existent session', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions/nonexistent-id/ws', {
      headers: { Cookie: primaryCookie },
    });
    expect(res.status).toBe(404);
  });

  it('returns 404 for cross-org access (not 403)', async () => {
    const other = await signupPrincipal('ws-cross');

    // User B (different org) must get 404, not 403 — avoids info leakage
    const res = await SELF.fetch(`http://localhost/api/sessions/${primarySessionId}/ws`, {
      headers: { Cookie: other.cookie },
    });
    expect(res.status).toBe(404);
  });

  it('forwards valid session request to DO and returns 101 upgrade', async () => {
    const res = await SELF.fetch(`http://localhost/api/sessions/${primarySessionId}/ws`, {
      headers: {
        Cookie: primaryCookie,
        Upgrade: 'websocket',
      },
    });
    expect(res.status).toBe(101);
  });
});
