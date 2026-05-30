// Chat runtime configuration — determines whether the page uses the
// mock adapter (no backend required) or the real SDK-backed adapter.
//
// Default is mock mode. Real mode requires explicit opt-in via the
// VITE_CHAT_MODE env var or a runtime call to `setChatMode("real")`.

export type ChatMode = "mock" | "real";

export interface RealModeConfig {
  /** API key for @agent-coordinator/sdk. Required in real mode. */
  apiKey: string;
  /** Base URL of the control-plane worker. Defaults to the SDK default. */
  baseUrl?: string;
  /** Repo "owner/name" passed to the adapter. */
  repo?: string;
  /** Git branch passed to the adapter. */
  branch?: string;
  /** Model identifier passed to the adapter. */
  model?: string;
  /** Reuse an existing session by ID. */
  sessionId?: string;
  /** Title for newly-created sessions. */
  title?: string;
  /** Turn timeout in ms. Defaults to 180 000. */
  turnTimeoutMs?: number;
  /** Called once when the agent-coordinator session is created. */
  onSessionReady?: (sessionId: string) => void;
}

export interface ChatConfig {
  mode: ChatMode;
  real: RealModeConfig;
}

// Read initial mode from Vite env at build time; fallback to "mock".
const initialMode: ChatMode =
  (import.meta.env.VITE_CHAT_MODE as ChatMode) === "real" ? "real" : "mock";

let currentConfig: ChatConfig = {
  mode: initialMode,
  real: {
    apiKey: import.meta.env.VITE_API_KEY ?? "",
    baseUrl: import.meta.env.VITE_BASE_URL ?? undefined,
  },
};

/** Read the current config (immutable snapshot). */
export function getChatConfig(): Readonly<ChatConfig> {
  return currentConfig;
}

/** Switch mode at runtime. Real mode requires a valid `apiKey` in `real`. */
export function setChatMode(mode: ChatMode, real?: Partial<RealModeConfig>): void {
  currentConfig = {
    mode,
    real: { ...currentConfig.real, ...real },
  };
}

/** Return just the current chat mode string ("mock" or "real"). */
export function getChatMode(): ChatMode {
  if ((import.meta.env.VITE_CHAT_MODE as string) === "real") return "real";
  return currentConfig.mode;
}
