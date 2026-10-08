#!/bin/sh
set -e

# If the host's oh-my-pi auth is mounted read-only at /host-omp, seed a WRITABLE
# in-container copy at $HOME/.omp/agent. This reuses your real provider creds
# (so e.g. opencode-go/glm-5.1 resolves) without ever writing to the host SQLite
# / WAL files — the container gets its own copy.
if [ -d /host-omp ]; then
  mkdir -p "$HOME/.omp/agent"
  rsync -a /host-omp/ "$HOME/.omp/agent/" 2>/dev/null || cp -a /host-omp/. "$HOME/.omp/agent/"
fi

# Otherwise, omp falls back to provider API keys passed via -e (OPENROUTER_API_KEY,
# ZAI_CODING_API_KEY, etc.) exactly as on the host.
exec omp "$@"
