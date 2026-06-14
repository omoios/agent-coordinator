import type { Env } from "../../env";
import { LiteLLMGateway } from "./litellm-gateway";
import { BifrostGateway } from "./bifrost-gateway";
import { DirectProviderGateway } from "./direct-provider-gateway";
import { FakeModelGateway } from "./fake-model-gateway";
import type { ModelGateway } from "./types";

export * from "./types";
export { LiteLLMGateway } from "./litellm-gateway";
export { BifrostGateway } from "./bifrost-gateway";
export { DirectProviderGateway } from "./direct-provider-gateway";
export { FakeModelGateway } from "./fake-model-gateway";

/**
 * Select the model-gateway adapter for this deployment. The gateway is a
 * swappable layer: `MODEL_GATEWAY` picks the implementation, defaulting to
 * LiteLLM (the current deployment). "bifrost" selects the BYOK-capable
 * self-hosted adapter; "direct" selects the BYOK-direct passthrough (no managed
 * gateway — the tenant's own provider key is used directly).
 *
 * The control plane should depend on the returned ModelGateway, never on a
 * concrete adapter — that is what keeps the layer replaceable.
 */
export function selectModelGateway(env: Env): ModelGateway {
  const which = (env.MODEL_GATEWAY ?? "litellm").toLowerCase();
  switch (which) {
    case "bifrost":
      return new BifrostGateway(env);
    case "direct":
      return new DirectProviderGateway(env);
    case "litellm":
      return new LiteLLMGateway(env);
    default:
      throw new Error(`Unknown MODEL_GATEWAY: ${which} (expected "litellm" | "bifrost" | "direct")`);
  }
}
