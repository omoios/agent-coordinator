#!/usr/bin/env bash
# ultra.sh — "Ultra Mode" parallel worktree orchestration for the 7 goal prompts.
#
# Splits the work into isolated git worktrees (one branch + one cloned test DB
# each), seeds each with its goal brief, then merges completed branches back —
# sequentially and conflict-aware, because several goals edit the same
# src/index.ts (true auto-merge is impossible for those; see MERGE notes).
#
#   bash scripts/ultra.sh split     # create the 7 worktrees + branches + per-tree test DBs
#   bash scripts/ultra.sh status    # show each tree: branch, commits ahead, dirty
#   bash scripts/ultra.sh launch    # print the per-tree launch command for your Claude workflow
#   bash scripts/ultra.sh merge     # merge ready branches into the base, in conflict-minimizing order
#   bash scripts/ultra.sh clean     # remove all worktrees, branches, and per-tree DBs
#
# Idempotent: re-running `split` skips trees/DBs that already exist.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROMPTS="$ROOT/.sisyphus/goal-prompts.md"
TREES_DIR="$(dirname "$ROOT")/$(basename "$ROOT")-ultra"
BASE_BRANCH="$(git -C "$ROOT" symbolic-ref --short HEAD 2>/dev/null || echo main)"
PG_ADMIN="postgres://postgres:postgres@127.0.0.1:5440/postgres"
DEV_DB="agent_coordinator"

# goal index → slug (1-based; index 0 unused)
SLUGS=(_ events cron usage openapi void github designpack)
# Merge order: smallest/most-isolated first; the two that rewrite /api/runs LAST
# (void then openapi) so their overlap is resolved once, deliberately.
MERGE_ORDER=(2 7 1 3 6 5 4)
# Goals whose work adds an npm dependency (symlinked node_modules must be replaced).
declare -a ADDS_DEPS=([4]=1)
# Goals that need `dev:local` to verify (shared ports 8789/5174 — run these serially).
declare -a NEEDS_DEVLOCAL=([5]=1 [6]=1)

c_dim=$'\e[2m'; c_cyan=$'\e[36m'; c_yellow=$'\e[33m'; c_green=$'\e[32m'; c_red=$'\e[31m'; c_off=$'\e[0m'
say() { printf '%s\n' "$*"; }
warn() { printf '%s! %s%s\n' "$c_yellow" "$*" "$c_off"; }
die() { printf '%s\u2716 %s%s\n' "$c_red" "$*" "$c_off" >&2; exit 1; }

[ -f "$PROMPTS" ] || die "missing $PROMPTS"

tree_dir() { printf '%s/%02d-%s' "$TREES_DIR" "$1" "${SLUGS[$1]}"; }
branch_name() { printf 'ultra/%02d-%s' "$1" "${SLUGS[$1]}"; }
tree_db() { printf 'agent_coordinator_ultra_%02d' "$1"; }

# Body of goal N from the LABEL/===8<===8<=== format (LABEL line stripped).
goal_body() {
  awk -v want="$1" '
    BEGIN { n = 1 }
    /^===8<===8<===$/ { n++; next }
    n == want { if ($0 !~ /^LABEL: /) print }
  ' "$PROMPTS"
}
goal_label() {
  awk -v want="$1" 'BEGIN{n=1} /^===8<===8<===$/{n++; next} n==want && /^LABEL: /{sub(/^LABEL: /,""); print; exit}' "$PROMPTS"
}

pg() { psql "$PG_ADMIN" -v ON_ERROR_STOP=1 -tAc "$1"; }

ensure_tree_db() {
  local db; db="$(tree_db "$1")"
  if [ "$(pg "SELECT 1 FROM pg_database WHERE datname='$db'")" = "1" ]; then return 0; fi
  # TEMPLATE needs no live connections to the source — drop idle dev:local ones.
  pg "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='$DEV_DB' AND pid<>pg_backend_pid()" >/dev/null || true
  pg "CREATE DATABASE \"$db\" TEMPLATE \"$DEV_DB\"" >/dev/null
  say "  created test DB $db (clone of $DEV_DB)"
}

link() { [ -e "$2" ] || { [ -e "$1" ] && ln -s "$1" "$2"; }; }

seed_goal_file() {
  local n="$1" dir="$2" extra=""
  [ -n "${ADDS_DEPS[$n]:-}" ] && extra+=$'\n- This task adds an npm dependency: run `rm node_modules && npm install` in THIS tree first (node_modules is a shared symlink).'
  [ -n "${NEEDS_DEVLOCAL[$n]:-}" ] && extra+=$'\n- Verifying via `npm run dev:local` uses shared ports 8789/5174 — only one tree can run it at a time; prefer `npm test`/`npm run typecheck` and run dev:local steps serially.'
  cat > "$dir/ULTRA_GOAL.md" <<EOF
# $(goal_label "$n")

## Before you start (read first)
- Read \`AGENTS.md\` (loaded conventions + invariants) and every file under **Files** below, plus the cited plan section.
- You are in an ISOLATED git worktree on branch \`$(branch_name "$n")\`. This tree has its own Postgres test DB; tests are wired to it via \`ultra.env\` — run \`source ultra.env\` once before \`npm test\`.
- Ground rules: no \`as any\`/\`@ts-ignore\`/\`@ts-expect-error\`; never edit applied migrations (\`drizzle-pg/0000\`–\`0008\`) or generated files (\`worker-configuration.d.ts\`, \`*auth-schema.ts\`); \`resolveContext\` is the only org resolver; local only — never deploy or touch prod.
- Implement REAL working code (no stubs/TODOs). When done, \`git add -A && git commit\` on this branch.$extra

## The goal
$(goal_body "$n")

## Definition of done (gate)
\`npm test\` and \`npm run typecheck\` both green in this tree, then commit. Leave a one-paragraph report of what changed, how to verify, and anything deferred.
EOF
}

cmd_split() {
  command -v psql >/dev/null || die "psql not found (needed to clone per-tree test DBs)"
  [ "$(pg "SELECT 1 FROM pg_database WHERE datname='$DEV_DB'")" = "1" ] || die "dev DB '$DEV_DB' not found on pg0 — run ./dev.sh up + npm run setup first"
  mkdir -p "$TREES_DIR"
  local n dir br
  for n in 1 2 3 4 5 6 7; do
    dir="$(tree_dir "$n")"; br="$(branch_name "$n")"
    say "${c_cyan}[$n] ${SLUGS[$n]}${c_off}"
    if [ -d "$dir" ]; then
      say "  worktree exists — skipping ($dir)"
    else
      git -C "$ROOT" worktree add -b "$br" "$dir" "$BASE_BRANCH" >/dev/null
      say "  worktree $dir  (branch $br off $BASE_BRANCH)"
    fi
    ensure_tree_db "$n"
    # Shared deps + secrets so the tree can run immediately.
    link "$ROOT/node_modules" "$dir/node_modules"
    link "$ROOT/packages/chat/node_modules" "$dir/packages/chat/node_modules"
    link "$ROOT/packages/sdk/node_modules" "$dir/packages/sdk/node_modules"
    link "$ROOT/.dev.vars" "$dir/.dev.vars"
    printf 'export TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5440/%s\n' "$(tree_db "$n")" > "$dir/ultra.env"
    seed_goal_file "$n" "$dir"
  done
  say ""
  say "${c_green}Split complete.${c_off} Launch each tree's Claude workflow with ULTRA_GOAL.md as the prompt:"
  cmd_launch
}

cmd_launch() {
  local n dir
  for n in 1 2 3 4 5 6 7; do
    dir="$(tree_dir "$n")"
    [ -d "$dir" ] || continue
    printf '  %s(cd %q && claude -p "$(cat ULTRA_GOAL.md)")%s\n' "$c_dim" "$dir" "$c_off"
  done
}

cmd_status() {
  local n dir br ahead dirty
  for n in 1 2 3 4 5 6 7; do
    dir="$(tree_dir "$n")"; br="$(branch_name "$n")"
    if [ ! -d "$dir" ]; then printf '  [%d] %-11s %snot created%s\n' "$n" "${SLUGS[$n]}" "$c_dim" "$c_off"; continue; fi
    ahead="$(git -C "$ROOT" rev-list --count "$BASE_BRANCH..$br" 2>/dev/null || echo '?')"
    dirty="$(git -C "$dir" status --porcelain 2>/dev/null | grep -c '' || true)"
    printf '  [%d] %-11s %s%s commit(s) ahead, %s uncommitted%s\n' "$n" "${SLUGS[$n]}" \
      "$([ "$ahead" != 0 ] && printf '%s' "$c_green" || printf '%s' "$c_dim")" "$ahead" "$dirty" "$c_off"
  done
}

cmd_merge() {
  git -C "$ROOT" rev-parse --abbrev-ref HEAD | grep -qx "$BASE_BRANCH" || die "checkout $BASE_BRANCH in the main worktree before merging"
  [ -z "$(git -C "$ROOT" status --porcelain)" ] || die "main worktree is dirty — commit/stash first"
  local n br ahead merged=0
  for n in "${MERGE_ORDER[@]}"; do
    br="$(branch_name "$n")"
    git -C "$ROOT" show-ref --verify --quiet "refs/heads/$br" || continue
    ahead="$(git -C "$ROOT" rev-list --count "$BASE_BRANCH..$br" 2>/dev/null || echo 0)"
    [ "$ahead" = 0 ] && { say "  [$n] ${SLUGS[$n]}: nothing to merge"; continue; }
    say "${c_cyan}[$n] merging ${SLUGS[$n]} ($ahead commit(s))…${c_off}"
    if git -C "$ROOT" merge --no-ff --no-edit "$br"; then
      merged=$((merged+1)); say "  ${c_green}merged${c_off}"
    else
      warn "CONFLICT merging $br. Resolve in $ROOT, then: git add -A && git commit, and re-run 'ultra.sh merge'."
      git -C "$ROOT" --no-pager diff --name-only --diff-filter=U | sed 's/^/    conflict: /'
      exit 1
    fi
  done
  say "${c_green}Merged $merged branch(es) into $BASE_BRANCH.${c_off} Run the full suite + typecheck before pushing."
}

cmd_clean() {
  local n dir br db
  for n in 1 2 3 4 5 6 7; do
    dir="$(tree_dir "$n")"; br="$(branch_name "$n")"; db="$(tree_db "$n")"
    [ -d "$dir" ] && { git -C "$ROOT" worktree remove --force "$dir" 2>/dev/null || rm -rf "$dir"; say "  removed worktree $dir"; }
    git -C "$ROOT" show-ref --verify --quiet "refs/heads/$br" && { git -C "$ROOT" branch -D "$br" >/dev/null 2>&1 || true; say "  deleted branch $br"; }
    [ "$(pg "SELECT 1 FROM pg_database WHERE datname='$db'" 2>/dev/null)" = "1" ] && {
      pg "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='$db' AND pid<>pg_backend_pid()" >/dev/null 2>&1 || true
      pg "DROP DATABASE IF EXISTS \"$db\"" >/dev/null 2>&1 || true; say "  dropped DB $db"
    }
  done
  git -C "$ROOT" worktree prune
  rmdir "$TREES_DIR" 2>/dev/null || true
  say "${c_green}Cleaned.${c_off}"
}

case "${1:-}" in
  split) cmd_split ;;
  status) cmd_status ;;
  launch) cmd_launch ;;
  merge) cmd_merge ;;
  clean) cmd_clean ;;
  *) die "usage: ultra.sh {split|status|launch|merge|clean}" ;;
esac
