// Node entry. Bundlers and Node honor `package.json#exports.default`
// which points here; the browser entry sits at index.browser.ts.

import {
  AgentCoordinator as Base,
  type ClientOptions,
} from "./client.js";
import { runPrompt } from "./streaming.node.js";

export class AgentCoordinator extends Base {
  constructor(opts: ClientOptions) {
    super({ ...opts, _runPrompt: runPrompt });
  }
}

export * from "./public.js";
