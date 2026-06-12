#!/usr/bin/env bash
# verify-claims.sh — fail-closed evidence runner for the handoff claim list.
#
# Reads scripts/verify-claims/claims.json (every claim + its check shell
# expression) and runs each one, emitting a structured Markdown report
# (default: docs/handoff/claim-evidence-<date>.md) and a terminal summary.
#
# Tiers:
#   code    — grep/symbol checks against the source tree (always on)
#   test    — targeted vitest runs (always on; fast tests, no full suite)
#   build   — npm test + typecheck gates (always on; opt out via --no-build)
#   live    — requires dev stack (acdev + worker + mock); opt in via --live
#
# Modes:
#   default         code + test (targeted) + build      exit 0 iff all pass
#   --live          also run the live tier (T4.3, T5.5, BIF.2)        SKIP if stack down
#   --no-build      skip the npm test / typecheck gates (faster)
#   --only ID[,ID…] restrict to specific claim ids
#   --report PATH   override the report output path
#   --json          also dump a machine-readable JSON report next to the .md
#
# Exit codes:
#   0  every runnable claim PASS
#   1  at least one FAIL (or any check it could not run; fail-closed)
#   2  misuse (bad args)
#
# Fail-closed: a check that cannot run (binary missing, file not present)
# is reported FAIL with the error captured in evidence, never silently SKIP'd
# (except the live tier, which is opt-in).

set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CLAIMS_FILE="$ROOT/scripts/verify-claims/claims.json"
DEFAULT_REPORT="$ROOT/docs/handoff/claim-evidence-$(date -u +%Y-%m-%d).md"

# ── arg parsing ──────────────────────────────────────────────────────────────
LIVE=0
BUILD=1
ONLY=""
REPORT="$DEFAULT_REPORT"
JSON_OUT=""

usage() {
  sed -n '2,/^set -uo pipefail/p' "$0" | sed 's/^# \{0,1\}//' | head -50
  exit "${1:-0}"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --live)         LIVE=1; shift ;;
    --no-build)     BUILD=0; shift ;;
    --only)         shift; ONLY="$1"; shift ;;
    --report)       shift; REPORT="$1"; shift ;;
    --json)         JSON_OUT="${REPORT%.md}.json"; shift ;;
    -h|--help)      usage 0 ;;
    *)              echo "Unknown arg: $1" >&2; usage 2 ;;
  esac
done

# ── preflight ────────────────────────────────────────────────────────────────
[ -f "$CLAIMS_FILE" ] || { echo "claims.json not found: $CLAIMS_FILE" >&2; exit 2; }
command -v jq >/dev/null 2>&1 || { echo "jq is required (brew install jq)" >&2; exit 2; }
command -v node >/dev/null 2>&1 || { echo "node is required" >&2; exit 2; }

# ── color / counters ────────────────────────────────────────────────────────
RED='\033[0;31m'; GRN='\033[0;32m'; YLW='\033[0;33m'; CYN='\033[0;36m'; NC='\033[0m'
PASS=0; FAIL=0; SKIP=0
declare -a RESULTS=()      # "id|status|kind|claim|evidence|note"

now_iso() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# ── single-claim runner ──────────────────────────────────────────────────────
run_claim() {
  local id="$1" kind="$2" check="$3" claim="$4" hint="$5"
  local status="FAIL" evidence="" note=""

  case "$kind" in
    code|test|build|live) : ;;
    *) note="unknown kind: $kind"; status="FAIL"; emit; return ;;
  esac

  # live tier is opt-in; otherwise skip cleanly
  if [ "$kind" = "live" ] && [ "$LIVE" -eq 0 ]; then
    status="SKIP"; note="live tier not enabled (re-run with --live)"; emit; return
  fi

  # build tier can be disabled
  if [ "$kind" = "build" ] && [ "$BUILD" -eq 0 ]; then
    status="SKIP"; note="build gate disabled (--no-build)"; emit; return
  fi

  # test/build/live run from repo root
  local start_ms end_ms dur_ms rc
  start_ms=$(($(date +%s%N) / 1000000))

  if [ "$kind" = "code" ]; then
    # run in a subshell: a check may call `exit` (e.g. `for f … || exit 1`),
    # which would otherwise kill the whole runner.
    if ( eval "$check" ) >/dev/null 2>&1; then
      status="PASS"
      # capture the actual grep hit for evidence
      evidence=$( ( eval "$check" ) 2>&1 | head -3 || true)
    else
      status="FAIL"; evidence="(no match)"
    fi

  elif [ "$kind" = "test" ]; then
    local out
    out=$(cd "$ROOT" && eval "$check" 2>&1)
    rc=$?
    if [ $rc -eq 0 ]; then
      status="PASS"; evidence=$(echo "$out" | tail -3)
    else
      status="FAIL"; evidence=$(echo "$out" | tail -5)
    fi

  elif [ "$kind" = "build" ]; then
    local out
    out=$(cd "$ROOT" && eval "$check" 2>&1)
    rc=$?
    if [ $rc -eq 0 ]; then
      status="PASS"; evidence=$(echo "$out" | tail -3)
    else
      status="FAIL"; evidence=$(echo "$out" | tail -10)
    fi

  elif [ "$kind" = "live" ]; then
    # live checks are external scripts (transparent; evidence is their stdout)
    if [ -x "$check" ]; then
      local out
      out=$("$check" 2>&1); rc=$?
      if [ $rc -eq 0 ]; then
        status="PASS"; evidence=$(echo "$out" | tail -5)
      else
        status="FAIL"; evidence=$(echo "$out" | tail -10)
      fi
    else
      status="FAIL"; evidence="live check script not executable: $check"
    fi
  fi

  end_ms=$(($(date +%s%N) / 1000000))
  dur_ms=$((end_ms - start_ms))
  emit
}

emit() {
  case "$status" in
    PASS) PASS=$((PASS+1)); icon="${GRN}✅${NC}" ;;
    FAIL) FAIL=$((FAIL+1)); icon="${RED}✗${NC}"  ;;
    SKIP) SKIP=$((SKIP+1)); icon="${YLW}⏸${NC}"  ;;
  esac
  printf '%b  %-7s %-9s %s  (%.1fs)\n' "$icon" "$status" "$kind" "$id" "$(echo "$dur_ms" | awk '{print $1/1000}')" >&2
  [ -n "$note" ] && printf '     note: %s\n' "$note" >&2
  # collect for the report
  RESULTS+=("$id|$status|$kind|$claim|$evidence|$note")
}

# ── claim iterator ──────────────────────────────────────────────────────────
filter_claim() {  # echo 1 if claim id matches the --only filter
  local id="$1"
  [ -z "$ONLY" ] && return 0
  case ",$ONLY," in *,"$id",*) return 0 ;; *) return 1 ;; esac
}

# Need jq for structured parse
if ! command -v jq >/dev/null 2>&1; then
  echo "jq required" >&2; exit 2
fi

total=$(jq 'length' "$CLAIMS_FILE")

# iterate using jq
ids_count=$(jq -r '.[].id' "$CLAIMS_FILE" | wc -l | tr -d ' ')

printf '%b▸ verifying %d claim(s) against %s%b\n' "$CYN" "$total" "$CLAIMS_FILE" "$NC" >&2
[ -n "$ONLY" ] && printf '%b▸ restricted to: %s%b\n' "$YLW" "$ONLY" "$NC" >&2
[ "$LIVE" -eq 1 ] && printf '%b▸ live tier ENABLED%b\n' "$YLW" "$NC" >&2
[ "$BUILD" -eq 0 ] && printf '%b▸ build tier DISABLED%b\n' "$YLW" "$NC" >&2
printf '\n' >&2

# stream ids via while-read to stay bash-3.2 portable (macOS /bin/bash is 3.2)
while IFS= read -r id; do
  if ! filter_claim "$id"; then continue; fi
  # extract each field with a separate raw jq call: @tsv would double the
  # backslashes in regex checks; jq -r emits the string verbatim.
  kind=$(jq -r --arg id "$id" '.[] | select(.id == $id) | .kind' "$CLAIMS_FILE")
  claim=$(jq -r --arg id "$id" '.[] | select(.id == $id) | .claim' "$CLAIMS_FILE")
  check=$(jq -r --arg id "$id" '.[] | select(.id == $id) | .check' "$CLAIMS_FILE")
  hint=$(jq -r --arg id "$id" '.[] | select(.id == $id) | .evidence_hint' "$CLAIMS_FILE")
  run_claim "$id" "$kind" "$check" "$claim" "$hint"
done < <(jq -r '.[].id' "$CLAIMS_FILE")

# ── terminal summary ─────────────────────────────────────────────────────────
printf '\n%b───────────────────────────────%b\n' "$CYN" "$NC" >&2
printf '%b▸ summary%b  PASS=%d  FAIL=%d  SKIP=%d  total=%d\n' "$CYN" "$NC" "$PASS" "$FAIL" "$SKIP" "$total" >&2
[ "$FAIL" -gt 0 ] && printf '%b✗ verifier FAILED — see report at %s%b\n' "$RED" "$REPORT" "$NC" >&2 \
                  || printf '%b✓ all runnable claims PASSED%b\n' "$GRN" "$NC" >&2

# ── markdown report ─────────────────────────────────────────────────────────
mkdir -p "$(dirname "$REPORT")"
{
  echo "# Claim evidence report"
  echo
  echo "Generated: $(now_iso)"
  echo "Branch:    $(cd "$ROOT" && git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "?")"
  echo "Commit:    $(cd "$ROOT" && git rev-parse --short HEAD 2>/dev/null || echo "?")"
  echo "Working tree: $(cd "$ROOT" && git status --porcelain | wc -l | tr -d ' ') changed file(s)"
  echo
  echo "## Tiers"
  echo
  echo "| Tier | Description | Default |"
  echo "|------|-------------|---------|"
  echo "| code | symbol / file greps | on |"
  echo "| test | targeted vitest runs | on |"
  echo "| build | \`npm test\` + \`npm run typecheck\` | on (--no-build to skip) |"
  echo "| live | real stack (acdev + worker + mock) | off (--live to enable) |"
  echo
  echo "## Summary"
  echo
  echo "| Status | Count |"
  echo "|--------|-------|"
  echo "| PASS   | $PASS |"
  echo "| FAIL   | $FAIL |"
  echo "| SKIP   | $SKIP |"
  echo "| total  | $total |"
  echo
  echo "## Results"
  echo
  echo "| ID | Task | Kind | Status | Claim | Evidence |"
  echo "|----|------|------|--------|-------|----------|"
  for line in "${RESULTS[@]}"; do
    IFS='|' read -r rid rstatus rkind rclaim rev rnote <<<"$line"
    # escape pipes in the claim/evidence
    rclaim_e=$(printf '%s' "$rclaim" | sed 's/|/\\|/g')
    rev_e=$(printf '%s' "$rev" | head -c 200 | sed 's/|/\\|/g; s/$/\\n/' | tr -d '\n')
    case "$rstatus" in
      PASS) badge="✅" ;;
      FAIL) badge="❌" ;;
      SKIP) badge="⏸"  ;;
    esac
    echo "| $rid | $(jq -r --arg id "$rid" '.[] | select(.id == $id) | .task' "$CLAIMS_FILE") | $rkind | $badge $rstatus | $rclaim_e | \`${rev_e:-none}\` |"
  done
  echo
  echo "## Failures (deltas: claim vs actual)"
  echo
  any_fail=0
  for line in "${RESULTS[@]}"; do
    if [ "$rstatus" = "FAIL" ]; then
      any_fail=1
      hint=$(jq -r --arg id "$rid" '.[] | select(.id == $id) | .evidence_hint' "$CLAIMS_FILE")
      echo "### $rid — $rclaim"
      echo
      echo "- **Kind:** $rkind"
      echo "- **Look first at:** \`$hint\`"
      echo "- **Evidence:**"
      echo
      echo '```'
      printf '%s\n' "$rev" | head -15
      echo '```'
      echo
    fi
  done
  [ "$any_fail" -eq 0 ] && echo "_No failures._"
  echo
  echo "## How to read this"
  echo
  echo "- ✅ **PASS** = the claim is observable in the tree / in the tests."
  echo "- ❌ **FAIL** = the claim is broken or stale; the evidence block shows what we actually saw."
  echo "- ⏸ **SKIP** = the check needs the dev stack (or build was disabled); re-run with \`--live\` / drop \`--no-build\`."
  echo
  echo "Each FAIL here is a **delta** between what the handoff doc claims and what the code/tests actually do. Fix the claim, fix the code, or drop the claim — but mark it explicitly."
} > "$REPORT"

# ── optional JSON ────────────────────────────────────────────────────────────
if [ -n "$JSON_OUT" ]; then
  jq -n \
    --arg generated "$(now_iso)" \
    --arg branch "$(cd "$ROOT" && git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "?")" \
    --arg commit "$(cd "$ROOT" && git rev-parse --short HEAD 2>/dev/null || echo "?")" \
    --argjson pass "$PASS" --argjson fail "$FAIL" --argjson skip "$SKIP" --argjson total "$total" \
    --argjson live "$LIVE" --argjson build "$BUILD" \
    '{
      generated: $generated, branch: $branch, commit: $commit,
      tiers: { live: ($live == 1), build: ($build == 1) },
      counts: { pass: $pass, fail: $fail, skip: $skip, total: $total },
      results: [ $ARGS.positional[] | split("|") | { id: .[0], status: .[1], kind: .[2], claim: .[3], evidence: .[4], note: .[5] } ]
    }' --args "${RESULTS[@]}" > "$JSON_OUT"
  printf '%b▸ JSON report: %s%b\n' "$CYN" "$JSON_OUT" "$NC" >&2
fi

# exit code: 0 if no FAIL, else 1
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
