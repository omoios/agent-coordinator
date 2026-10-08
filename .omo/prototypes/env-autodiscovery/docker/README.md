# oh-my-pi in Docker

Containerized `omp` (oh-my-pi coding agent). Unlike the parent prototype — where
oh-my-pi runs on the **host** and shells into a throwaway container — this image
runs the **agent itself inside the container**, which is the production-shaped
topology (`packages/sandbox-runtime` does the same on Modal).

## Build

```bash
docker build -t oh-my-pi:15.8.0 .
```

Base: `oven/bun:1.3.14-debian` + `git`, `nodejs`/`npm`, `rsync`. `omp` is installed
globally via `bun add -g` and validated with `omp --version` at build time.

## Run

```bash
./omp-run.sh <workspaceDir> [omp args...]

# one-shot, pinned to your GLM model, against the fixture repo:
./omp-run.sh ../fixture -p --model opencode-go/glm-5.1 "list the files, then run the tests"

# probe which providers/models made it into the container:
./omp-run.sh . --list-models glm
```

## Credentials

A fresh container has none of your auth. Two ways in:

1. **Seed host auth (default in `omp-run.sh`).** Mounts `~/.omp/agent` read-only at
   `/host-omp`; the entrypoint `rsync`s a *writable* copy into the container so the
   same providers resolve (e.g. `opencode-go/glm-5.1`) without touching the host's
   SQLite/WAL. Secrets live only in the running container.
2. **Provider env keys.** Drop the `/host-omp` mount and pass keys instead:
   `docker run -e OPENROUTER_API_KEY ... oh-my-pi:15.8.0 -p --model openrouter/... "…"`.

## ⚠️ Boundary note

Still a **prototype harness**, not the production runtime. Modal remains the real
data plane; this image is for exercising the Detective/Builder/Verifier loop with
the agent already inside the sandbox. Don't bake real long-lived secrets into a
pushed image — the seed-from-mount pattern keeps creds out of image layers.
