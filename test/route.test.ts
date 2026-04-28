import { SELF, env } from 'cloudflare:test';
import { describe, it, expect, beforeAll } from 'vitest';

const TEST_USER = {
  email: `test-${Date.now()}@example.com`,
  password: 'testpass123',
  name: 'Route Tester',
};

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS \`user\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`name\` text NOT NULL,
  \`email\` text NOT NULL,
  \`email_verified\` integer DEFAULT false NOT NULL,
  \`image\` text,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`updated_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS \`user_email_unique\` ON \`user\` (\`email\`);

CREATE TABLE IF NOT EXISTS \`organization\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`name\` text NOT NULL,
  \`slug\` text NOT NULL,
  \`logo\` text,
  \`created_at\` integer NOT NULL,
  \`metadata\` text
);
CREATE UNIQUE INDEX IF NOT EXISTS \`organization_slug_unique\` ON \`organization\` (\`slug\`);

CREATE TABLE IF NOT EXISTS \`account\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`account_id\` text NOT NULL,
  \`provider_id\` text NOT NULL,
  \`user_id\` text NOT NULL,
  \`access_token\` text,
  \`refresh_token\` text,
  \`id_token\` text,
  \`access_token_expires_at\` integer,
  \`refresh_token_expires_at\` integer,
  \`scope\` text,
  \`password\` text,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`updated_at\` integer NOT NULL,
  FOREIGN KEY (\`user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS \`account_userId_idx\` ON \`account\` (\`user_id\`);

CREATE TABLE IF NOT EXISTS \`invitation\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`email\` text NOT NULL,
  \`role\` text,
  \`status\` text DEFAULT 'pending' NOT NULL,
  \`expires_at\` integer NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`inviter_id\` text NOT NULL,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`inviter_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS \`invitation_organizationId_idx\` ON \`invitation\` (\`organization_id\`);
CREATE INDEX IF NOT EXISTS \`invitation_email_idx\` ON \`invitation\` (\`email\`);

CREATE TABLE IF NOT EXISTS \`member\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`user_id\` text NOT NULL,
  \`role\` text DEFAULT 'member' NOT NULL,
  \`created_at\` integer NOT NULL,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS \`member_organizationId_idx\` ON \`member\` (\`organization_id\`);
CREATE INDEX IF NOT EXISTS \`member_userId_idx\` ON \`member\` (\`user_id\`);

CREATE TABLE IF NOT EXISTS \`session\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`expires_at\` integer NOT NULL,
  \`token\` text NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`updated_at\` integer NOT NULL,
  \`ip_address\` text,
  \`user_agent\` text,
  \`user_id\` text NOT NULL,
  \`active_organization_id\` text,
  FOREIGN KEY (\`user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX IF NOT EXISTS \`session_token_unique\` ON \`session\` (\`token\`);
CREATE INDEX IF NOT EXISTS \`session_userId_idx\` ON \`session\` (\`user_id\`);

CREATE TABLE IF NOT EXISTS \`verification\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`identifier\` text NOT NULL,
  \`value\` text NOT NULL,
  \`expires_at\` integer NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`updated_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
CREATE INDEX IF NOT EXISTS \`verification_identifier_idx\` ON \`verification\` (\`identifier\`);

CREATE TABLE IF NOT EXISTS \`session_index\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`created_by_user_id\` text NOT NULL,
  \`title\` text NOT NULL,
  \`status\` text DEFAULT 'active' NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`updated_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`created_by_user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS \`session_index_organization_id_idx\` ON \`session_index\` (\`organization_id\`);
`;

describe('Auth and Session routes', () => {
  let cookie: string;

  beforeAll(async () => {
    const statements = SCHEMA_SQL.split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const sql of statements) {
      await env.DB.prepare(`${sql};`).run();
    }

    const signupRes = await SELF.fetch('http://localhost/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(TEST_USER),
    });
    expect(signupRes.status).toBe(200);

    let setCookie = signupRes.headers.get('Set-Cookie');

    if (!setCookie && 'getSetCookie' in signupRes.headers) {
      const cookies = (signupRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      setCookie = cookies.find((c) => c.includes('better-auth')) || cookies[0];
    }

    if (!setCookie) {
      throw new Error('No Set-Cookie header returned from signup. Auth cookie extraction failed.');
    }

    cookie = setCookie;
  });

  it('GET /api/sessions without auth returns 401', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions');
    expect(res.status).toBe(401);
  });

  it('POST /api/sessions without auth returns 401', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions', { method: 'POST' });
    expect(res.status).toBe(401);
  });

  it('GET /api/sessions with auth returns session list', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions', {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
  });

  it('POST /api/sessions with bad JSON returns 400', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: 'not-json',
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBeDefined();
  });

  it('POST /api/sessions without title returns 400', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it('POST /api/sessions with title creates session', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ title: 'Test Session' }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.id).toBeDefined();
    expect(body.title).toBe('Test Session');
    expect(body.status).toBe('active');
    expect(body.organizationId).toBeDefined();
    expect(body.createdByUserId).toBeDefined();
  });

  it('POST /api/sessions with empty title returns 400', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ title: '' }),
    });
    expect(res.status).toBe(400);
  });

  it('GET /api/sessions includes created session', async () => {
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ title: 'List Check' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };

    const listRes = await SELF.fetch('http://localhost/api/sessions', {
      headers: { Cookie: cookie },
    });
    const list = (await listRes.json()) as Array<{ id: string }>;
    expect(list.some((s) => s.id === created.id)).toBe(true);
  });

  it('GET /api/sessions returns only user org sessions', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions', {
      headers: { Cookie: cookie },
    });
    const list = (await res.json()) as Array<{ organizationId: string }>;
    const orgIds = new Set(list.map((s) => s.organizationId));
    expect(orgIds.size).toBeLessThanOrEqual(1);
  });

  it('rejects stale activeOrganizationId with 403 (fail closed)', async () => {
    // Find the user ID for this test's user
    const userResult = await env.DB.prepare(
      `SELECT id FROM user WHERE email = ?`,
    ).bind(TEST_USER.email).run();
    const userId = (userResult.results[0] as { id: string }).id;
    expect(userId).toBeDefined();

    // Find the session for this specific user
    const sessionsByUser = await env.DB.prepare(
      `SELECT token FROM session WHERE user_id = ? LIMIT 1`,
    ).bind(userId).run();
    const { token } = sessionsByUser.results[0] as { token: string };
    expect(token).toBeDefined();

    await env.DB.prepare(
      `UPDATE session SET active_organization_id = 'bogus-org-id' WHERE token = ?`,
    ).bind(token).run();

    const res = await SELF.fetch('http://localhost/api/sessions', {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('Organization context invalid');

    await env.DB.prepare(
      `UPDATE session SET active_organization_id = NULL WHERE token = ?`,
    ).bind(token).run();
  });
});

describe('Multi-org isolation', () => {
  let multiCookie: string;
  let multiUserId: string;
  let personalOrgId: string;
  let sessionToken: string;

  beforeAll(async () => {
    const statements = SCHEMA_SQL.split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const sql of statements) {
      await env.DB.prepare(`${sql};`).run();
    }

    const multiUser = {
      email: `test-multi-${Date.now()}@example.com`,
      password: 'testpass123',
      name: 'Multi Org Tester',
    };

    const signupRes = await SELF.fetch('http://localhost/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(multiUser),
    });
    expect(signupRes.status).toBe(200);

    let setCookie = signupRes.headers.get('Set-Cookie');

    if (!setCookie && 'getSetCookie' in signupRes.headers) {
      const cookies = (signupRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      setCookie = cookies.find((c) => c.includes('better-auth')) || cookies[0];
    }

    if (!setCookie) {
      throw new Error('No Set-Cookie header returned from signup. Auth cookie extraction failed.');
    }

    multiCookie = setCookie;

    const userRes = await env.DB.prepare('SELECT id FROM user WHERE email = ?').bind(multiUser.email).run();
    multiUserId = (userRes.results[0] as { id: string }).id;

    const orgRes = await env.DB.prepare(
      `SELECT id FROM organization WHERE metadata LIKE '%personal%' AND id IN (SELECT organization_id FROM member WHERE user_id = ?)`
    ).bind(multiUserId).run();
    personalOrgId = (orgRes.results[0] as { id: string }).id;

    await env.DB.prepare(
      `INSERT INTO organization (id, name, slug, created_at) VALUES ('test-second-org-id', 'Second Org', 'second-org', unixepoch('subsecond') * 1000);`
    ).run();

    await env.DB.prepare(
      `INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('test-member-2-id', 'test-second-org-id', ?, 'member', unixepoch('subsecond') * 1000 + 1);`
    ).bind(multiUserId).run();

    const tokenRes = await env.DB.prepare(
      `SELECT token FROM session WHERE user_id = ? AND active_organization_id IS NULL LIMIT 1`
    ).bind(multiUserId).run();
    sessionToken = (tokenRes.results[0] as { token: string }).token;
  });

  it('signup creates exactly one personal organization', async () => {
    const res = await env.DB.prepare(
      `SELECT COUNT(*) as count FROM organization WHERE metadata LIKE '%personal%' AND id IN (SELECT organization_id FROM member WHERE user_id = ?)`
    ).bind(multiUserId).run();
    const { count } = res.results[0] as { count: number };
    expect(count).toBe(1);
  });

  it('signup creates member row for personal org', async () => {
    const res = await env.DB.prepare(
      `SELECT COUNT(*) as count FROM member WHERE user_id = ? AND organization_id = ?`
    ).bind(multiUserId, personalOrgId).run();
    const { count } = res.results[0] as { count: number };
    expect(count).toBe(1);
  });

  it('activeOrganizationId set to second org uses second org', async () => {
    await env.DB.prepare(
      `UPDATE session SET active_organization_id = 'test-second-org-id' WHERE token = ?`
    ).bind(sessionToken).run();

    const res = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: multiCookie },
      body: JSON.stringify({ title: 'Second Org Session' }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { organizationId: string };
    expect(body.organizationId).toBe('test-second-org-id');

    await env.DB.prepare(
      `UPDATE session SET active_organization_id = NULL WHERE token = ?`
    ).bind(sessionToken).run();
  });

  it('session created in second org is NOT visible in personal org list', async () => {
    await env.DB.prepare(
      `UPDATE session SET active_organization_id = 'test-second-org-id' WHERE token = ?`
    ).bind(sessionToken).run();

    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: multiCookie },
      body: JSON.stringify({ title: 'Isolated Session' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { organizationId: string };
    expect(created.organizationId).toBe('test-second-org-id');

    await env.DB.prepare(
      `UPDATE session SET active_organization_id = NULL WHERE token = ?`
    ).bind(sessionToken).run();

    const listRes = await SELF.fetch('http://localhost/api/sessions', {
      headers: { Cookie: multiCookie },
    });
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as Array<{ organizationId: string }>;
    expect(list.some((s) => s.organizationId === 'test-second-org-id')).toBe(false);
  });

  it('no activeOrganizationId with multiple memberships falls back to earliest (personal) org', async () => {
    await env.DB.prepare(
      `UPDATE session SET active_organization_id = NULL WHERE token = ?`
    ).bind(sessionToken).run();

    const res = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: multiCookie },
      body: JSON.stringify({ title: 'Fallback Session' }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { organizationId: string };
    expect(body.organizationId).toBe(personalOrgId);

    const listRes = await SELF.fetch('http://localhost/api/sessions', {
      headers: { Cookie: multiCookie },
    });
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as Array<{ organizationId: string }>;
    for (const session of list) {
      expect(session.organizationId).toBe(personalOrgId);
    }
  });

  it('GET /api/sessions for second org returns only second org sessions', async () => {
    await env.DB.prepare(
      `UPDATE session SET active_organization_id = 'test-second-org-id' WHERE token = ?`
    ).bind(sessionToken).run();

    const createRes1 = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: multiCookie },
      body: JSON.stringify({ title: 'Second Org Session 1' }),
    });
    expect(createRes1.status).toBe(201);

    const createRes2 = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: multiCookie },
      body: JSON.stringify({ title: 'Second Org Session 2' }),
    });
    expect(createRes2.status).toBe(201);

    const listRes = await SELF.fetch('http://localhost/api/sessions', {
      headers: { Cookie: multiCookie },
    });
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as Array<{ organizationId: string }>;
    for (const session of list) {
      expect(session.organizationId).toBe('test-second-org-id');
    }

    await env.DB.prepare(
      `UPDATE session SET active_organization_id = NULL WHERE token = ?`
    ).bind(sessionToken).run();
  });

  it('rejects stale activeOrganizationId with 403', async () => {
    await env.DB.prepare(
      `UPDATE session SET active_organization_id = 'definitely-not-an-org' WHERE token = ?`
    ).bind(sessionToken).run();

    const res = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: multiCookie },
      body: JSON.stringify({ title: 'Should Fail' }),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('Organization context invalid');

    await env.DB.prepare(
      `UPDATE session SET active_organization_id = NULL WHERE token = ?`
    ).bind(sessionToken).run();
  });
});

describe('Expansion features', () => {
  let expandCookie: string;
  let expandUserId: string;
  let expandToken: string;

  beforeAll(async () => {
    const statements = SCHEMA_SQL.split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const sql of statements) {
      await env.DB.prepare(`${sql};`).run();
    }

    const expandUser = {
      email: `test-expand-${Date.now()}@example.com`,
      password: 'testpass123',
      name: 'Expansion Tester',
    };

    const signupRes = await SELF.fetch('http://localhost/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(expandUser),
    });
    expect(signupRes.status).toBe(200);

    let setCookie = signupRes.headers.get('Set-Cookie');

    if (!setCookie && 'getSetCookie' in signupRes.headers) {
      const cookies = (signupRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      setCookie = cookies.find((c) => c.includes('better-auth')) || cookies[0];
    }

    if (!setCookie) {
      throw new Error('No Set-Cookie header returned from signup. Auth cookie extraction failed.');
    }

    expandCookie = setCookie;

    const userRes = await env.DB.prepare('SELECT id FROM user WHERE email = ?').bind(expandUser.email).run();
    expandUserId = (userRes.results[0] as { id: string }).id;

    const tokenRes = await env.DB.prepare(
      `SELECT token FROM session WHERE user_id = ? LIMIT 1`
    ).bind(expandUserId).run();
    expandToken = (tokenRes.results[0] as { token: string }).token;
  });

  it('GET /api/me without auth returns 401', async () => {
    const res = await SELF.fetch('http://localhost/api/me');
    expect(res.status).toBe(401);
  });

  it('GET /api/me returns userId and organizationId', async () => {
    const res = await SELF.fetch('http://localhost/api/me', {
      headers: { Cookie: expandCookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { userId: string; organizationId: string };
    expect(typeof body.userId).toBe('string');
    expect(typeof body.organizationId).toBe('string');
  });

  it('GET /api/sessions/:id returns session by ID', async () => {
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: expandCookie },
      body: JSON.stringify({ title: 'Expansion Session' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string; title: string };

    const res = await SELF.fetch(`http://localhost/api/sessions/${created.id}`, {
      headers: { Cookie: expandCookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; title: string };
    expect(body.id).toBe(created.id);
    expect(body.title).toBe('Expansion Session');
  });

  it('GET /api/sessions/:id for non-existent ID returns 404', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions/nonexistent-id', {
      headers: { Cookie: expandCookie },
    });
    expect(res.status).toBe(404);
  });

  it('Bearer token auth works for GET /api/me', async () => {
    const res = await SELF.fetch('http://localhost/api/me', {
      headers: { Authorization: `Bearer ${expandToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { userId: string; organizationId: string };
    expect(typeof body.userId).toBe('string');
    expect(typeof body.organizationId).toBe('string');
  });

  it('Bearer token auth works for POST /api/sessions', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${expandToken}` },
      body: JSON.stringify({ title: 'Bearer Test' }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; title: string };
    expect(body.id).toBeDefined();
    expect(body.title).toBe('Bearer Test');
  });

  it('lazy personal org creation for user with no memberships', async () => {
    const orgRes = await env.DB.prepare(
      `SELECT organization_id FROM member WHERE user_id = ?`
    ).bind(expandUserId).run();
    const orgId = (orgRes.results[0] as { organization_id: string }).organization_id;

    await env.DB.prepare('DELETE FROM organization WHERE id = ?').bind(orgId).run();

    const userRes = await env.DB.prepare('SELECT id FROM user WHERE id = ?').bind(expandUserId).run();
    expect(userRes.results.length).toBe(1);

    const res = await SELF.fetch('http://localhost/api/me', {
      headers: { Cookie: expandCookie },
    });
    expect(res.status).toBe(200);

    const newOrgRes = await env.DB.prepare(
      `SELECT o.id FROM organization o JOIN member m ON o.id = m.organization_id WHERE m.user_id = ? AND o.metadata LIKE '%personal%'`
    ).bind(expandUserId).run();
    expect(newOrgRes.results.length).toBe(1);

    const memberRes = await env.DB.prepare(
      `SELECT COUNT(*) as count FROM member WHERE user_id = ?`
    ).bind(expandUserId).run();
    const { count } = memberRes.results[0] as { count: number };
    expect(count).toBe(1);
  });

  it('GET /api/sessions/:id without auth returns 401', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions/some-id');
    expect(res.status).toBe(401);
  });
});

describe('Session CRUD completeness', () => {
  let crudCookie: string;
  let otherCookie: string;

  beforeAll(async () => {
    const statements = SCHEMA_SQL.split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const sql of statements) {
      await env.DB.prepare(`${sql};`).run();
    }

    const crudUser = {
      email: `test-crud-${Date.now()}@example.com`,
      password: 'testpass123',
      name: 'CRUD Tester',
    };

    const signupRes = await SELF.fetch('http://localhost/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(crudUser),
    });
    expect(signupRes.status).toBe(200);

    let setCookie = signupRes.headers.get('Set-Cookie');
    if (!setCookie && 'getSetCookie' in signupRes.headers) {
      const cookies = (signupRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      setCookie = cookies.find((c) => c.includes('better-auth')) || cookies[0];
    }
    if (!setCookie) throw new Error('No cookie from signup');
    crudCookie = setCookie;

    // Second user for cross-org denial tests
    const otherUser = {
      email: `test-other-${Date.now()}@example.com`,
      password: 'testpass123',
      name: 'Other Org Tester',
    };

    const otherSignupRes = await SELF.fetch('http://localhost/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(otherUser),
    });
    expect(otherSignupRes.status).toBe(200);

    let otherSetCookie = otherSignupRes.headers.get('Set-Cookie');
    if (!otherSetCookie && 'getSetCookie' in otherSignupRes.headers) {
      const cookies = (otherSignupRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      otherSetCookie = cookies.find((c) => c.includes('better-auth')) || cookies[0];
    }
    if (!otherSetCookie) throw new Error('No cookie from other signup');
    otherCookie = otherSetCookie;
  });

  it('PATCH /api/sessions/:id updates title', async () => {
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: crudCookie },
      body: JSON.stringify({ title: 'Original Title' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };

    const patchRes = await SELF.fetch(`http://localhost/api/sessions/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: crudCookie },
      body: JSON.stringify({ title: 'Updated Title' }),
    });
    expect(patchRes.status).toBe(200);
    const body = (await patchRes.json()) as { id: string; title: string };
    expect(body.title).toBe('Updated Title');
  });

  it('PATCH /api/sessions/:id updates status', async () => {
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: crudCookie },
      body: JSON.stringify({ title: 'Status Test' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };

    const patchRes = await SELF.fetch(`http://localhost/api/sessions/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: crudCookie },
      body: JSON.stringify({ status: 'archived' }),
    });
    expect(patchRes.status).toBe(200);
    const body = (await patchRes.json()) as { id: string; status: string };
    expect(body.status).toBe('archived');
  });

  it('PATCH /api/sessions/:id with empty body returns 400', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions/some-id', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: crudCookie },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it('PATCH /api/sessions/:id for non-existent ID returns 404', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions/nonexistent-id', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: crudCookie },
      body: JSON.stringify({ title: 'Nope' }),
    });
    expect(res.status).toBe(404);
  });

  it('PATCH /api/sessions/:id without auth returns 401', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions/some-id', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Nope' }),
    });
    expect(res.status).toBe(401);
  });

  it('PATCH /api/sessions/:id cross-org denial returns 404', async () => {
    // Create session as crudUser (in their org)
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: crudCookie },
      body: JSON.stringify({ title: 'Cross-Org Patch Target' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };

    // Try to PATCH as otherUser (different org) → 404
    const patchRes = await SELF.fetch(`http://localhost/api/sessions/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: otherCookie },
      body: JSON.stringify({ title: 'Hijacked' }),
    });
    expect(patchRes.status).toBe(404);
  });

  it('DELETE /api/sessions/:id deletes session (204)', async () => {
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: crudCookie },
      body: JSON.stringify({ title: 'Delete Me' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };

    const deleteRes = await SELF.fetch(`http://localhost/api/sessions/${created.id}`, {
      method: 'DELETE',
      headers: { Cookie: crudCookie },
    });
    expect(deleteRes.status).toBe(204);

    const getRes = await SELF.fetch(`http://localhost/api/sessions/${created.id}`, {
      headers: { Cookie: crudCookie },
    });
    expect(getRes.status).toBe(404);
  });

  it('DELETE /api/sessions/:id for non-existent ID returns 404', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions/nonexistent-id', {
      method: 'DELETE',
      headers: { Cookie: crudCookie },
    });
    expect(res.status).toBe(404);
  });

  it('DELETE /api/sessions/:id without auth returns 401', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions/some-id', {
      method: 'DELETE',
    });
    expect(res.status).toBe(401);
  });

  it('DELETE /api/sessions/:id cross-org denial returns 404', async () => {
    // Create session as crudUser (in their org)
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: crudCookie },
      body: JSON.stringify({ title: 'Cross-Org Delete Target' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };

    // Try to DELETE as otherUser (different org) → 404
    const deleteRes = await SELF.fetch(`http://localhost/api/sessions/${created.id}`, {
      method: 'DELETE',
      headers: { Cookie: otherCookie },
    });
    expect(deleteRes.status).toBe(404);

    // Verify session still exists for original user
    const getRes = await SELF.fetch(`http://localhost/api/sessions/${created.id}`, {
      headers: { Cookie: crudCookie },
    });
    expect(getRes.status).toBe(200);
  });

  it('after delete, getById returns 404', async () => {
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: crudCookie },
      body: JSON.stringify({ title: 'Delete Then Get' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };

    const deleteRes = await SELF.fetch(`http://localhost/api/sessions/${created.id}`, {
      method: 'DELETE',
      headers: { Cookie: crudCookie },
    });
    expect(deleteRes.status).toBe(204);

    const getRes = await SELF.fetch(`http://localhost/api/sessions/${created.id}`, {
      headers: { Cookie: crudCookie },
    });
    expect(getRes.status).toBe(404);
  });
});
