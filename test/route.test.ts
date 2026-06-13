import { SELF } from 'cloudflare:test';
import { describe, it, expect, beforeAll } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import {
  withTestDb,
  resetSchema,
  signupPrincipal,
} from './helpers/auth';
import {
  user,
  session,
  member,
  organization,
  invitation,
} from '../src/db/pg/auth-schema';
import { auditLog } from '../src/db/pg/app-schema';

describe('Auth and Session routes', () => {
  let cookie: string;

  beforeAll(async () => {
    await resetSchema();

    const principal = await signupPrincipal('test-route');
    cookie = principal.cookie;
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
    // Find the user and their session token via PG
    const principal = await signupPrincipal('test-stale-org');

    const sessionRows = await withTestDb((db) =>
      db
        .select({ token: session.token })
        .from(session)
        .where(and(eq(session.userId, principal.userId), isNull(session.activeOrganizationId)))
        .limit(1),
    );
    const { token } = sessionRows[0];
    expect(token).toBeDefined();

    await withTestDb((db) =>
      db
        .update(session)
        .set({ activeOrganizationId: 'bogus-org-id' })
        .where(eq(session.token, token)),
    );

    const res = await SELF.fetch('http://localhost/api/sessions', {
      headers: { Cookie: principal.cookie },
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('Organization context invalid');

    await withTestDb((db) =>
      db
        .update(session)
        .set({ activeOrganizationId: null })
        .where(eq(session.token, token)),
    );
  });
});

describe('Multi-org isolation', () => {
  let multiCookie: string;
  let multiUserId: string;
  let personalOrgId: string;
  let sessionToken: string;
  let secondOrgId: string;

  beforeAll(async () => {
    await resetSchema();

    const principal = await signupPrincipal('test-multi');
    multiCookie = principal.cookie;
    multiUserId = principal.userId;
    personalOrgId = principal.orgId;

    // Create a second org and add the user as a member (+1ms for deterministic ordering)
    secondOrgId = 'org-' + crypto.randomUUID();
    const slug = 'org-' + crypto.randomUUID().slice(0, 12);
    const now = new Date();
    await withTestDb(async (db) => {
      await db.insert(organization).values({
        id: secondOrgId,
        name: 'Second Org',
        slug,
        createdAt: now,
      });
      await db.insert(member).values({
        id: 'mem-' + crypto.randomUUID(),
        organizationId: secondOrgId,
        userId: multiUserId,
        role: 'member',
        createdAt: new Date(now.getTime() + 1),
      });
    });

    const tokenRows = await withTestDb((db) =>
      db
        .select({ token: session.token })
        .from(session)
        .where(and(eq(session.userId, multiUserId), isNull(session.activeOrganizationId)))
        .limit(1),
    );
    sessionToken = tokenRows[0].token;
  });

  it('signup creates exactly one personal organization', async () => {
    // Count orgs with 'personal' metadata that this user is a member of
    const orgs = await withTestDb((db) =>
      db
        .select({ id: organization.id, metadata: organization.metadata })
        .from(organization)
        .innerJoin(member, eq(member.organizationId, organization.id))
        .where(eq(member.userId, multiUserId)),
    );
    const personalOrgs = orgs.filter((o) => o.metadata?.includes('personal'));
    expect(personalOrgs.length).toBe(1);
  });

  it('signup creates member row for personal org', async () => {
    const rows = await withTestDb((db) =>
      db
        .select({ id: member.id })
        .from(member)
        .where(and(eq(member.userId, multiUserId), eq(member.organizationId, personalOrgId))),
    );
    expect(rows.length).toBe(1);
  });

  it('activeOrganizationId set to second org uses second org', async () => {
    await withTestDb((db) =>
      db
        .update(session)
        .set({ activeOrganizationId: secondOrgId })
        .where(eq(session.token, sessionToken)),
    );

    const res = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: multiCookie },
      body: JSON.stringify({ title: 'Second Org Session' }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { organizationId: string };
    expect(body.organizationId).toBe(secondOrgId);

    await withTestDb((db) =>
      db
        .update(session)
        .set({ activeOrganizationId: null })
        .where(eq(session.token, sessionToken)),
    );
  });

  it('session created in second org is NOT visible in personal org list', async () => {
    await withTestDb((db) =>
      db
        .update(session)
        .set({ activeOrganizationId: secondOrgId })
        .where(eq(session.token, sessionToken)),
    );

    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: multiCookie },
      body: JSON.stringify({ title: 'Isolated Session' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { organizationId: string };
    expect(created.organizationId).toBe(secondOrgId);

    await withTestDb((db) =>
      db
        .update(session)
        .set({ activeOrganizationId: null })
        .where(eq(session.token, sessionToken)),
    );

    const listRes = await SELF.fetch('http://localhost/api/sessions', {
      headers: { Cookie: multiCookie },
    });
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as Array<{ organizationId: string }>;
    expect(list.some((s) => s.organizationId === secondOrgId)).toBe(false);
  });

  it('no activeOrganizationId with multiple memberships falls back to earliest (personal) org', async () => {
    await withTestDb((db) =>
      db
        .update(session)
        .set({ activeOrganizationId: null })
        .where(eq(session.token, sessionToken)),
    );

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
    for (const s of list) {
      expect(s.organizationId).toBe(personalOrgId);
    }
  });

  it('GET /api/sessions for second org returns only second org sessions', async () => {
    await withTestDb((db) =>
      db
        .update(session)
        .set({ activeOrganizationId: secondOrgId })
        .where(eq(session.token, sessionToken)),
    );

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
    for (const s of list) {
      expect(s.organizationId).toBe(secondOrgId);
    }

    await withTestDb((db) =>
      db
        .update(session)
        .set({ activeOrganizationId: null })
        .where(eq(session.token, sessionToken)),
    );
  });

  it('rejects stale activeOrganizationId with 403', async () => {
    await withTestDb((db) =>
      db
        .update(session)
        .set({ activeOrganizationId: 'definitely-not-an-org' })
        .where(eq(session.token, sessionToken)),
    );

    const res = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: multiCookie },
      body: JSON.stringify({ title: 'Should Fail' }),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('Organization context invalid');

    await withTestDb((db) =>
      db
        .update(session)
        .set({ activeOrganizationId: null })
        .where(eq(session.token, sessionToken)),
    );
  });
});

describe('Expansion features', () => {
  let expandCookie: string;
  let expandUserId: string;
  let expandToken: string;

  beforeAll(async () => {
    await resetSchema();

    const principal = await signupPrincipal('test-expand');
    expandCookie = principal.cookie;
    expandUserId = principal.userId;

    const tokenRows = await withTestDb((db) =>
      db
        .select({ token: session.token })
        .from(session)
        .where(eq(session.userId, expandUserId))
        .limit(1),
    );
    expandToken = tokenRows[0].token;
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
    // Get the user's current org membership
    const memberRows = await withTestDb((db) =>
      db
        .select({ organizationId: member.organizationId })
        .from(member)
        .where(eq(member.userId, expandUserId))
        .limit(1),
    );
    const orgId = memberRows[0].organizationId;

    // Delete the org to simulate "no org" state
    await withTestDb((db) =>
      db.delete(organization).where(eq(organization.id, orgId)),
    );

    // Verify the user record still exists in PG
    const userRows = await withTestDb((db) =>
      db.select({ id: user.id }).from(user).where(eq(user.id, expandUserId)),
    );
    expect(userRows.length).toBe(1);

    const res = await SELF.fetch('http://localhost/api/me', {
      headers: { Cookie: expandCookie },
    });
    expect(res.status).toBe(200);

    // Verify a new personal org was created
    const newOrgRows = await withTestDb((db) =>
      db
        .select({ id: organization.id, metadata: organization.metadata })
        .from(organization)
        .innerJoin(member, eq(member.organizationId, organization.id))
        .where(eq(member.userId, expandUserId)),
    );
    const personalOrgs = newOrgRows.filter((o) => o.metadata?.includes('personal'));
    expect(personalOrgs.length).toBe(1);

    // Verify only one membership exists for this user
    const memberCount = await withTestDb((db) =>
      db
        .select({ id: member.id })
        .from(member)
        .where(eq(member.userId, expandUserId)),
    );
    expect(memberCount.length).toBe(1);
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
    await resetSchema();

    const crudPrincipal = await signupPrincipal('test-crud');
    crudCookie = crudPrincipal.cookie;

    const otherPrincipal = await signupPrincipal('test-other');
    otherCookie = otherPrincipal.cookie;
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

  beforeAll(async () => {
    await resetSchema();

    // Create owner user
    const ownerPrincipal = await signupPrincipal('test-audit-owner');
    auditCookie = ownerPrincipal.cookie;
    auditUserId = ownerPrincipal.userId;
    auditOrgId = ownerPrincipal.orgId;

    // Create a non-owner user (their own personal org won't be the one with audit logs)
    const memberPrincipal = await signupPrincipal('test-audit-member');
    nonOwnerCookie = memberPrincipal.cookie;
    nonOwnerUserId = memberPrincipal.userId;

    // Invite and accept the non-owner user into the owner's org as a 'member'
    const now = new Date();
    await withTestDb(async (db) => {
      await db.insert(invitation).values({
        id: 'audit-invite-' + crypto.randomUUID(),
        organizationId: auditOrgId,
        email: memberPrincipal.email,
        role: 'member',
        status: 'accepted',
        expiresAt: new Date(9999999999999),
        createdAt: now,
        inviterId: auditUserId,
      });
      await db.insert(member).values({
        id: 'audit-cross-member-' + crypto.randomUUID(),
        organizationId: auditOrgId,
        userId: nonOwnerUserId,
        role: 'member',
        createdAt: now,
      });
    });

    // Set the non-owner's active org to the owner's org so requireAuth resolves there
    const nonOwnerTokenRows = await withTestDb((db) =>
      db
        .select({ token: session.token })
        .from(session)
        .where(eq(session.userId, nonOwnerUserId))
        .limit(1),
    );
    const nonOwnerToken = nonOwnerTokenRows[0].token;
    await withTestDb((db) =>
      db
        .update(session)
        .set({ activeOrganizationId: auditOrgId })
        .where(eq(session.token, nonOwnerToken)),
    );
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
    const runCreatedLog = logs.find((l) => l.action === 'run.created' && l.targetId === created.id);
    expect(runCreatedLog).toBeDefined();
    expect(runCreatedLog!.targetType).toBe('session');
    expect(runCreatedLog!.userId).toBe(auditUserId);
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
  let secretsOrgId: string;
  let otherCookie: string;

  beforeAll(async () => {
    await resetSchema();

    // Create primary user
    const primaryPrincipal = await signupPrincipal('test-secrets');
    secretsCookie = primaryPrincipal.cookie;
    secretsOrgId = primaryPrincipal.orgId;

    // Create second user for cross-org denial tests
    const otherPrincipal = await signupPrincipal('test-secrets-other');
    otherCookie = otherPrincipal.cookie;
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
    const auditKey = `audit-probe-${crypto.randomUUID().slice(0, 8)}`;
    const secretValue = 'sk-audit-probe-do-not-leak';

    const putRes = await SELF.fetch(`http://localhost/api/secrets/${auditKey}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: secretsCookie },
      body: JSON.stringify({ value: secretValue }),
    });
    expect(putRes.status).toBe(200);

    // Query audit_log scoped to this org + target_id for isolation
    const updatedRows = await withTestDb((db) =>
      db
        .select({
          action: auditLog.action,
          targetType: auditLog.targetType,
          metadata: auditLog.metadata,
        })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.organizationId, secretsOrgId),
            eq(auditLog.targetId, auditKey),
            eq(auditLog.action, 'secret.updated'),
          ),
        ),
    );
    expect(updatedRows.length).toBeGreaterThan(0);
    const updatedRow = updatedRows[0];
    expect(updatedRow.targetType).toBe('secret');
    // The value must never reach the audit log (key name + scope only).
    expect(updatedRow.metadata ?? '').not.toContain(secretValue);

    const delRes = await SELF.fetch(`http://localhost/api/secrets/${auditKey}`, {
      method: 'DELETE',
      headers: { Cookie: secretsCookie },
    });
    expect(delRes.status).toBe(204);

    const deletedRows = await withTestDb((db) =>
      db
        .select({ action: auditLog.action })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.organizationId, secretsOrgId),
            eq(auditLog.targetId, auditKey),
            eq(auditLog.action, 'secret.deleted'),
          ),
        ),
    );
    expect(deletedRows.length).toBeGreaterThan(0);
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
    await resetSchema();

    const principal = await signupPrincipal('test-apikey');
    apiKeyCookie = principal.cookie;
    apiKeyUserId = principal.userId;
    apiKeyOrgId = principal.orgId;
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
    const s = (await sessionRes.json()) as { id: string; title: string };
    expect(s.id).toBeDefined();
    expect(s.title).toBe('Session via API key');
  });
});

describe('Session config + start', () => {
  let cookie: string;

  beforeAll(async () => {
    await resetSchema();

    const principal = await signupPrincipal('test-spawn');
    cookie = principal.cookie;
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

  it('GET /api/sessions/:id/files returns 409 when no sandbox is connected', async () => {
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        title: 'File-get gate',
        repo_owner: 'autoworkz',
        repo_name: 'agent-coordinator',
      }),
    });
    expect(createRes.status).toBe(201);
    const { id } = (await createRes.json()) as { id: string };

    // No sandbox WS is connected during a vitest run, so the read must hit the
    // same "sandbox not connected" guard as the write twin.
    const res = await SELF.fetch(`http://localhost/api/sessions/${id}/files?path=.env`, {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(409);
  });

  it('GET /api/sessions/:id/files requires a path query', async () => {
    const createRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        title: 'File-get validation',
        repo_owner: 'autoworkz',
        repo_name: 'agent-coordinator',
      }),
    });
    const { id } = (await createRes.json()) as { id: string };

    const noPath = await SELF.fetch(`http://localhost/api/sessions/${id}/files`, {
      headers: { Cookie: cookie },
    });
    expect(noPath.status).toBe(400);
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
    await resetSchema();

    // ── ONE-TIME SETUP ─────────────────────────────────────────────────────
    // Sign up a "consumer" user. In production, this happens once via the
    // dashboard; the consumer's runtime never sees this credential — it
    // only sees the api-key minted in the next step.
    const principal = await signupPrincipal('sdk-consumer');
    consumerCookie = principal.cookie;
    consumerUserId = principal.userId;
    consumerOrgId = principal.orgId;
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
    await resetSchema();

    const principal = await signupPrincipal('smoke');
    smokeCookie = principal.cookie;
    smokeOrgId = principal.orgId;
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
    const otherPrincipal = await signupPrincipal('smoke-other');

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
      headers: { 'Content-Type': 'application/json', Cookie: otherPrincipal.cookie },
      body: JSON.stringify({ model: 'groq/llama-3' }),
    });

    expect(smokeRes.status).toBe(404);
  });

  it('resolves the org default model on create when the body omits one', async () => {
    // Fresh org so the default does not leak into the no_model test above.
    const principal = await signupPrincipal('smoke-default-model');

    const putRes = await SELF.fetch('http://localhost/api/models/defaults', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: principal.cookie },
      body: JSON.stringify({ defaultModel: 'groq/llama-3' }),
    });
    expect(putRes.status).toBe(200);

    // Repo session with NO model in the body — the create handler must fall back
    // to the org default and seed the DO with it.
    const sessionRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: principal.cookie },
      body: JSON.stringify({
        title: 'Default-model session',
        repo_owner: 'test-owner',
        repo_name: 'test-repo',
      }),
    });
    expect(sessionRes.status).toBe(201);
    const { id: sessionId } = (await sessionRes.json()) as { id: string };

    // smoke-test reads session.model from the DO. If the default flowed through,
    // it derives the provider (groq) instead of failing with no_model.
    const smokeRes = await SELF.fetch(`http://localhost/api/sessions/${sessionId}/smoke-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: principal.cookie },
    });
    expect(smokeRes.status).toBe(422);
    const body = (await smokeRes.json()) as { error_class: string; provider: string };
    expect(body.error_class).toBe('missing_provider_key');
    expect(body.provider).toBe('groq');
  });

  it('recognizes the zai-coding-plan provider (aligned with the sandbox provider map)', async () => {
    const principal = await signupPrincipal('smoke-zai');

    const sessionRes = await SELF.fetch('http://localhost/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: principal.cookie },
      body: JSON.stringify({
        title: 'zai session',
        repo_owner: 'test-owner',
        repo_name: 'test-repo',
        model: 'zai-coding-plan/glm-4.6',
      }),
    });
    expect(sessionRes.status).toBe(201);
    const { id: sessionId } = (await sessionRes.json()) as { id: string };

    // `zai-coding-plan` must resolve to ZAI_API_KEY end-to-end. Pre-rename the CP
    // map keyed this provider as "zai", so a "zai-coding-plan/..." model fell
    // through (expectedSecret null) and the key check was silently skipped.
    const smokeRes = await SELF.fetch(`http://localhost/api/sessions/${sessionId}/smoke-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: principal.cookie },
    });
    expect(smokeRes.status).toBe(422);
    const body = (await smokeRes.json()) as {
      error_class: string;
      provider: string;
      expected_secret: string;
    };
    expect(body.error_class).toBe('missing_provider_key');
    expect(body.provider).toBe('zai-coding-plan');
    expect(body.expected_secret).toBe('ZAI_API_KEY');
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
    // CORS responses must advertise Vary: Origin so a shared cache never serves
    // an Allow-Origin computed for one origin to another.
    expect((res.headers.get('Vary') ?? '').toLowerCase()).toContain('origin');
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
    expect((res.headers.get('Vary') ?? '').toLowerCase()).toContain('origin');
  });

  it('GET from disallowed Origin still sets Vary: Origin (cache-poisoning guard)', async () => {
    const res = await SELF.fetch('http://localhost/health', {
      headers: { Origin: 'http://evil.example' },
    });
    expect(res.status).toBe(200);
    // The disallowed origin gets no Allow-Origin echo...
    const allowOrigin = res.headers.get('Access-Control-Allow-Origin');
    expect(allowOrigin === null || allowOrigin !== 'http://evil.example').toBe(true);
    // ...but the response must STILL declare it varies by Origin so a shared
    // cache can't reuse this body for an allowed origin.
    expect((res.headers.get('Vary') ?? '').toLowerCase()).toContain('origin');
  });

  it('server-to-server (no Origin header) is unaffected', async () => {
    const res = await SELF.fetch('http://localhost/health');
    expect(res.status).toBe(200);
    // No Origin → no CORS response headers, but no rejection either.
    const body = await res.json();
    expect(body).toEqual({ status: 'ok' });
  });
});
