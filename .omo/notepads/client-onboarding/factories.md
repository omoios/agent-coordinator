## 2026-06-03

- Added typed chat mock factories under `packages/chat/src/test/factories/` for `RunRow`, `SessionRow`, and `SecretSummary` from `@agent-coordinator/sdk`.
- `SecretSummary` only exposes `key`, `createdAt`, `updatedAt`, `repoOwner`, `repoName`, and `excludedRepos`; demo-only `scope`/`status` fields are not part of the SDK contract.
- Kept barrel exports on `.js` specifiers to match the chat package ESM + `verbatimModuleSyntax` setup.
