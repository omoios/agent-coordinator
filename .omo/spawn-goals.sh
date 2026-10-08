#!/usr/bin/env bash
# Fan out goal-prompts.md into one git worktree per goal, under a temp parent dir,
# each symlinked to the heavy gitignored "natural resources" and seeded with its goal.
#
#   bash .sisyphus/spawn-goals.sh up        # create a worktree for every goal
#   bash .sisyphus/spawn-goals.sh up 4      # create just goal #4
#   bash .sisyphus/spawn-goals.sh list      # show worktrees + their branch/goal
#   bash .sisyphus/spawn-goals.sh down      # remove ALL goal worktrees + branches + parent dir
#
# Parent dir defaults to $TMPDIR/agent-coordinator-goals (override with AC_GOALS_DIR).
# Each worktree gets:
#   - branch goal/NN-slug based on current HEAD
#   - symlinks back to the MAIN repo for: node_modules, packages/chat/node_modules,
#     .dev.vars, .env, .void, .claude/skills   (the 1.7 GB of stuff git doesn't track)
#   - GOAL.md = that goal's prompt (the "goal parameter")
#
# Idempotent: re-running `up` skips worktrees that already exist.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
FILE="$REPO/.sisyphus/goal-prompts.md"
PARENT="${AC_GOALS_DIR:-${TMPDIR:-/tmp}/agent-coordinator-goals}"
PARENT="${PARENT%/}"
DELIM='===8<===8<==='

# Resources to symlink from the main repo into each worktree (skip any that are absent).
RESOURCES=(node_modules packages/chat/node_modules .dev.vars .env .void .claude/skills)

[ -f "$FILE" ] || { echo "missing $FILE" >&2; exit 1; }

slugify() {  # "1. Platform events (OrgEventsDO)" -> "platform-events-orgeventsdo"
  sed -E 's/^[0-9]+\.[[:space:]]*//' <<<"$1" \
    | tr '[:upper:]' '[:lower:]' \
    | sed -E 's/[^a-z0-9]+/-/g; s/^-+//; s/-+$//'
}

# Split goal-prompts.md into per-item temp files (01.item, 02.item, …); same awk as copy-goals.sh.
split_items() {
  awk -v dir="$1" -v delim="$DELIM" '
    $0 == delim { n++; next }
    { printf "%s\n", $0 > (dir "/" sprintf("%02d", n) ".item") }
  ' n=1 "$FILE"
}

link_resources() {  # $1 = worktree path
  local wt="$1" res src dst
  for res in "${RESOURCES[@]}"; do
    src="$REPO/$res"
    dst="$wt/$res"
    [ -e "$src" ] || continue
    mkdir -p "$(dirname "$dst")"
    [ -e "$dst" ] || ln -s "$src" "$dst"
  done
}

cmd_up() {
  local only="${1:-}"
  local tmp; tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' RETURN
  split_items "$tmp"
  mkdir -p "$PARENT"
  local f idx label slug wt branch
  for f in "$tmp"/*.item; do
    idx="$(basename "$f" .item)"          # 01, 02, …
    [ -n "$only" ] && [ "$((10#$idx))" -ne "$only" ] && continue
    label="$(sed -n '1s/^LABEL: //p' "$f")"
    slug="$(slugify "$label")"
    wt="$PARENT/${idx}-${slug}"
    branch="goal/${idx}-${slug}"
    if [ -d "$wt" ]; then
      echo "skip   $wt (exists)"
      continue
    fi
    git -C "$REPO" worktree add -b "$branch" "$wt" HEAD >/dev/null
    link_resources "$wt"
    { echo "# GOAL: $label"; echo; sed '1d' "$f"; } > "$wt/GOAL.md"
    echo "ready  $wt  [$branch]"
  done
}

cmd_list() {
  # git reports realpaths (/private/var/… on macOS), so match on the parent's basename, not $PARENT.
  local base; base="/$(basename "$PARENT")/"
  git -C "$REPO" worktree list | grep -F "$base" || echo "(no goal worktrees under $PARENT)"
}

cmd_down() {
  local wt base; base="/$(basename "$PARENT")/"
  while IFS= read -r wt; do
    [ -n "$wt" ] || continue
    git -C "$REPO" worktree remove --force "$wt" 2>/dev/null || true
  done < <(git -C "$REPO" worktree list --porcelain | awk '/^worktree /{print $2}' | grep -F "$base")
  # Prune now-stale branches goal/* that point nowhere.
  for b in $(git -C "$REPO" branch --format='%(refname:short)' | grep '^goal/' || true); do
    git -C "$REPO" branch -D "$b" >/dev/null 2>&1 || true
  done
  git -C "$REPO" worktree prune
  rm -rf "$PARENT"
  echo "removed all goal worktrees + branches; deleted $PARENT"
}

case "${1:-}" in
  up)   cmd_up "${2:-}";;
  list) cmd_list;;
  down) cmd_down;;
  *)    echo "usage: spawn-goals.sh {up [N] | list | down}" >&2; exit 2;;
esac
