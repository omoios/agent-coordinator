import type { SandboxProvider } from "./provider";
import type { AgentRunContract } from "../../contracts/agent-run-contract";
import { ModalProvider } from "./modal-provider";
import { DaytonaProvider } from "./daytona-provider";
import { FakeProvider } from "./fake-provider";

interface Env {
  SANDBOX_PROVIDER?: string;
}

/**
 * Resolve the sandbox provider from the per-run override
 * (`contract.metadata?.provider`) or `env.SANDBOX_PROVIDER`.
 * NEVER hardcodes a default — throws a clear error when unset or unknown.
 */
export function selectProvider(
  env: Env,
  contract: AgentRunContract,
): SandboxProvider {
  const metaName =
    typeof contract.metadata?.provider === "string"
      ? contract.metadata.provider
      : undefined;
  const name = metaName ?? env.SANDBOX_PROVIDER;

  if (!name) {
    throw new Error(
      "sandbox provider not configured: set SANDBOX_PROVIDER env or contract.metadata.provider",
    );
  }

  switch (name) {
    case "modal":
      return new ModalProvider();
    case "daytona":
      return new DaytonaProvider();
    case "fake":
      return new FakeProvider();
    default:
      throw new Error(
        `unknown sandbox provider "${name}"; accepted: modal, daytona, fake`,
      );
  }
}
