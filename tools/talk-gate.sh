#!/usr/bin/env bash
# The talk gate: every test suite the talk depends on, in one command, the
# same for every agent and every push.
#
#   tools/talk-gate.sh
#
# 1. The ESM syntax check over every .js file git reports as changed (staged,
#    unstaged or untracked). `node --check` on a .js file here misses ESM
#    syntax errors (no "type": "module"), so each is copied to a .mjs first.
# 2. Every tools/*.test.mjs, found by pattern, so a new suite joins with no
#    edit here. The two tables below hold only the exceptions: suites that
#    need flags or arguments, and suites skipped on purpose (each with why).
#
# One line per suite. A suite fails on a non-zero exit, or on a line of its
# own output that says it failed (journey-sim.test.mjs prints FAIL lines and
# exits 0). The failed suites' last lines follow the table. Exits non-zero
# if anything failed. Plain bash 3 (macOS), no network, no browser.

cd "$(dirname "$0")/.." || exit 2
ROOT="$PWD"
SUITE_TIMEOUT=${SUITE_TIMEOUT:-300}   # seconds, per suite
LOGS="$(mktemp -d "${TMPDIR:-/tmp}/talk-gate.XXXXXX")"

# node flags a suite needs
flags_for() {
  case "$1" in
    journey-remote-snapshot.test.mjs|slide-pause-seek.test.mjs|slide-speed.test.mjs|show-media-order.test.mjs) echo "--experimental-vm-modules" ;;
    *) echo "" ;;
  esac
}
# arguments a suite takes after its file
args_for() {
  case "$1" in
    journey-sim.test.mjs) echo "$ROOT" ;;
    *) echo "" ;;
  esac
}
# suites left out on purpose, and why (empty: run it)
skip_for() {
  case "$1" in
    *) echo "" ;;
  esac
}

fails=0
failed=""
line() { printf '%-5s %-40s %s\n' "$1" "$2" "$3"; }

# runs a command with a time limit (macOS has no timeout(1))
limited() { perl -e 'alarm shift; exec @ARGV' "$SUITE_TIMEOUT" "$@"; }

echo "talk gate: $ROOT"

# ---- 1. ESM syntax check of changed .js files ----
changed=$(git status --porcelain --untracked-files=all 2>/dev/null | awk '{ p = substr($0, 4); sub(/.* -> /, "", p); print p }' | grep -E '\.(js|mjs)$' | sort -u)
nchk=0; bad=""
for f in $changed; do
  [ -f "$f" ] || continue
  nchk=$((nchk + 1))
  tmp="$LOGS/check/${f%.*}.mjs"
  mkdir -p "$(dirname "$tmp")"
  cp "$f" "$tmp"
  if ! node --check "$tmp" > "$LOGS/check.log" 2>&1; then
    bad="$bad $f"
    { echo "== $f"; cat "$LOGS/check.log"; } >> "$LOGS/syntax.log"
  fi
done
if [ -n "$bad" ]; then
  line FAIL "esm syntax ($nchk changed files)" "$bad"
  fails=$((fails + 1)); failed="$failed syntax"
else
  line PASS "esm syntax ($nchk changed files)" ""
fi

# ---- 2. the suites ----
for path in tools/*.test.mjs; do
  name=$(basename "$path")
  why=$(skip_for "$name")
  if [ -n "$why" ]; then line SKIP "$name" "$why"; continue; fi
  log="$LOGS/$name.log"
  start=$(date +%s)
  # shellcheck disable=SC2046
  limited node $(flags_for "$name") "$path" $(args_for "$name") > "$log" 2>&1
  rc=$?
  secs=$(( $(date +%s) - start ))
  if [ $rc -eq 0 ] && grep -Eq '^(FAIL|not ok)\b|\b[1-9][0-9]* (FAILED|failed)$' "$log"; then rc=1; fi
  if [ $rc -eq 0 ]; then
    line PASS "$name" "${secs}s"
  else
    [ $rc -ge 128 ] && note="exit $rc (killed after ${SUITE_TIMEOUT}s?)" || note="exit $rc"
    line FAIL "$name" "${secs}s, $note"
    fails=$((fails + 1)); failed="$failed $name"
  fi
done

if [ $fails -gt 0 ]; then
  echo
  for name in $failed; do
    if [ "$name" = syntax ]; then echo "---- esm syntax"; cat "$LOGS/syntax.log"; continue; fi
    echo "---- $name (last lines; full log $LOGS/$name.log)"
    grep -Ev 'MODULE_TYPELESS_PACKAGE_JSON|Reparsing as ES module|"type": "module"|--trace-warnings|localstorage-file' "$LOGS/$name.log" | tail -15
  done
  echo
  echo "talk gate: $fails failed"
  exit 1
fi
rm -rf "$LOGS"
echo "talk gate: all passed"
