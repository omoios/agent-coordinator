// Browser entry. Selected by bundlers honoring the `browser` export
// condition. Differs from the node entry only in which streaming impl
// is baked into AgentCoordinator.

import {
  AgentCoordinator as Base,
  type ClientOptions,
} from "./client.js";
import { runPrompt } from "./streaming.browser.js";

export class AgentCoordinator extends Base {
  constructor(opts: ClientOptions) {
    super({ ...opts, _runPrompt: runPrompt });
  }
}

export * from "./public.js";
