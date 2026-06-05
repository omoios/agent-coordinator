#!/usr/bin/env bash
# Copy each goal prompt from goal-prompts.md to the clipboard, one at a time.
#
#   bash .sisyphus/copy-goals.sh        # stepper: copy #1, you paste, press Enter, copy #2, …
#   bash .sisyphus/copy-goals.sh 4      # copy just item #4 and exit
#
# macOS clipboard via pbcopy. Splits goal-prompts.md on the ===8<===8<=== delimiter;
# each item's first line is "LABEL: …" (shown, not copied) and the rest is the prompt.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
FILE="$DIR/goal-prompts.md"
[ -f "$FILE" ] || { echo "missing $FILE" >&2; exit 1; }
command -v pbcopy >/dev/null || { echo "pbcopy not found (macOS only)" >&2; exit 1; }

# Split into per-item temp files (01.item, 02.item, …). Portable awk: print> keeps
# the file open and appends, so every line lands in the current item.
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
awk -v dir="$TMP" '
  /^===8<===8<===$/ { n++; next }
  { printf "%s\n", $0 > (dir "/" sprintf("%02d", n) ".item") }
' n=1 "$FILE"

ITEMS=("$TMP"/*.item)
TOTAL=${#ITEMS[@]}

copy_one() {  # $1 = path
  local label body
  label="$(sed -n '1s/^LABEL: //p' "$1")"
  body="$(sed '1d' "$1")"
  printf '%s' "$body" | pbcopy
  printf '%s' "$label"
}

# Single-item mode: `copy-goals.sh N`
if [ "$#" -ge 1 ]; then
  idx="$1"
  case "$idx" in (*[!0-9]*|"") echo "usage: copy-goals.sh [1-$TOTAL]" >&2; exit 2;; esac
  [ "$idx" -ge 1 ] && [ "$idx" -le "$TOTAL" ] || { echo "index out of range (1-$TOTAL)" >&2; exit 2; }
  f="$(printf '%s/%02d.item' "$TMP" "$idx")"
  printf 'clipboard ← %s\n' "$(copy_one "$f")"
  exit 0
fi

# Stepper mode
i=0
for f in "${ITEMS[@]}"; do
  i=$((i + 1))
  printf '\n[%d/%d] clipboard ← %s\n' "$i" "$TOTAL" "$(copy_one "$f")"
  if [ "$i" -lt "$TOTAL" ]; then
    read -r -p "       paste into your goal command, then press Enter for the next… " _
  fi
done
printf '\nDone — all %d prompts cycled.\n' "$TOTAL"
