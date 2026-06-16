// Chat runtime configuration — determines whether the page uses the
// mock adapter (no backend required) or the real SDK-backed adapter.
//
// Default is mock mode. Real mode requires explicit opt-in via the
// VITE_CHAT_MODE env var or a runtime call to `setChatMode("real")`.

export type ChatMode = "mock" | "real" | "demo";

export interface DemoModeConfig {
  /** Delay between parts within a message (ms). Default 100. */
  partDelayMs?: number;
  /** Delay between messages — simulates "user thinking" (ms). Default 1500. */
  messageDelayMs?: number;
}

export interface RealModeConfig {
  /** API key for @agent-coordinator/sdk. Required in real mode. */
  apiKey: string;
  /**
   * Base URL of the control-plane worker. When unset, the SDK stores resolve it
   * via `controlPlaneUrl()` (http://localhost:8789 in dev, the deployed worker
   * in prod). The SDK itself has no default — a URL is always passed explicitly.
   */
  baseUrl?: string;
  /** Repo "owner/name" passed to the adapter. */
  repo?: string;
  /** Git branch passed to the adapter. */
  branch?: string;
  /** Model identifier passed to the adapter. */
  model?: string;
  /** Reuse an existing session by ID. */
  sessionId?: string;
  /**
   * One-shot prompt to auto-send as the first user turn when the chat mounts
   * with a freshly created session (the task typed on the Start page). Consumed
   * exactly once by the runtime, then cleared, so re-mounts cannot replay it.
   */
  pendingPrompt?: string;
  /** Title for newly-created sessions. */
  title?: string;
  /** Turn timeout in ms. Adapter default is 180 000; the SPA raises it (below) to absorb cold Modal spawns. */
  turnTimeoutMs?: number;
  /** Called once when the agent-coordinator session is created. */
  onSessionReady?: (sessionId: string) => void;
}

export interface ChatConfig {
  mode: ChatMode;
  real: RealModeConfig;
  demo: DemoModeConfig;
}

// Read initial mode from Vite env at build time; fallback to "mock".
const initialMode: ChatMode =
  (import.meta.env.VITE_CHAT_MODE as ChatMode) === "real"
    ? "real"
    : import.meta.env.VITE_DEMO_MODE === "true"
      ? "demo"
      : "mock";

let currentConfig: ChatConfig = {
  mode: initialMode,
  real: {
    apiKey: import.meta.env.VITE_API_KEY ?? "",
    baseUrl: import.meta.env.VITE_BASE_URL ?? undefined,
    model: import.meta.env.VITE_MODEL ?? undefined,
    repo: import.meta.env.VITE_REPO ?? undefined,
    branch: import.meta.env.VITE_BRANCH ?? undefined,
    title: import.meta.env.VITE_TITLE ?? undefined,
    sessionId: import.meta.env.VITE_SESSION_ID ?? undefined,
    // 300s, not the 180s adapter default: a COLD Modal sandbox spawn (image
    // pull + repo clone + opencode boot) can take ~200s, and the SDK turn
    // deadline ticks from prompt-send while the prompt sits queued in the DO.
    // A 180s wall fired ~19s before the sandbox was even ready, so the chat
    // "timed out" though the run completed server-side. Env-overridable.
    turnTimeoutMs: import.meta.env.VITE_TURN_TIMEOUT_MS
      ? Number(import.meta.env.VITE_TURN_TIMEOUT_MS)
      : 300_000,
  },
  demo: {
    partDelayMs: import.meta.env.VITE_DEMO_PART_DELAY_MS
      ? Number(import.meta.env.VITE_DEMO_PART_DELAY_MS)
      : undefined,
    messageDelayMs: import.meta.env.VITE_DEMO_MESSAGE_DELAY_MS
      ? Number(import.meta.env.VITE_DEMO_MESSAGE_DELAY_MS)
      : undefined,
  },
};

/** Read the current config (immutable snapshot). */
export function getChatConfig(): Readonly<ChatConfig> {
  return currentConfig;
}

/** Switch mode at runtime. Real mode requires a valid `apiKey` in `real`. */
export function setChatMode(mode: ChatMode, real?: Partial<RealModeConfig>, demo?: Partial<DemoModeConfig>): void {
  currentConfig = {
    mode,
    real: { ...currentConfig.real, ...real },
    demo: { ...currentConfig.demo, ...demo },
  };
}

/** Return just the current chat mode string ("mock" or "real"). */
export function getChatMode(): ChatMode {
  if ((import.meta.env.VITE_CHAT_MODE as string) === "real") return "real";
  if (import.meta.env.VITE_DEMO_MODE === "true") return "demo";
  return currentConfig.mode;
}

export function getDemoMode(): boolean {
  return getChatMode() === "demo";
}

/**
 * Billing feature flag (Autumn). Off by default — billing is intentionally
 * hidden until launch. Mirrors the server-side BILLING_ENABLED gate; set
 * VITE_BILLING_ENABLED="1" to reveal the billing/usage surface (nav entry +
 * the /settings/usage page, which is otherwise removed and unreachable).
 */
export function isBillingEnabled(): boolean {
  return import.meta.env.VITE_BILLING_ENABLED === "1";
}
