## [2026-06-02] Task: gap-analysis-priority-plan
- **Decision**: Exclude BYOK-specific work per user directive. LiteLLM gateway infra stays (already built); raw key stripping and BYOK UI are out of scope.
- **Decision**: 6-subsystem model for ideal infrastructure (Identity, API Keys, Secrets, Environments, Sandbox Provider, Governance). Captures all 12 design-pack categories without over-splitting.
- **Decision**: 6-phase priority order: security-first → foundational seams → product surface → advanced governance. Phase 0 items are hours-scale, Phase 1-2 are weeks-scale parallel.
- **Decision**: Do NOT move files to `.sisyphus/prompts/` yet. The user said "When I feel we're in a good space" — that's a user judgment call.
- **Decision**: Notepads should be created alongside plans even for analysis-only work (was missing in initial output).
