// Detective: read the repo, propose how to build & test it from a clean checkout.
import type { AgentRunner } from "./agent";
import type { ProposedCommands } from "./types";
import { extractJson } from "./json";

const DETECT_PROMPT = `You are the Detective in an environment-autodiscovery pipeline.
Inspect this repository and determine how to install, build, and test it from a
clean checkout in a Docker container with network access.

Read the relevant files first: package.json + lockfiles, Dockerfile, Makefile,
CI workflows (.github/workflows), pyproject.toml / requirements, README setup
sections. Base your answer on what the repo actually declares — do NOT invent
commands the repo doesn't support.

Return ONLY a JSON object (no prose, no code fence), matching exactly:
{
  "baseImage": "<smallest correct docker image, e.g. node:20-bookworm-slim>",
  "packageManager": "<npm|pnpm|yarn|bun|pip|uv|...>",
  "installCommands": ["..."],
  "setupCommands": ["..."],
  "buildCommands": ["..."],
  "testCommands": ["..."],
  "startCommands": ["..."]
}
Any phase with no command should be an empty array.`;

export async function detectEnvironment(run: AgentRunner): Promise<ProposedCommands> {
  return extractJson<ProposedCommands>(await run(DETECT_PROMPT));
}
