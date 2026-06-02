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
  \`updated_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`role\` text DEFAULT 'user',
  \`banned\` integer DEFAULT false,
  \`ban_reason\` text,
  \`ban_expires\` integer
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
  \`impersonated_by\` text,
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

CREATE TABLE IF NOT EXISTS \`audit_log\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`user_id\` text NOT NULL,
  \`action\` text NOT NULL,
  \`target_type\` text NOT NULL,
  \`target_id\` text NOT NULL,
  \`metadata\` text,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX IF NOT EXISTS \`audit_log_org_created_idx\` ON \`audit_log\` (\`organization_id\`,\`created_at\`);

CREATE TABLE IF NOT EXISTS \`tenant_secret\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`organization_id\` text NOT NULL,
  \`key\` text NOT NULL,
  \`encrypted_value\` text NOT NULL,
  \`key_version\` integer DEFAULT 1 NOT NULL,
  \`key_id\` text NOT NULL,
  \`iv\` text NOT NULL,
  \`tag\` text NOT NULL,
  \`repo_owner\` text,
  \`repo_name\` text,
  \`excluded_repos\` text,
  \`created_by_user_id\` text NOT NULL,
  \`created_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  \`updated_at\` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (\`organization_id\`) REFERENCES \`organization\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (\`created_by_user_id\`) REFERENCES \`user\`(\`id\`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX IF NOT EXISTS \`tenant_secret_org_key_idx\` ON \`tenant_secret\` (\`organization_id\`,\`key\`) WHERE \`repo_owner\` IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS \`tenant_secret_repo_key_idx\` ON \`tenant_secret\` (\`organization_id\`,\`repo_owner\`,\`repo_name\`,\`key\`) WHERE \`repo_owner\` IS NOT NULL;
CREATE INDEX IF NOT EXISTS \`tenant_secret_organization_id_idx\` ON \`tenant_secret\` (\`organization_id\`);
CREATE INDEX IF NOT EXISTS \`tenant_secret_repo_scope_idx\` ON \`tenant_secret\` (\`organization_id\`,\`repo_owner\`,\`repo_name\`);

CREATE TABLE IF NOT EXISTS \`apikey\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`config_id\` text DEFAULT 'default' NOT NULL,
  \`name\` text,
  \`start\` text,
  \`reference_id\` text NOT NULL,
  \`prefix\` text,
  \`key\` text NOT NULL,
  \`refill_interval\` integer,
  \`refill_amount\` integer,
  \`last_refill_at\` integer,
  \`enabled\` integer DEFAULT true,
  \`rate_limit_enabled\` integer DEFAULT true,
  \`rate_limit_time_window\` integer DEFAULT 86400000,
  \`rate_limit_max\` integer DEFAULT 10,
  \`request_count\` integer DEFAULT 0,
  \`remaining\` integer,
  \`last_request\` integer,
  \`expires_at\` integer,
  \`created_at\` integer NOT NULL,
  \`updated_at\` integer NOT NULL,
  \`permissions\` text,
  \`metadata\` text
);
CREATE INDEX IF NOT EXISTS \`apikey_configId_idx\` ON \`apikey\` (\`config_id\`);
CREATE INDEX IF NOT EXISTS \`apikey_referenceId_idx\` ON \`apikey\` (\`reference_id\`);
CREATE INDEX IF NOT EXISTS \`apikey_key_idx\` ON \`apikey\` (\`key\`);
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

describe('Audit log', () => {
  let auditCookie: string;
  let auditUserId: string;
  let auditOrgId: string;
  let nonOwnerCookie: string;
  let nonOwnerUserId: string;
  let nonOwnerOrgId: string;

  beforeAll(async () => {
    const statements = SCHEMA_SQL.split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const sql of statements) {
      await env.DB.prepare(`${sql};`).run();
    }

    // Create owner user
    const ownerUser = {
      email: `test-audit-owner-${Date.now()}@example.com`,
      password: 'testpass123',
      name: 'Audit Owner',
    };
    const ownerSignup = await SELF.fetch('http://localhost/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ownerUser),
    });
    expect(ownerSignup.status).toBe(200);
    let setCookie = ownerSignup.headers.get('Set-Cookie');
    if (!setCookie && 'getSetCookie' in ownerSignup.headers) {
      const cookies = (ownerSignup.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      setCookie = cookies.find((c) => c.includes('better-auth')) || cookies[0];
    }
    if (!setCookie) throw new Error('No cookie from owner signup');
    auditCookie = setCookie;

    const ownerUserRes = await env.DB.prepare('SELECT id FROM user WHERE email = ?').bind(ownerUser.email).run();
    auditUserId = (ownerUserRes.results[0] as { id: string }).id;

    const ownerOrgRes = await env.DB.prepare(
      `SELECT organization_id FROM member WHERE user_id = ? AND role = 'owner'`
    ).bind(auditUserId).run();
    auditOrgId = (ownerOrgRes.results[0] as { organization_id: string }).organization_id;

    // Create a non-owner user (their own personal org won't be the one with audit logs)
    const memberUser = {
      email: `test-audit-member-${Date.now()}@example.com`,
      password: 'testpass123',
      name: 'Audit Member',
    };
    const memberSignup = await SELF.fetch('http://localhost/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(memberUser),
    });
    expect(memberSignup.status).toBe(200);
    let memberSetCookie = memberSignup.headers.get('Set-Cookie');
    if (!memberSetCookie && 'getSetCookie' in memberSignup.headers) {
      const cookies = (memberSignup.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      memberSetCookie = cookies.find((c) => c.includes('better-auth')) || cookies[0];
    }
    if (!memberSetCookie) throw new Error('No cookie from member signup');

    const memberUserRes = await env.DB.prepare('SELECT id FROM user WHERE email = ?').bind(memberUser.email).run();
    nonOwnerUserId = (memberUserRes.results[0] as { id: string }).id;

    const memberOrgRes = await env.DB.prepare(
      `SELECT organization_id FROM member WHERE user_id = ? AND role = 'owner'`
    ).bind(nonOwnerUserId).run();
    nonOwnerOrgId = (memberOrgRes.results[0] as { organization_id: string }).organization_id;

    // Invite and accept the non-owner user into the owner's org as a 'member'
    await env.DB.prepare(
      `INSERT INTO invitation (id, organization_id, email, role, status, expires_at, created_at, inviter_id) VALUES ('audit-invite-id', ?, ?, 'member', 'accepted', 9999999999999, 1, ?)`
    ).bind(auditOrgId, memberUser.email, auditUserId).run();
    await env.DB.prepare(
      `INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('audit-cross-member-id', ?, ?, 'member', 1)`
    ).bind(auditOrgId, nonOwnerUserId).run();

    nonOwnerCookie = memberSetCookie;

    // Set the non-owner's active org to the owner's org so requireAuth resolves there
    const nonOwnerTokenRes = await env.DB.prepare(
      `SELECT token FROM session WHERE user_id = ? LIMIT 1`
    ).bind(nonOwnerUserId).run();
    const nonOwnerToken = (nonOwnerTokenRes.results[0] as { token: string }).token;
    await env.DB.prepare(
      `UPDATE session SET active_organization_id = ? WHERE token = ?`
    ).bind(auditOrgId, nonOwnerToken).run();
  });

  it('GET /api/audit without auth returns 401', async () => {
    const res = await SELF.fetch('http://localhost/api/audit');
    expect(res.status).toBe(401);
  });

  it('audit log created on session create', async () => {
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: auditCookie },
      body: JSON.stringify({ title: 'Audit Test Session' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };

    // Check audit log
    const auditRes = await SELF.fetch('http://localhost/api/audit', {
      headers: { Cookie: auditCookie },
    });
    expect(auditRes.status).toBe(200);
    const logs = (await auditRes.json()) as Array<{
      action: string;
      targetId: string;
      targetType: string;
      userId: string;
    }>;
    const sessionCreateLog = logs.find((l) => l.action === 'session.create' && l.targetId === created.id);
    expect(sessionCreateLog).toBeDefined();
    expect(sessionCreateLog!.targetType).toBe('session');
    expect(sessionCreateLog!.userId).toBe(auditUserId);
  });

  it('audit log created on session delete', async () => {
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: auditCookie },
      body: JSON.stringify({ title: 'Delete Audit Test' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };

    const deleteRes = await SELF.fetch(`http://localhost/api/sessions/${created.id}`, {
      method: 'DELETE',
      headers: { Cookie: auditCookie },
    });
    expect(deleteRes.status).toBe(204);

    const auditRes = await SELF.fetch('http://localhost/api/audit', {
      headers: { Cookie: auditCookie },
    });
    expect(auditRes.status).toBe(200);
    const logs = (await auditRes.json()) as Array<{
      action: string;
      targetId: string;
    }>;
    const sessionDeleteLog = logs.find((l) => l.action === 'session.delete' && l.targetId === created.id);
    expect(sessionDeleteLog).toBeDefined();
  });

  it('owner can view audit log', async () => {
    const res = await SELF.fetch('http://localhost/api/audit', {
      headers: { Cookie: auditCookie },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
  });

  it('non-owner cannot view audit log', async () => {
    // Verify non-owner is in the same org
    const sessionRes = await SELF.fetch('http://localhost/api/sessions', {
      headers: { Cookie: nonOwnerCookie },
    });
    expect(sessionRes.status).toBe(200);

    // But audit log should be denied
    const auditRes = await SELF.fetch('http://localhost/api/audit', {
      headers: { Cookie: nonOwnerCookie },
    });
    expect(auditRes.status).toBe(403);
    const body = (await auditRes.json()) as { error: string };
    expect(body.error).toContain('owner');
  });

  it('audit logs are sorted by created_at DESC', async () => {
    const res = await SELF.fetch('http://localhost/api/audit', {
      headers: { Cookie: auditCookie },
    });
    expect(res.status).toBe(200);
    const logs = (await res.json()) as Array<{ createdAt: string }>;
    for (let i = 1; i < logs.length; i++) {
      const curr = new Date(logs[i].createdAt).getTime();
      const prev = new Date(logs[i - 1].createdAt).getTime();
      expect(Number.isNaN(curr)).toBe(false);
      expect(Number.isNaN(prev)).toBe(false);
      expect(curr).toBeLessThanOrEqual(prev);
    }
  });

  it('audit log returns at most 50 entries', async () => {
    const res = await SELF.fetch('http://localhost/api/audit', {
      headers: { Cookie: auditCookie },
    });
    expect(res.status).toBe(200);
    const logs = await res.json();
    expect(Array.isArray(logs)).toBe(true);
    expect((logs as unknown[]).length).toBeLessThanOrEqual(50);
  });
});

describe('Secrets', () => {
  let secretsCookie: string;
  let otherCookie: string;

  beforeAll(async () => {
    const statements = SCHEMA_SQL.split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const sql of statements) {
      await env.DB.prepare(`${sql};`).run();
    }

    // Create primary user
    const primaryUser = {
      email: `test-secrets-${Date.now()}@example.com`,
      password: 'testpass123',
      name: 'Secrets Tester',
    };

    const signupRes = await SELF.fetch('http://localhost/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(primaryUser),
    });
    expect(signupRes.status).toBe(200);

    let setCookie = signupRes.headers.get('Set-Cookie');
    if (!setCookie && 'getSetCookie' in signupRes.headers) {
      const cookies = (signupRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      setCookie = cookies.find((c) => c.includes('better-auth')) || cookies[0];
    }
    if (!setCookie) throw new Error('No cookie from primary user signup');
    secretsCookie = setCookie;

    // Create second user for cross-org denial tests
    const otherUser = {
      email: `test-secrets-other-${Date.now()}@example.com`,
      password: 'testpass123',
      name: 'Secrets Other',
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

  it('GET /api/secrets without auth returns 401', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets');
    expect(res.status).toBe(401);
  });

  it('PUT /api/secrets/:key sets a secret (200, no body)', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets/my-api-key', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: JSON.stringify({ value: 'sk-abc123-secret-value' }),
    });
    expect(res.status).toBe(200);
    // No body expected
    const text = await res.text();
    expect(text).toBe('');
  });

  it('PUT then DELETE /api/secrets/:key writes audit rows without the secret value', async () => {
    const auditKey = `audit-probe-${Date.now()}`;
    const secretValue = 'sk-audit-probe-do-not-leak';

    const putRes = await SELF.fetch(`http://localhost/api/secrets/${auditKey}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: JSON.stringify({ value: secretValue }),
    });
    expect(putRes.status).toBe(200);

    const updatedRow = await env.DB.prepare(
      'SELECT action, target_type, metadata FROM audit_log WHERE target_id = ? AND action = ?',
    )
      .bind(auditKey, 'secret.updated')
      .first<{ action: string; target_type: string; metadata: string | null }>();
    expect(updatedRow).not.toBeNull();
    expect(updatedRow?.target_type).toBe('secret');
    // The value must never reach the audit log (key name + scope only).
    expect(updatedRow?.metadata ?? '').not.toContain(secretValue);

    const delRes = await SELF.fetch(`http://localhost/api/secrets/${auditKey}`, {
      method: 'DELETE',
      headers: { Cookie: secretsCookie },
    });
    expect(delRes.status).toBe(204);

    const deletedRow = await env.DB.prepare(
      'SELECT action FROM audit_log WHERE target_id = ? AND action = ?',
    )
      .bind(auditKey, 'secret.deleted')
      .first<{ action: string }>();
    expect(deletedRow).not.toBeNull();
  });

  it('PUT /api/secrets/:key with bad JSON returns 400', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets/test-key', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: 'not-json',
    });
    expect(res.status).toBe(400);
  });

  it('PUT /api/secrets/:key without value returns 400', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets/test-key', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it('GET /api/secrets lists secret keys without values', async () => {
    await SELF.fetch('http://localhost/api/secrets/gh-token', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: JSON.stringify({ value: 'ghp_secret_token_value' }),
    });

    const res = await SELF.fetch('http://localhost/api/secrets', {
      headers: { Cookie: secretsCookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ key: string; createdAt: number }>;
    expect(Array.isArray(body)).toBe(true);
    const found = body.find((s: { key: string }) => s.key === 'gh-token');
    expect(found).toBeDefined();
    // Should NOT include the encrypted value
    expect((found as Record<string, unknown>).encryptedValue).toBeUndefined();
  });

  it('PUT overwrites existing secret', async () => {
    await SELF.fetch('http://localhost/api/secrets/overwrite-test', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: JSON.stringify({ value: 'first-value' }),
    });
    const res = await SELF.fetch('http://localhost/api/secrets/overwrite-test', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: JSON.stringify({ value: 'second-value' }),
    });
    expect(res.status).toBe(200);
  });

  it('DELETE /api/secrets/:key deletes a secret (204)', async () => {
    await SELF.fetch('http://localhost/api/secrets/to-delete', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: JSON.stringify({ value: 'delete-me' }),
    });

    const deleteRes = await SELF.fetch('http://localhost/api/secrets/to-delete', {
      method: 'DELETE',
      headers: { Cookie: secretsCookie },
    });
    expect(deleteRes.status).toBe(204);

    const listRes = await SELF.fetch('http://localhost/api/secrets', {
      headers: { Cookie: secretsCookie },
    });
    const list = (await listRes.json()) as Array<{ key: string }>;
    expect(list.some((s) => s.key === 'to-delete')).toBe(false);
  });

  it('DELETE /api/secrets/:key for non-existent key returns 404', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets/non-existent-key', {
      method: 'DELETE',
      headers: { Cookie: secretsCookie },
    });
    expect(res.status).toBe(404);
  });

  it('DELETE /api/secrets/:key without auth returns 401', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets/some-key', {
      method: 'DELETE',
    });
    expect(res.status).toBe(401);
  });

  it('PUT with malformed repo param returns 400', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets/test-key?repo=no-slash', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: JSON.stringify({ value: 'test' }),
    });
    expect(res.status).toBe(400);
    const body = await res.json() as { error: string };
    expect(body.error).toContain('Malformed repo');
  });

  it('PUT repo-scoped secret succeeds', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets/repo-token?repo=acme/web', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: JSON.stringify({ value: 'repo-scoped-secret' }),
    });
    expect(res.status).toBe(200);
  });

  it('PUT with excluded_repos on org-level secret succeeds', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets/org-with-exclusions', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: JSON.stringify({ value: 'org-val', excluded_repos: ['acme/private', 'acme/internal'] }),
    });
    expect(res.status).toBe(200);
  });

  it('PUT with excluded_repos and ?repo= returns 400', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets/conflict-key?repo=acme/web', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: JSON.stringify({ value: 'val', excluded_repos: ['acme/other'] }),
    });
    expect(res.status).toBe(400);
    const body = await res.json() as { error: string };
    expect(body.error).toContain('excluded_repos is only valid for org-level');
  });

  it('PUT with duplicate excluded_repos returns 400', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets/dup-excl', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: JSON.stringify({ value: 'val', excluded_repos: ['acme/web', 'acme/web'] }),
    });
    expect(res.status).toBe(400);
    const body = await res.json() as { error: string };
    expect(body.error).toContain('Duplicate exclusion');
  });

  it('PUT with malformed excluded_repos entry returns 400', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets/bad-excl', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: JSON.stringify({ value: 'val', excluded_repos: ['not-a-repo'] }),
    });
    expect(res.status).toBe(400);
    const body = await res.json() as { error: string };
    expect(body.error).toContain('Malformed repo slug');
  });

  it('GET with ?scope=repo returns only repo-scoped secrets', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets?scope=repo', {
      headers: { Cookie: secretsCookie },
    });
    expect(res.status).toBe(200);
    const body = await res.json() as Array<{ key: string; repoOwner: string; repoName: string }>;
    expect(Array.isArray(body)).toBe(true);
    for (const s of body) {
      expect(s.repoOwner).toBeDefined();
      expect(s.repoName).toBeDefined();
    }
    expect(body.some((s) => s.key === 'repo-token')).toBe(true);
  });

  it('GET with ?scope=org returns only org-level secrets', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets?scope=org', {
      headers: { Cookie: secretsCookie },
    });
    expect(res.status).toBe(200);
    const body = await res.json() as Array<{ key: string; repoOwner: null }>;
    expect(Array.isArray(body)).toBe(true);
    for (const s of body) {
      expect(s.repoOwner).toBeNull();
    }
  });

  it('GET with ?repo=owner/name returns secrets for that repo', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets?repo=acme/web', {
      headers: { Cookie: secretsCookie },
    });
    expect(res.status).toBe(200);
    const body = await res.json() as Array<{ key: string }>;
    expect(Array.isArray(body)).toBe(true);
    expect(body.some((s) => s.key === 'repo-token')).toBe(true);
  });

  it('GET with malformed repo returns 400', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets?repo=badformat', {
      headers: { Cookie: secretsCookie },
    });
    expect(res.status).toBe(400);
  });

  it('DELETE with ?repo= targets repo-scoped secret', async () => {
    // Create a repo-scoped secret first
    await SELF.fetch('http://localhost/api/secrets/delete-repo-test?repo=acme/web', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: JSON.stringify({ value: 'to-delete' }),
    });

    const delRes = await SELF.fetch('http://localhost/api/secrets/delete-repo-test?repo=acme/web', {
      method: 'DELETE',
      headers: { Cookie: secretsCookie },
    });
    expect(delRes.status).toBe(204);

    // Org-level same key should still exist (if it was set) or 404 if not
    // Verify the repo-scoped is gone
    const listRes = await SELF.fetch('http://localhost/api/secrets?repo=acme/web', {
      headers: { Cookie: secretsCookie },
    });
    const list = await listRes.json() as Array<{ key: string }>;
    expect(list.some((s) => s.key === 'delete-repo-test')).toBe(false);
  });

  it('DELETE with malformed repo returns 400', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets/some-key?repo=bad', {
      method: 'DELETE',
      headers: { Cookie: secretsCookie },
    });
    expect(res.status).toBe(400);
  });

  it('cross-org user cannot see secrets from other org', async () => {
    const res = await SELF.fetch('http://localhost/api/secrets', {
      headers: { Cookie: otherCookie },
    });
    expect(res.status).toBe(200);
    const body = await res.json() as Array<{ key: string }>;
    // Other user's secret list should not contain any secrets from primary user
    expect(body.some((s) => s.key === 'my-api-key')).toBe(false);
  });
});

describe('API key auth', () => {
  let apiKeyCookie: string;
  let apiKeyUserId: string;
  let apiKeyOrgId: string;

  beforeAll(async () => {
    const statements = SCHEMA_SQL.split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const sql of statements) {
      await env.DB.prepare(`${sql};`).run();
    }

    const apiKeyUser = {
      email: `test-apikey-${Date.now()}@example.com`,
      password: 'testpass123',
      name: 'API Key Tester',
    };

    const signupRes = await SELF.fetch('http://localhost/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(apiKeyUser),
    });
    expect(signupRes.status).toBe(200);

    let setCookie = signupRes.headers.get('Set-Cookie');
    if (!setCookie && 'getSetCookie' in signupRes.headers) {
      const cookies = (signupRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      setCookie = cookies.find((c) => c.includes('better-auth')) || cookies[0];
    }
    if (!setCookie) throw new Error('No cookie from API key user signup');
    apiKeyCookie = setCookie;

    const userRes = await env.DB.prepare('SELECT id FROM user WHERE email = ?').bind(apiKeyUser.email).run();
    apiKeyUserId = (userRes.results[0] as { id: string }).id;

    const orgRes = await env.DB.prepare(
      'SELECT organization_id FROM member WHERE user_id = ? LIMIT 1'
    ).bind(apiKeyUserId).run();
    apiKeyOrgId = (orgRes.results[0] as { organization_id: string }).organization_id;
  });

  it('POST /api/auth/api-key/create returns a key when authenticated', async () => {
    const res = await SELF.fetch('http://localhost/api/auth/api-key/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: apiKeyCookie,
        Origin: 'http://localhost',
      },
      body: JSON.stringify({
        name: 'test-key-basic',
        metadata: { organizationId: apiKeyOrgId },
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { key: string; id: string };
    expect(typeof body.key).toBe('string');
    expect(body.key.length).toBeGreaterThan(20);
  });

  it('x-api-key authenticates GET /api/me and resolves org from metadata', async () => {
    const createRes = await SELF.fetch('http://localhost/api/auth/api-key/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: apiKeyCookie,
        Origin: 'http://localhost',
      },
      body: JSON.stringify({
        name: 'test-key-with-org',
        metadata: { organizationId: apiKeyOrgId },
      }),
    });
    expect(createRes.status).toBe(200);
    const { key } = (await createRes.json()) as { key: string };

    const meRes = await SELF.fetch('http://localhost/api/me', {
      headers: { 'x-api-key': key },
    });
    expect(meRes.status).toBe(200);
    const me = (await meRes.json()) as { userId: string; organizationId: string };
    expect(me.userId).toBe(apiKeyUserId);
    expect(me.organizationId).toBe(apiKeyOrgId);
  });

  it('x-api-key without metadata falls back to user first org', async () => {
    const createRes = await SELF.fetch('http://localhost/api/auth/api-key/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: apiKeyCookie,
        Origin: 'http://localhost',
      },
      body: JSON.stringify({ name: 'test-key-no-meta' }),
    });
    expect(createRes.status).toBe(200);
    const { key } = (await createRes.json()) as { key: string };

    const meRes = await SELF.fetch('http://localhost/api/me', {
      headers: { 'x-api-key': key },
    });
    expect(meRes.status).toBe(200);
    const me = (await meRes.json()) as { userId: string; organizationId: string };
    expect(me.userId).toBe(apiKeyUserId);
    expect(me.organizationId).toBe(apiKeyOrgId);
  });

  it('invalid x-api-key returns 401', async () => {
    const meRes = await SELF.fetch('http://localhost/api/me', {
      headers: { 'x-api-key': 'not-a-real-key-value-xxxxxxxxxxxxxxxxxxxx' },
    });
    expect(meRes.status).toBe(401);
  });

  it('x-api-key authorizes POST /api/sessions and creates a session in the metadata org', async () => {
    const createRes = await SELF.fetch('http://localhost/api/auth/api-key/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: apiKeyCookie,
        Origin: 'http://localhost',
      },
      body: JSON.stringify({
        name: 'test-key-for-session',
        metadata: { organizationId: apiKeyOrgId },
      }),
    });
    expect(createRes.status).toBe(200);
    const { key } = (await createRes.json()) as { key: string };

    const sessionRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key },
      body: JSON.stringify({ title: 'Session via API key' }),
    });
    expect(sessionRes.status).toBe(201);
    const session = (await sessionRes.json()) as { id: string; title: string };
    expect(session.id).toBeDefined();
    expect(session.title).toBe('Session via API key');
  });
});

describe('Session config + start', () => {
  let cookie: string;

  beforeAll(async () => {
    const statements = SCHEMA_SQL.split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const sql of statements) {
      await env.DB.prepare(`${sql};`).run();
    }

    const u = {
      email: `test-spawn-${Date.now()}@example.com`,
      password: 'testpass123',
      name: 'Spawn Tester',
    };
    const res = await SELF.fetch('http://localhost/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(u),
    });
    expect(res.status).toBe(200);
    let setCookie = res.headers.get('Set-Cookie');
    if (!setCookie && 'getSetCookie' in res.headers) {
      const cookies = (res.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      setCookie = cookies.find((c) => c.includes('better-auth')) || cookies[0];
    }
    if (!setCookie) throw new Error('No cookie from spawn user signup');
    cookie = setCookie;
  });

  it('POST /api/sessions accepts repo info and seeds DO config', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        title: 'Configured session',
        repo_owner: 'autoworkz',
        repo_name: 'agent-coordinator',
        base_branch: 'main',
        model: 'anthropic/claude-sonnet-4-6',
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; title: string };
    expect(body.id).toBeDefined();
    expect(body.title).toBe('Configured session');
  });

  it('POST /api/sessions rejects partial repo info (owner only)', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ title: 'Bad', repo_owner: 'a' }),
    });
    expect(res.status).toBe(400);
  });

  it('POST /api/sessions rejects partial repo info (name only)', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ title: 'Bad', repo_name: 'a' }),
    });
    expect(res.status).toBe(400);
  });

  it('POST /api/sessions still works without repo info (no init triggered)', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ title: 'Plain session' }),
    });
    expect(res.status).toBe(201);
  });

  it('POST /api/sessions/:id/start triggers spawn after init', async () => {
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        title: 'For start',
        repo_owner: 'autoworkz',
        repo_name: 'agent-coordinator',
      }),
    });
    expect(createRes.status).toBe(201);
    const { id } = (await createRes.json()) as { id: string };

    const startRes = await SELF.fetch(`http://localhost/api/sessions/${id}/start`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(startRes.status).toBe(200);
    const startBody = (await startRes.json()) as { success: boolean; status: string };
    expect(startBody.success).toBe(true);
    expect(startBody.status).toBe('spawning');
  });

  it('POST /api/sessions/:id/start returns 409 when session was created without repo info', async () => {
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ title: 'Uninitialized' }),
    });
    expect(createRes.status).toBe(201);
    const { id } = (await createRes.json()) as { id: string };

    const startRes = await SELF.fetch(`http://localhost/api/sessions/${id}/start`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(startRes.status).toBe(409);
  });

  it('POST /api/sessions/:id/start without auth returns 401', async () => {
    // Fabricate a real session row so resolveSessionAndDo finds it and
    // requires auth (otherwise it'd treat as sandbox passthrough).
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ title: 'Auth gate' }),
    });
    const { id } = (await createRes.json()) as { id: string };

    const res = await SELF.fetch(`http://localhost/api/sessions/${id}/start`, {
      method: 'POST',
    });
    expect(res.status).toBe(401);
  });

  it('POST /api/sessions/:id/files returns 409 when no sandbox is connected', async () => {
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        title: 'File-put gate',
        repo_owner: 'autoworkz',
        repo_name: 'agent-coordinator',
      }),
    });
    expect(createRes.status).toBe(201);
    const { id } = (await createRes.json()) as { id: string };

    const res = await SELF.fetch(`http://localhost/api/sessions/${id}/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ path: '/workspace/foo.txt', content: 'hi' }),
    });
    // No sandbox WS is connected to the DO during a vitest run, so the
    // DO must respond 409 — the path that exercises the "sandbox not
    // connected" guard before any bridge interaction.
    expect(res.status).toBe(409);
  });

  it('POST /api/sessions/:id/files validates the body', async () => {
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        title: 'File-put validation',
        repo_owner: 'autoworkz',
        repo_name: 'agent-coordinator',
      }),
    });
    const { id } = (await createRes.json()) as { id: string };

    // Missing path
    const noPath = await SELF.fetch(`http://localhost/api/sessions/${id}/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ content: 'hi' }),
    });
    expect(noPath.status).toBe(400);

    // Missing content
    const noContent = await SELF.fetch(`http://localhost/api/sessions/${id}/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ path: '/workspace/foo.txt' }),
    });
    expect(noContent.status).toBe(400);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// SDK consumer integration — full walkthrough.
//
// agent-coordinator is a hosted agent runtime: think Claude Agent SDK or
// OpenCode SDK in the cloud. This describe block walks through the exact
// sequence a server-to-server SDK consumer executes per agent invocation.
// It's written to read top-to-bottom as a runnable spec — every step matches
// a real HTTP call.
//
// What this CAN verify in vitest:
//   - api-key auth round-trips through every route the consumer touches
//   - session creation seeds the per-DO config (so spawn won't fail later)
//   - /start returns immediately with status: spawning (fire-and-forget)
//   - prompts queue, persist, and emit user_message events
//
// What this can NOT verify here (Modal not configured in tests):
//   - the actual sandbox boot, agent reasoning, tool calls, or final output.
//     Those events arrive on the same /messages/:id/events stream when run
//     against a live deployment with MODAL_API_URL + MODAL_API_SECRET set.
// ─────────────────────────────────────────────────────────────────────────────
describe('SDK consumer integration — full walkthrough', () => {
  let consumerCookie: string;
  let consumerUserId: string;
  let consumerOrgId: string;

  beforeAll(async () => {
    const statements = SCHEMA_SQL.split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const sql of statements) {
      await env.DB.prepare(`${sql};`).run();
    }

    // ── ONE-TIME SETUP ─────────────────────────────────────────────────────
    // Sign up a "consumer" user. In production, this happens once via the
    // dashboard; the consumer's runtime never sees this credential — it
    // only sees the api-key minted in the next step.
    const consumerUser = {
      email: `sdk-consumer-${Date.now()}@autoworkz.org`,
      password: 'consumer-password-not-used-after-key-mint',
      name: 'SDK Consumer',
    };
    const signupRes = await SELF.fetch('http://localhost/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(consumerUser),
    });
    expect(signupRes.status).toBe(200);

    let setCookie = signupRes.headers.get('Set-Cookie');
    if (!setCookie && 'getSetCookie' in signupRes.headers) {
      const cookies = (signupRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      setCookie = cookies.find((c) => c.includes('better-auth')) || cookies[0];
    }
    if (!setCookie) throw new Error('Consumer signup did not return a cookie');
    consumerCookie = setCookie;

    const userRes = await env.DB.prepare('SELECT id FROM user WHERE email = ?')
      .bind(consumerUser.email).run();
    consumerUserId = (userRes.results[0] as { id: string }).id;

    const orgRes = await env.DB.prepare(
      'SELECT organization_id FROM member WHERE user_id = ? LIMIT 1',
    ).bind(consumerUserId).run();
    consumerOrgId = (orgRes.results[0] as { organization_id: string }).organization_id;
  });

  it('mints api key, creates session, starts sandbox, posts prompt, reads event stream', async () => {
    // ── STEP 1: Mint a long-lived api key ──────────────────────────────────
    // The metadata.organizationId pins this key to a specific org so the
    // consumer can't accidentally read another tenant's data.
    const mintRes = await SELF.fetch('http://localhost/api/auth/api-key/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: consumerCookie,
        Origin: 'http://localhost',
      },
      body: JSON.stringify({
        name: 'sdk-consumer-production',
        metadata: { organizationId: consumerOrgId },
      }),
    });
    expect(mintRes.status).toBe(200);
    const { key: apiKey } = (await mintRes.json()) as { key: string };
    expect(apiKey.length).toBeGreaterThan(40);
    // From here on, the consumer uses ONLY the api key — no cookie, no
    // human-user session.

    // ── STEP 2: Sanity check — api key resolves to the right org ───────────
    const meRes = await SELF.fetch('http://localhost/api/me', {
      headers: { 'x-api-key': apiKey },
    });
    expect(meRes.status).toBe(200);
    const me = (await meRes.json()) as { userId: string; organizationId: string };
    expect(me.userId).toBe(consumerUserId);
    expect(me.organizationId).toBe(consumerOrgId);

    // ── STEP 3: Open an agent session ──────────────────────────────────────
    // A session is one persistent agent conversation — message history,
    // tool-call history, and reasoning context all accumulate. Reuse the
    // same sessionId across many prompts to keep the agent stateful.
    const externalActorId = 'actor-001';
    const userPrompt = 'Summarize what you know about Q3 sales performance.';
    const actorContext = { tier: 'enterprise', region: 'NA' };

    const sessionRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({
        title: `Conversation with ${externalActorId}`,
        repo_owner: 'autoworkz',
        repo_name: 'agent-coordinator',
        base_branch: 'main',
        model: 'anthropic/claude-sonnet-4-6',
      }),
    });
    expect(sessionRes.status).toBe(201);
    const { id: sessionId } = (await sessionRes.json()) as { id: string };
    expect(sessionId).toBeDefined();

    // ── STEP 4: Trigger sandbox spawn (fire-and-forget) ────────────────────
    // Returns immediately with status: spawning. Modal VM initialization
    // happens in the background; readiness is observable via
    // GET ?action=state on the DO if you need to wait. Posting prompts
    // before the sandbox is ready is safe — the DO queues them.
    const startRes = await SELF.fetch(`http://localhost/api/sessions/${sessionId}/start`, {
      method: 'POST',
      headers: { 'x-api-key': apiKey },
    });
    expect(startRes.status).toBe(200);
    const startBody = (await startRes.json()) as { success: boolean; status: string };
    expect(startBody.status).toBe('spawning');

    // ── STEP 5: Send a prompt to the agent ─────────────────────────────────
    // Anything the agent needs that isn't reachable via injected tenant
    // secrets goes inline here. The OpenCode harness inside the sandbox
    // pattern-matches on this and orchestrates tool calls (KB, web fetch,
    // bash, file system, custom tools the consumer added in their repo).
    const promptRes = await SELF.fetch(
      `http://localhost/api/sessions/${sessionId}/messages`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
        body: JSON.stringify({
          author_id: externalActorId,
          content: [
            `Actor: ${externalActorId}`,
            `Context: ${JSON.stringify(actorContext)}`,
            '',
            `Prompt: ${userPrompt}`,
          ].join('\n'),
        }),
      },
    );
    expect(promptRes.status).toBe(201);
    const { id: messageId } = (await promptRes.json()) as { id: string };
    expect(messageId).toBeDefined();

    // ── STEP 6: Pull the event stream for the message ──────────────────────
    // In production the consumer polls (or subscribes via WS) until an
    // execution_complete event arrives. Here we just verify the queue
    // events landed — no real sandbox to drive completion.
    const eventsRes = await SELF.fetch(
      `http://localhost/api/sessions/${sessionId}/messages/${messageId}/events`,
      { headers: { 'x-api-key': apiKey } },
    );
    expect(eventsRes.status).toBe(200);
    const events = (await eventsRes.json()) as Array<{ type: string }>;
    // The DO records user_message immediately on POST.
    expect(events.some((e) => e.type === 'user_message')).toBe(true);

    // ── STEP 7: Inspect the message itself (poll target in production) ─────
    const msgRes = await SELF.fetch(
      `http://localhost/api/sessions/${sessionId}/messages/${messageId}`,
      { headers: { 'x-api-key': apiKey } },
    );
    expect(msgRes.status).toBe(200);
    const msg = (await msgRes.json()) as {
      id: string;
      author_id: string;
      content: string;
      status: string;
    };
    expect(msg.id).toBe(messageId);
    expect(msg.author_id).toBe(externalActorId);
    // Without a real sandbox the message stays "pending" — in production
    // your poll loop would wait until status is "completed" or "failed".
    expect(['pending', 'processing']).toContain(msg.status);

    // ── PRODUCTION ONLY (skipped here): drain events for final output ──────
    // In a live deployment with Modal configured:
    //   for (;;) {
    //     const m = await getMsg(messageId);
    //     if (m.status === 'completed' || m.status === 'failed') break;
    //     await sleep(1000);
    //   }
    //   const final = await getEvents(messageId);
    //   const outputText = final
    //     .filter(e => e.type === 'token')
    //     .map(e => e.data.text)
    //     .join('');
    //   // → consumer does whatever it wants with outputText (reply, log,
    //   //   forward to another system, etc.)
  });
});

describe('POST /api/sessions/:id/smoke-test', () => {
  let smokeCookie: string;
  let smokeOrgId: string;

  beforeAll(async () => {
    const statements = SCHEMA_SQL.split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const sql of statements) {
      await env.DB.prepare(`${sql};`).run();
    }

    const user = {
      email: `smoke-${Date.now()}@example.com`,
      password: 'smokepass123',
      name: 'Smoke Tester',
    };
    const signupRes = await SELF.fetch('http://localhost/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(user),
    });
    expect(signupRes.status).toBe(200);

    let setCookie = signupRes.headers.get('Set-Cookie');
    if (!setCookie && 'getSetCookie' in signupRes.headers) {
      const cookies = (signupRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      setCookie = cookies.find((c) => c.includes('better-auth')) || cookies[0];
    }
    if (!setCookie) throw new Error('No cookie from smoke test signup');
    smokeCookie = setCookie;

    const meRes = await SELF.fetch('http://localhost/api/me', {
      headers: { Cookie: smokeCookie },
    });
    const me = (await meRes.json()) as { organizationId: string };
    smokeOrgId = me.organizationId;
  });

  it('rejects unauthenticated request to fake session (sandbox DO returns 409)', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions/fake-id/smoke-test', {
      method: 'POST',
    });
    expect([401, 409]).toContain(res.status);
  });

  it('returns 409 for unknown session (DO has no session row)', async () => {
    const res = await SELF.fetch('http://localhost/api/sessions/nonexistent-session/smoke-test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: smokeCookie },
      body: JSON.stringify({ model: 'groq/llama-3' }),
    });
    expect(res.status).toBe(409);
  });

  it('returns missing_provider_key when tenant has no key for the provider', async () => {
    const sessionRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: smokeCookie },
      body: JSON.stringify({
        title: 'Smoke test session',
        repo_owner: 'test-owner',
        repo_name: 'test-repo',
        model: 'groq/llama-3',
      }),
    });
    expect(sessionRes.status).toBe(201);
    const { id: sessionId } = (await sessionRes.json()) as { id: string };

    const smokeRes = await SELF.fetch(`http://localhost/api/sessions/${sessionId}/smoke-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: smokeCookie },
      body: JSON.stringify({ model: 'groq/llama-3' }),
    });

    expect(smokeRes.status).toBe(422);
    const body = (await smokeRes.json()) as {
      success: boolean;
      provider: string;
      expected_secret: string;
      error_class: string;
    };
    expect(body.success).toBe(false);
    expect(body.provider).toBe('groq');
    expect(body.expected_secret).toBe('GROQ_API_KEY');
    expect(body.error_class).toBe('missing_provider_key');
  });

  it('returns missing_provider_key for fireworks-ai model', async () => {
    const sessionRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: smokeCookie },
      body: JSON.stringify({
        title: 'Fireworks smoke test',
        repo_owner: 'test-owner',
        repo_name: 'test-repo',
      }),
    });
    expect(sessionRes.status).toBe(201);
    const { id: sessionId } = (await sessionRes.json()) as { id: string };

    const smokeRes = await SELF.fetch(`http://localhost/api/sessions/${sessionId}/smoke-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: smokeCookie },
      body: JSON.stringify({ model: 'fireworks-ai/llama-v3' }),
    });

    expect(smokeRes.status).toBe(422);
    const body = (await smokeRes.json()) as {
      success: boolean;
      provider: string;
      expected_secret: string;
      error_class: string;
    };
    expect(body.success).toBe(false);
    expect(body.provider).toBe('fireworks-ai');
    expect(body.expected_secret).toBe('FIREWORKS_API_KEY');
    expect(body.error_class).toBe('missing_provider_key');
  });

  it('uses session model when no model in request body', async () => {
    const sessionRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: smokeCookie },
      body: JSON.stringify({
        title: 'Session model smoke',
        repo_owner: 'test-owner',
        repo_name: 'test-repo',
        model: 'anthropic/claude-sonnet-4-6',
      }),
    });
    expect(sessionRes.status).toBe(201);
    const { id: sessionId } = (await sessionRes.json()) as { id: string };

    const smokeRes = await SELF.fetch(`http://localhost/api/sessions/${sessionId}/smoke-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: smokeCookie },
    });

    expect(smokeRes.status).toBe(422);
    const body = (await smokeRes.json()) as {
      success: boolean;
      provider: string;
      expected_secret: string;
      error_class: string;
    };
    expect(body.success).toBe(false);
    expect(body.provider).toBe('anthropic');
    expect(body.expected_secret).toBe('ANTHROPIC_API_KEY');
    expect(body.error_class).toBe('missing_provider_key');
  });

  it('returns 400 when no model available', async () => {
    const sessionRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: smokeCookie },
      body: JSON.stringify({
        title: 'No model smoke',
        repo_owner: 'test-owner',
        repo_name: 'test-repo',
      }),
    });
    expect(sessionRes.status).toBe(201);
    const { id: sessionId } = (await sessionRes.json()) as { id: string };

    const smokeRes = await SELF.fetch(`http://localhost/api/sessions/${sessionId}/smoke-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: smokeCookie },
    });

    expect(smokeRes.status).toBe(400);
    const body = (await smokeRes.json()) as {
      success: boolean;
      error_class: string;
    };
    expect(body.success).toBe(false);
    expect(body.error_class).toBe('no_model');
  });

  it('forbids cross-org access to another org session', async () => {
    const otherUser = {
      email: `smoke-other-${Date.now()}@example.com`,
      password: 'smokepass456',
      name: 'Other Org User',
    };
    const otherSignup = await SELF.fetch('http://localhost/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(otherUser),
    });
    expect(otherSignup.status).toBe(200);

    let otherCookie = otherSignup.headers.get('Set-Cookie');
    if (!otherCookie && 'getSetCookie' in otherSignup.headers) {
      const cookies = (otherSignup.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      otherCookie = cookies.find((c) => c.includes('better-auth')) || cookies[0];
    }
    if (!otherCookie) throw new Error('No cookie from other user signup');

    const sessionRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: smokeCookie },
      body: JSON.stringify({
        title: 'Cross-org smoke target',
        repo_owner: 'test-owner',
        repo_name: 'test-repo',
        model: 'groq/llama-3',
      }),
    });
    expect(sessionRes.status).toBe(201);
    const { id: sessionId } = (await sessionRes.json()) as { id: string };

    const smokeRes = await SELF.fetch(`http://localhost/api/sessions/${sessionId}/smoke-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: otherCookie },
      body: JSON.stringify({ model: 'groq/llama-3' }),
    });

    expect(smokeRes.status).toBe(404);
  });
});

describe('CORS · browser preflight', () => {
  it('OPTIONS preflight from allowed Origin returns CORS headers', async () => {
    const res = await SELF.fetch('http://localhost/api/me', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'x-api-key',
      },
    });
    // Hono cors() returns 204 on preflight success.
    expect([200, 204]).toContain(res.status);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    const allowHeaders = (res.headers.get('Access-Control-Allow-Headers') ?? '').toLowerCase();
    expect(allowHeaders).toContain('x-api-key');
  });

  it('OPTIONS preflight from disallowed Origin omits Allow-Origin', async () => {
    const res = await SELF.fetch('http://localhost/api/me', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://evil.example',
        'Access-Control-Request-Method': 'GET',
      },
    });
    // Either no Allow-Origin header at all, or one that doesn't echo the evil origin.
    const allowOrigin = res.headers.get('Access-Control-Allow-Origin');
    expect(allowOrigin === null || allowOrigin !== 'http://evil.example').toBe(true);
  });

  it('GET from allowed Origin sets Access-Control-Allow-Origin on the response', async () => {
    const res = await SELF.fetch('http://localhost/health', {
      headers: { Origin: 'http://localhost:5173' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
  });

  it('server-to-server (no Origin header) is unaffected', async () => {
    const res = await SELF.fetch('http://localhost/health');
    expect(res.status).toBe(200);
    // No Origin → no CORS response headers, but no rejection either.
    const body = await res.json();
    expect(body).toEqual({ status: 'ok' });
  });
});
