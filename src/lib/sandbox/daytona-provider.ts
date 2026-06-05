import type { AgentRunContract } from "../../contracts/agent-run-contract";
import type {
  CreateOpts,
  SandboxHandle,
  SandboxProvider,
  SandboxStatus,
  SnapshotReason,
  SnapshotRef,
} from "./provider";

/**
 * Thrown by any lifecycle method on the typed stub when the real SDK/host
 * dependency is not wired. Callers should check readiness before calling.
 */
export class SandboxProviderNotConfigured extends Error {
  readonly providerName: string;

  constructor(method: string, detail?: string) {
    const msg = detail
      ? `DaytonaProvider.${method}() is not configured: ${detail}`
      : `DaytonaProvider.${method}() — provider not configured`;
    super(msg);
    this.name = "SandboxProviderNotConfigured";
    this.providerName = "daytona";
  }
}

/**
 * SEAM-PROVING TYPED STUB — NOT A WORKING PROVIDER.
 *
 * This class proves the `SandboxProvider` interface is complete enough for a
 * second provider.  Every lifecycle method is fully typed against the interface
 * but throws `SandboxProviderNotConfigured`; no Daytona-specific types or SDK
 * calls leak past this file.
 *
 * --- Egress caveat (see `docs/design/sandboxes-and-snapshots/provider-mechanics-and-selection.md §4`) ---
 *
 * Daytona outbound network access is **account-tier-gated**:
 *   - **Tiers 1–2** cannot hold an arbitrary outbound WebSocket.  Egress is
 *     restricted to an essential-services CIDR-only allowlist that does NOT
 *     include Cloudflare anycast endpoints (IPs rotate).  A sandbox at these
 *     tiers **cannot reach this control plane**.
 *   - **Tiers 3–4** have full internet by default and are the minimum viable
 *     tier for this system.
 *
 * The adapter advertises egress capability **`"control-plane-only"`** so the
 * spawn gate (environment.egress check) rejects tier 1–2 deployments before
 * booting a doomed sandbox.
 */
export class DaytonaProvider implements SandboxProvider {
  readonly name = "daytona" as const;

  create(_contract: AgentRunContract, _opts: CreateOpts): Promise<SandboxHandle> {
    throw new SandboxProviderNotConfigured(
      "create",
      "install @daytona/sdk and configure DAYTONA_API_KEY + DAYTONA_API_URL",
    );
  }

  restore(
    _contract: AgentRunContract,
    _snapshot: SnapshotRef,
    _opts: CreateOpts,
  ): Promise<SandboxHandle> {
    throw new SandboxProviderNotConfigured(
      "restore",
      "install @daytona/sdk and configure DAYTONA_API_KEY + DAYTONA_API_URL",
    );
  }

  snapshot(_handle: SandboxHandle, _reason: SnapshotReason): Promise<SnapshotRef> {
    throw new SandboxProviderNotConfigured(
      "snapshot",
      "install @daytona/sdk and configure DAYTONA_API_KEY + DAYTONA_API_URL",
    );
  }

  reattach(_handle: SandboxHandle): Promise<SandboxHandle | null> {
    throw new SandboxProviderNotConfigured(
      "reattach",
      "install @daytona/sdk and configure DAYTONA_API_KEY + DAYTONA_API_URL",
    );
  }

  stop(_handle: SandboxHandle): Promise<void> {
    throw new SandboxProviderNotConfigured(
      "stop",
      "install @daytona/sdk and configure DAYTONA_API_KEY + DAYTONA_API_URL",
    );
  }

  destroy(_handle: SandboxHandle): Promise<void> {
    throw new SandboxProviderNotConfigured(
      "destroy",
      "install @daytona/sdk and configure DAYTONA_API_KEY + DAYTONA_API_URL",
    );
  }

  getStatus(_handle: SandboxHandle): Promise<SandboxStatus> {
    throw new SandboxProviderNotConfigured(
      "getStatus",
      "install @daytona/sdk and configure DAYTONA_API_KEY + DAYTONA_API_URL",
    );
  }
}
