#!/usr/bin/env bash
# One-time, idempotent toolchain install for the test-gen kit.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== node deps (tsx, @playwright/test, typescript) =="
npm install

echo "== playwright chromium (cached after first run) =="
npx playwright install chromium

echo "== agent-browser (global Rust client) =="
if ! command -v agent-browser >/dev/null 2>&1; then
	npm install -g agent-browser
	agent-browser install
fi
echo "agent-browser: $(agent-browser --version 2>/dev/null || echo 'NOT FOUND')"

echo "== doctor (read-only) =="
agent-browser doctor --offline --quick || true

echo "setup done — next: npm run smoke"
