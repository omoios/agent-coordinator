/**
 * Local sandbox runtime — the Node program that runs INSIDE a local-process
 * sandbox. It reads the env the control plane injects, wires a CodingAgent +
 * BridgeTransport into a LocalSandboxBridge, and dials back.
 *
 * Pure DI: the agent and transport are INJECTED, so the env→wiring→dial-back layer
 * is testable with a fake agent over a real socket in CI (test/node/), while the
 * executable (scripts/local-sandbox-runtime.ts) picks the real agent (opencode
 * stdio today; the ACP-over-WS agent later — a one-line swap).
 *
 * Node port of packages/sandbox-runtime/.../entrypoint.py — the bridge-launch part
 * only (git clone / repo setup hooks are S4 / provider concerns).
 */
import type { CodingAgent } from "../../agent/coding-agent";
import type { BridgeIdentity, BridgeTransport } from "./bridge";
import { LocalSandboxBridge, type LocalSandboxBridgeOptions } from "./local-sandbox-bridge";

export interface LocalRuntimeConfig {
  identity: BridgeIdentity;
  agent: CodingAgent;
  transport: BridgeTransport;
  bridgeOptions?: LocalSandboxBridgeOptions;
}

export interface LocalRuntimeHandle {
  readonly bridge: LocalSandboxBridge;
  stop(reason: string): Promise<void>;
}

/** Wire agent + transport into a bridge and dial the control plane. Throws on a
 *  fatal handshake (the bridge bails instead of retrying). */
export async function startLocalSandboxRuntime(cfg: LocalRuntimeConfig): Promise<LocalRuntimeHandle> {
  // Open the agent session before the bridge starts accepting commands.
  // AcpAgent.startSession opens the ACP transport; other agents may use the handle.
  const handle = {
    provider: "local-process",
    sandboxId: cfg.identity.sandboxId,
    providerObjectId: cfg.identity.sandboxId,
  };
  const { agentSessionId } = await cfg.agent.startSession(handle);

  const bridge = new LocalSandboxBridge(
    { agent: cfg.agent, transport: cfg.transport, identity: cfg.identity },
    cfg.bridgeOptions,
  );
  await bridge.run();
  return { bridge, stop: (reason: string) => bridge.stop(reason) };
}

/**
 * Read the dial-back identity from the env the control plane injects
 * (RESERVED_SYSTEM_KEYS). **Fail-closed**: a sandbox with no control-plane URL or
 * no auth token must NOT silently start — it throws.
 */
export function readSandboxIdentity(
  env: Record<string, string | undefined> = process.env,
): BridgeIdentity {
  const required = (key: string): string => {
    const value = env[key];
    if (!value) throw new Error(`local-runtime: missing required env ${key} (the control plane must inject it)`);
    return value;
  };
  return {
    sandboxId: required("SANDBOX_ID"),
    sessionId: required("SESSION_ID"),
    authToken: required("SANDBOX_AUTH_TOKEN"),
    controlPlaneUrl: required("CONTROL_PLANE_URL"),
  };
}
