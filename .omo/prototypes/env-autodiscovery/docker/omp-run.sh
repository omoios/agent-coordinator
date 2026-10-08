#!/usr/bin/env bash
# Run the containerized oh-my-pi agent.
#
#   ./omp-run.sh <workspaceDir> [omp args...]
#
# Examples:
#   ./omp-run.sh ../fixture -p --model opencode-go/glm-5.1 "list the files and run the tests"
#   ./omp-run.sh .          --list-models glm        # probe what auth made it in
#
# Credentials: by default we seed a read-only copy of your host ~/.omp/agent so
# the container sees the same providers you do. To use env keys instead, drop the
# -v host-omp mount and add -e OPENROUTER_API_KEY (etc.).
set -euo pipefail

IMAGE="oh-my-pi:15.8.0"
WORKSPACE_HOST="$(cd "${1:-$PWD}" && pwd)"
shift || true

docker run --rm -it \
  -v "$HOME/.omp/agent:/host-omp:ro" \
  -v "$WORKSPACE_HOST:/workspace" \
  "$IMAGE" "$@"
