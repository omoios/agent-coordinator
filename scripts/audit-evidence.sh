#!/usr/bin/env bash
# audit-evidence.sh — Scan .sisyphus/evidence for leaked secret markers and key prefixes
# Exits 0 on clean, 1 on any finding.
# Modes: --strict (default) catches all references; --value-only skips meta-references

set -uo pipefail

EVIDENCE_DIR=".sisyphus/evidence"
EXIT_CODE=0
MODE="strict"

for arg in "$@"; do
  case "$arg" in
    --value-only) MODE="value-only" ;;
    --strict) MODE="strict" ;;
    *) echo "Unknown argument: $arg"; exit 1 ;;
  esac
done

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
NC='\033[0m'

SEED_MARKERS=(
  "SHOULD_NOT_APPEAR_IN_LOGS"
  "sk-test-DO-NOT-LOG"
  "fw_test_key_DO_NOT_LOG"
)

SELF_REFERENTIAL_FILES="task-12-evidence-audit"

KEY_PREFIXES=(
  "sk-[a-zA-Z0-9]{20,}"
  "fw_[a-zA-Z0-9]{20,}"
  "ghp_[a-zA-Z0-9]{30,}"
  "gsk_[a-zA-Z0-9]{30,}"
  "xai-[a-zA-Z0-9]{20,}"
)

echo "============================================"
echo "  Evidence Audit — Secret Leak Scanner"
echo "  Mode: $MODE"
echo "============================================"
echo ""

if [ ! -d "$EVIDENCE_DIR" ]; then
  echo -e "${RED}FAIL: Evidence directory '$EVIDENCE_DIR' not found${NC}"
  exit 1
fi

echo "Scanning evidence directory: $EVIDENCE_DIR"
FILE_COUNT=$(find "$EVIDENCE_DIR" -type f \( -name "*.txt" -o -name "*.md" -o -name "*.json" -o -name "*.log" \) | wc -l | tr -d ' ')
echo "Found $FILE_COUNT text-based evidence files"
echo ""

echo "--- Phase 1: Seeded fake secret markers ---"
MARKER_HITS=0
for marker in "${SEED_MARKERS[@]}"; do
  matches=$(grep -rl --include="*.txt" --include="*.md" --include="*.json" --include="*.log" \
    -F "$marker" "$EVIDENCE_DIR" 2>/dev/null || true)
  if [ -n "$matches" ]; then
    if [ "$MODE" = "value-only" ]; then
      real_leaks=""
      while IFS= read -r f; do
        case "$f" in
          *"$SELF_REFERENTIAL_FILES"*) continue ;;
        esac
        leaked_lines=$(grep -n -F "$marker" "$f" 2>/dev/null | grep -vE "never (appears|contains)|not in |grep.*SHOULD|Audit catches|descriptions mentioning|confirm" | head -5 || true)
        if [ -n "$leaked_lines" ]; then
          real_leaks="$real_leaks
$f"
        fi
      done <<< "$matches"
      if [ -n "$real_leaks" ]; then
        echo -e "${RED}FAIL: Seeded marker '$marker' leaked in (non-meta):${NC}"
        echo "$real_leaks" | while read -r f; do
          [ -z "$f" ] && continue
          echo -e "  ${RED}$f${NC}"
        done
        MARKER_HITS=$((MARKER_HITS + 1))
        EXIT_CODE=1
      else
        echo -e "${GREEN}PASS: '$marker' only in meta-references (descriptions), no actual leaks${NC}"
      fi
    else
      echo -e "${RED}FAIL: Seeded marker '$marker' found in:${NC}"
      echo "$matches" | while read -r f; do
        echo -e "  ${RED}$f${NC}"
        grep -n -F "$marker" "$f" 2>/dev/null | head -5 | while read -r line; do
          echo "    $line"
        done
      done
      MARKER_HITS=$((MARKER_HITS + 1))
      EXIT_CODE=1
    fi
  else
    echo -e "${GREEN}PASS: '$marker' not found in any evidence file${NC}"
  fi
done

echo ""
echo "--- Phase 2: Real key prefix patterns ---"
PREFIX_HITS=0
for pattern in "${KEY_PREFIXES[@]}"; do
  matches=$(grep -rl --include="*.txt" --include="*.md" --include="*.json" --include="*.log" \
    -E "$pattern" "$EVIDENCE_DIR" 2>/dev/null || true)
  if [ -n "$matches" ]; then
    echo -e "${RED}FAIL: Key pattern '$pattern' found in:${NC}"
    echo "$matches" | while read -r f; do
      echo -e "  ${RED}$f${NC}"
      grep -n -E "$pattern" "$f" 2>/dev/null | head -5 | while read -r line; do
        redacted=$(echo "$line" | sed -E "s/($pattern)/[REDACTED_KEY]/g")
        echo "    $redacted"
      done
    done
    PREFIX_HITS=$((PREFIX_HITS + 1))
    EXIT_CODE=1
  else
    echo -e "${GREEN}PASS: Pattern '$pattern' not found in any evidence file${NC}"
  fi
done

echo ""
echo "--- Phase 3: Evidence file integrity ---"

task_files=$(find "$EVIDENCE_DIR" -maxdepth 1 -name "task-*.txt" -type f 2>/dev/null || true)
if [ -n "$task_files" ]; then
  while IFS= read -r f; do
    [ -z "$f" ] && continue
    bname=$(basename "$f")
    has_command=$(grep -cE "command|run|executed|cmd" "$f" 2>/dev/null | tr -dc '0-9' | head -1)
    has_result=$(grep -cE "PASS|FAIL|result|outcome|status" "$f" 2>/dev/null | tr -dc '0-9' | head -1)
    has_command=${has_command:-0}
    has_result=${has_result:-0}
    
    if [ "$has_command" -eq 0 ] && [ "$has_result" -eq 0 ]; then
      echo -e "${YELLOW}WARN: $bname — missing command and result markers${NC}"
    elif [ "$has_command" -eq 0 ]; then
      echo -e "${YELLOW}WARN: $bname — missing command marker${NC}"
    elif [ "$has_result" -eq 0 ]; then
      echo -e "${YELLOW}WARN: $bname — missing result marker${NC}"
    else
      echo -e "${GREEN}PASS: $bname — has command and result markers${NC}"
    fi
  done <<< "$task_files"
else
  echo -e "${YELLOW}WARN: No task-*.txt files found in $EVIDENCE_DIR${NC}"
fi

echo ""
echo "============================================"
echo "  Audit Summary"
echo "============================================"
echo "Mode:                $MODE"
echo "Seeded marker hits:  $MARKER_HITS"
echo "Key prefix hits:     $PREFIX_HITS"
echo ""

if [ "$EXIT_CODE" -eq 0 ]; then
  echo -e "${GREEN}AUDIT PASSED — No secret leaks detected in evidence files${NC}"
else
  echo -e "${RED}AUDIT FAILED — Secret markers or key patterns found in evidence files${NC}"
fi

exit $EXIT_CODE
