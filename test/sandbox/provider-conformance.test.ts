/**
 * SandboxProvider conformance — Workers-pool adapters (no real processes).
 * The shared suite lives in `provider-conformance-suite.ts`; LocalProcessProvider
 * (spawns real processes) runs the SAME suite in the Node lane
 * (test/node/local-process-provider.conformance.test.ts).
 *
 * @rule R9, R10 — explicit lifecycle, terminal states immutable
 */
import { FakeProvider } from "../../src/lib/sandbox/fake-provider";
import { LocalProvider, MemorySandboxStore } from "../../src/lib/sandbox/local-provider";
import { runProviderConformanceSuite } from "./provider-conformance-suite";

runProviderConformanceSuite("FakeProvider", () => new FakeProvider());
runProviderConformanceSuite("LocalProvider", () => new LocalProvider(new MemorySandboxStore()));
