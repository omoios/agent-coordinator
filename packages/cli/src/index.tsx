#!/usr/bin/env node
import React from "react";
import { render } from "ink";
import meow from "meow";
import { createClient, loadConfig } from "./api.js";
import { Chat } from "./Chat.js";

const cli = meow(
  `
  Usage
    $ agentctl ask <prompt>          send a prompt, stream the reply, exit
    $ agentctl ask -s <id> <prompt>  reuse an existing session
    $ agentctl chat                  interactive REPL — multi-turn conversation
    $ agentctl chat -s <id>          resume an existing session
    $ agentctl sessions              list this org's sessions

  Env
    AC_API_KEY   (required)  the x-api-key minted via /api/auth/api-key/create
    AC_URL       default: http://localhost:8789  (deployments must set AC_URL)
    AC_REPO      required: owner/name  (no default)
    AC_BRANCH    default: master
    AC_MODEL     required: provider/model  (no default — provider-neutral)

  Examples
    $ AC_API_KEY=… agentctl ask "Reply with one word: pong"
    $ AC_API_KEY=… agentctl chat
`,
  {
    importMeta: import.meta,
    flags: {
      session: { type: "string", shortFlag: "s" },
    },
  },
);

const [command, ...rest] = cli.input;
const cfg = (() => {
  try {
    return loadConfig();
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
})();
const client = createClient(cfg);

if (command === "ask") {
  const prompt = rest.join(" ").trim();
  if (!prompt) {
    console.error("usage: agentctl ask <prompt>");
    process.exit(1);
  }
  render(
    <Chat
      client={client}
      cfg={cfg}
      oneShotPrompt={prompt}
      reuseSessionId={cli.flags.session}
    />,
  );
} else if (command === "chat") {
  render(<Chat client={client} cfg={cfg} reuseSessionId={cli.flags.session} />);
} else if (command === "sessions") {
  client.sessions.list().then(
    (sessions) => {
      if (sessions.length === 0) {
        console.log("(no sessions)");
        return;
      }
      for (const s of sessions) {
        const status = (s.row.status ?? "").padEnd(10);
        console.log(`${s.id}  ${status}  ${s.row.title ?? ""}`);
      }
    },
    (err: Error) => {
      console.error(err.message);
      process.exit(1);
    },
  );
} else {
  console.log(cli.help);
}
