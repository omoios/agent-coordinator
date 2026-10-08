# PR plan — recommended approach: **B (split the branch)**

`multi-tenant-model-analysis` currently bundles **three unrelated concerns** in one
branch (`git diff --stat origin/main...HEAD` → 326 files, +52,967):

| Concern | Scope | Goes to |
|---|---|---|
| Multi-tenant control/data plane + hardening fixes (`src/`, `packages/modal-infra`, `packages/sandbox-runtime`, `packages/sdk`, `drizzle/`, `.github/`, `test/`, config, docs, `.sisyphus/`) | 34 code files / ~3.5k LOC (+ docs/planning) | **PR #1** → `pr-1-multi-tenant.md` |
| `packages/chat/` — chat UI feature (Void + React, shadcn set, theme) | 143 files / ~30k LOC | **PR #2** → `pr-2-chat.md` |

## Why B (split), not one big PR

- **Reviewability.** A 53k-line / 326-file PR mixing backend security, a UI package, and
  planning docs cannot be reviewed with the care a tenant-isolation + secrets change
  deserves. The actual backend change is only ~3.5k LOC — that should be reviewed on its own.
- **Independent concerns.** The chat package is orthogonal to multi-tenancy (the handoff
  itself flags "chat… should be separated into its own PR"). It has its own risk profile and
  reviewers.
- **Merge cadence.** The multi-tenant work has clear operator steps and is ready to land;
  chat (largely mocked/demo affordances) can iterate separately without blocking it.

## Execution (run from a clean tree on `multi-tenant-model-analysis`)

### PR #2 — chat (do this first; `packages/chat/` is an isolated directory)
```bash
git fetch origin
git switch -c chat-ui origin/main
git checkout multi-tenant-model-analysis -- packages/chat
git add packages/chat
git commit -m "feat(chat): chat UI package (Void+React, warm theme, tool-call cards, streaming)"
git push -u origin chat-ui
gh pr create --base main --head chat-ui \
  --title "feat(chat): chat UI package" \
  --body-file .sisyphus/PR/pr-2-chat.md
```

### PR #1 — multi-tenant (everything except chat)
```bash
git switch -c multi-tenant-core origin/main
git checkout multi-tenant-model-analysis -- .   # bring the full combined tree...
git rm -r --quiet packages/chat                  # ...then drop chat (it's PR #2)
git add -A
git commit -m "feat: multi-tenant secret isolation + provider neutrality (hardened, verified)"
git push -u origin multi-tenant-core
gh pr create --base main --head multi-tenant-core \
  --title "Multi-tenant secret isolation + provider neutrality (hardened & verified)" \
  --body-file .sisyphus/PR/pr-1-multi-tenant.md
```

### Verify before opening (each branch)
```bash
git diff --stat origin/main...HEAD | tail -1      # PR #1 should show NO packages/chat
                                                  # PR #2 should show ONLY packages/chat
npm run typecheck && npx vitest run               # PR #1 only: 0 errors, 170/170
```

## Simpler fallback (if the selective checkout is awkward)
Branch PR #1 directly from the combined branch and remove chat:
```bash
git switch -c multi-tenant-core multi-tenant-model-analysis
git rm -r packages/chat
git commit -m "chore: chat UI moves to its own PR (chat-ui)"
git push -u origin multi-tenant-core
```
The net `main...multi-tenant-core` diff still excludes chat (added-then-removed nets to zero);
the only downside is the chat commits remain visible in history. The fresh-from-`main` recipe
above gives a cleaner history.

## Notes
- The old `multi-tenant-model-analysis` branch can stay as the integration branch or be
  deleted once both PRs are open.
- Operator steps (prod D1 migration + live zai smoke) live in `pr-1-multi-tenant.md` and as
  runnable scripts under `test/e2e/`.
