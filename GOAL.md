# GOAL: 6. GitHub OAuth real-data (seeded verification)

Goal: Verify the GitHub data pipeline works end-to-end via a seeded local session.
Files: `src/index.ts` (`POST /api/inject-test-session`, `/api/me/github*`), `src/db/pg/app-schema.ts` (`github_installation` + `installation_repository`), `src/lib/github-user.ts`, `packages/chat/pages/account.tsx` + `repos.tsx`.
Do: Seed an installation + repositories for a real local session and confirm the data flows through.
Don't: Attempt the real OAuth handshake — it needs a human login and stays the user's step.
Done: `/account` and `/repos` render the seeded real data under `VITE_CHAT_MODE=real` with no console errors, and the report flags OAuth as the user's remaining step.
