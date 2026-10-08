# Design & Roadmap — Identity & Multi-Tenant Auth

## Design Decisions

1. **Use Better Auth organizations (not custom tables)** — Already decided. BA provides org, member, invitation lifecycle out of the box.
2. **Teams are soft-bound** — `teamId` is optional on `AppContext`. Routes should work with or without team context.
3. **Fail-closed on stale team** — If `session.activeTeamId` points to a deleted team or revoked membership, reject the request. This is the safety guarantee.
4. **RBAC is resource-level, not field-level** — Capabilities check WHO can do WHAT to a resource type. Field-level checks (can this member see this specific secret?) are handled by secret access policies.

## Work Plan

### Wave 1: Wire RBAC on All Routes (Medium — ~1 week)

**Depends on**: Nothing.

```
1. Add requireCapability to:
   - POST /api/sessions → require session:create
   - GET /api/sessions/:id/connect → require session:read
   - POST /api/sessions/:id/stop → require session:stop
   - GET /api/runs → require run:read
   - POST /api/me/api-key → require key:create
2. Confirm admin/member/viewer role assignments are correct for new gates
3. Add tests: role can/cannot create session, role can/cannot stop session
4. Verify existing test suite still passes (no regression for owner/admin)
```

### Wave 2: Fix Personal Workspace Race (Small — ~1 day)

**Depends on**: Nothing (can parallel with Wave 1).

```
1. Audit both creation paths (auth.ts signup hook, resolveContext fallback)
2. Choose: remove resolveContext fallback? Or add dedup check?
3. Recommendation: Keep signup hook as primary. In resolveContext, check 
   if Personal Workspace already exists before creating.
4. Add test: simulate race, verify only one Personal Workspace created.
```

### Wave 3: Team Membership Auto-Provisioning (Small — ~1 day)

**Depends on**: Wave 1 (to have team RBAC fully enforced).

```
1. Add Better Auth hook on org.member.create
2. When user joins org → auto-add to org-wide/default team
3. Add test: member auto-added to default team on org join
```

### Wave 4: CLI Stub Alignment (Tiny — ~30 min)

**Depends on**: Nothing (maintenance).

```
1. Update root auth.ts to match src/lib/auth.ts (teams:enabled:true, ac, roles)
2. Add comment warning about regeneration
```

## Effort Summary

| Wave | Effort | Parallel With |
|------|--------|---------------|
| Wave 1: RBAC wiring | ~1 week | API Key system, Env runtime |
| Wave 2: Personal workspace | ~1 day | Sandbox adapter design |
| Wave 3: Team membership | ~1 day | After Wave 1 |
| Wave 4: CLI stub | ~30 min | Anything |
| **Total** | **~1.5 weeks** | |
