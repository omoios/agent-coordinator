/**
 * Provider/model key-name conventions, shared by the models, provider-keys, and
 * secrets routers. Extracted from the index.ts monolith so each domain router
 * (and the still-inlined secrets routes) imports one source of truth.
 *
 * Provider keys are stored as ordinary tenant secrets (per-tenant AES-GCM via the
 * existing secret-repo) under the conventional env-var name a provider's SDK
 * reads, e.g. "OPENAI_API_KEY". No new table. The reserved key below holds the
 * org's default model id (also a tenant secret, NOT a schema table).
 */

/** Reserved tenant-secret key holding the org's default model id. */
export const MODEL_DEFAULT_SECRET_KEY = "__MODEL_DEFAULT__";

/**
 * Conventional env-var key name <-> provider id. The key names are exactly the
 * ones the sandbox/provider SDKs read (see crypto.PROVIDER_API_KEYS). Provider
 * ids are lowercase. This is a mapping table, NOT a default — an unknown provider
 * is rejected (no silent fallback to any provider).
 */
export const PROVIDER_KEY_NAMES: Record<string, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  fireworks: "FIREWORKS_API_KEY",
  gemini: "GEMINI_API_KEY",
  groq: "GROQ_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  together: "TOGETHER_API_KEY",
  // Hyphenated id matches OpenCode/models.dev + the sandbox provider_secret_map
  // ("zai-coding-plan"), so `model.split("/")[0]` resolves end-to-end.
  "zai-coding-plan": "ZAI_API_KEY",
  ollama: "OLLAMA_API_KEY",
};

/** Inverse of {@link PROVIDER_KEY_NAMES}: env-var key name -> provider id. */
export const KEY_NAME_TO_PROVIDER: Record<string, string> = Object.fromEntries(
  Object.entries(PROVIDER_KEY_NAMES).map(([provider, keyName]) => [keyName, provider]),
);
