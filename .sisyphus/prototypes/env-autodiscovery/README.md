# env-autodiscovery (prototype)

A standalone, throwaway prototype of the **Detective → Builder → Verifier** loop
that makes a repo agent-runnable — the autodiscovery flow from the design pack
(§06 / the `environment-profiles` skill) that the
[platform DoD](../../../docs/platform-definition-of-done.md) marks **unbuilt**
("Environment profiles have ZERO runtime effect").

It drives the [oh-my-pi](https://github.com/can1357/oh-my-pi) coding-agent SDK on
the host to *propose* build/test commands, runs them in a disposable Docker
container, then has a **second, independent agent** read the full transcript and
rule pass/fail — writing the verdict back to a profile that mirrors the D1
`environment_profile` table.

## ⚠️ What this is and isn't

- **Is:** a brain experiment for the autodiscovery *logic* + the profile contract.
- **Is not:** a candidate sandbox runtime. Production runs OpenCode in a **Modal**
  sandbox (`packages/sandbox-runtime/`). oh-my-pi here is just a convenient driver,
  and Docker is a local stand-in for the Modal boundary. The only thing meant to
  port is the loop in `run.ts` + the `environment_profile`-shaped types — not the
  oh-my-pi dependency. Keep that boundary or the prototype won't transfer.

## Layout

| file | role | maps to |
|---|---|---|
| `agent.ts` | only file touching the oh-my-pi SDK | (swap when porting) |
| `detect.ts` | Detective prompt → `ProposedCommands` | design §06 Detective |
| `docker-sandbox.ts` | disposable isolation (`create/run/destroy`) | Modal / SandboxProvider (Slice 7) |
| `verify.ts` | Verifier reads transcript → verdict | design §06 Verifier |
| `profile-store.ts` | JSON store, `environment_profile` field names | D1 `environment_profile` |
| `types.ts` | the shared contract | `app-schema.ts` |
| `run.ts` | orchestrator: seed → detect → docker → verify → write back | the whole loop |

## Prereqs

- **Bun ≥ 1.3.14** and **Docker** (both present on this machine).
- A provider key. oh-my-pi auto-discovers `.claude`/`.cursor` creds; your zai key
  lives in OpenCode's `auth.json`, which it likely won't read. Set a model
  explicitly and **never let it default to Anthropic**:
  ```bash
  export OMP_MODEL=zai-coding-plan/glm-4.6   # or whatever your registry exposes
  ```

## Run

```bash
cd .sisyphus/prototypes/env-autodiscovery
bun install
bun run discover ~/code/some-repo acme/some-repo
# → writes .store/acme__some-repo__default.json with validationStatus + issues
```

## Before first run — verify the SDK surface

`agent.ts` assumes three things from `@oh-my-pi/pi-coding-agent` that weren't in
the README snippet and are marked with `@ts-expect-error` / a `NOTE` block:
1. the option that sets the agent's working directory (`workspace`?),
2. how to pin the model,
3. the return shape of `session.prompt()`.

Confirm these against the installed `.d.ts` and delete the `@ts-expect-error`
lines once correct. Everything else is harness-agnostic.

## Known prototype shortcuts (don't ship as-is)

- Docker leaves **network ON** for installs; a real build honours the profile's
  `network_policy_json` via an egress proxy.
- The Detective gets one shot, no retry/repair loop. The design pack's Builder
  iterates on Verifier feedback — add that loop next.
- Structured output is prompt-coerced JSON parsed in `json.ts`; if oh-my-pi
  exposes schema-validated subagents, use that instead for reliability.
