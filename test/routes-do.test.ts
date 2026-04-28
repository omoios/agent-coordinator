import { SELF, env } from 'cloudflare:test';
import { describe, it, expect, beforeAll } from 'vitest';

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
`;

describe('WebSocket DO Routing', () => {
  let primaryCookie: string;
  let primarySessionId: string;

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
      body: JSON.stringify({
        email: `ws-primary-${Date.now()}@example.com`,
        password: 'testpass123',
        name: 'WS Primary',
      }),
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
    primaryCookie = setCookie;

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
    const otherSignupRes = await SELF.fetch('http://localhost/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `ws-cross-${Date.now()}@example.com`,
        password: 'testpass123',
        name: 'WS Cross-Org',
      }),
    });
    expect(otherSignupRes.status).toBe(200);

    let otherCookie = otherSignupRes.headers.get('Set-Cookie');
    if (!otherCookie && 'getSetCookie' in otherSignupRes.headers) {
      const cookies = (otherSignupRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      otherCookie = cookies.find((c) => c.includes('better-auth')) || cookies[0];
    }
    if (!otherCookie) {
      throw new Error('No Set-Cookie header from other signup');
    }

    // User B (different org) must get 404, not 403 — avoids info leakage
    const res = await SELF.fetch(`http://localhost/api/sessions/${primarySessionId}/ws`, {
      headers: { Cookie: otherCookie },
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
