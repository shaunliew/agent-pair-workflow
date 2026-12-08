#!/bin/sh
# The session-start hook: rules once, add-on sections only when installed, never fails.
set -u
cd "$(dirname "$0")/.."
ROOT=$PWD
fail() { echo "hooks: $*" >&2; exit 1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/home" "$T/bin"
# A PATH with the basics but no quest.
for c in sh cat head wc grep sed printf dirname tr; do ln -sf "$(command -v $c)" "$T/bin/$c"; done
run() { env -i HOME="$T/home" PATH="$T/bin" CLAUDE_PLUGIN_ROOT="$ROOT" "$@" sh "$ROOT/hooks/session-start.sh" claude; }
count() { printf '%s\n' "$1" | grep -c "$2"; }

# hook_bare_home
out=$(run) || fail "bare home: non-zero exit"
[ "$(count "$out" '<!-- agent-pair-workflow:rules')" = 1 ] || fail "bare home: rules marker not exactly once"
printf '%s' "$out" | grep -q 'agent-pair-workflow:party' && fail "bare home: party section printed"
printf '%s' "$out" | grep -q 'agent-pair-workflow:memory' && fail "bare home: memory section printed"

# hook_with_quest (needs HC_TERMINAL_ID and quest on PATH)
printf '#!/bin/sh\n' > "$T/bin/quest"; chmod +x "$T/bin/quest"
out=$(run HC_TERMINAL_ID=x1) || fail "quest: non-zero exit"
[ "$(count "$out" 'agent-pair-workflow:party')" = 1 ] || fail "quest: party section missing"
out=$(run) ; printf '%s' "$out" | grep -q 'agent-pair-workflow:party' && fail "quest without HC_TERMINAL_ID: party printed"
rm "$T/bin/quest"

# hook_with_memory, with caps
mkdir -p "$T/home/.agents/memory/inbox"
{ echo "# Prefs heading"; i=0; while [ $i -lt 500 ]; do echo "- line $i"; i=$((i+1)); done; } > "$T/home/.agents/memory/preferences.md"
echo "- [global] inbox pref" > "$T/home/.agents/memory/inbox/1-claude.md"
echo "- [global] not finished" > "$T/home/.agents/memory/inbox/2-claude.md.tmp"
out=$(run) || fail "memory: non-zero exit"
[ "$(count "$out" 'agent-pair-workflow:memory')" = 1 ] || fail "memory: policy section missing"
[ "$(count "$out" '# Prefs heading')" = 1 ] || fail "memory: preferences not printed once"
printf '%s' "$out" | grep -q -- '- line 198' || fail "memory: line 198 missing"
printf '%s' "$out" | grep -q -- '- line 199' && fail "memory: preferences not capped at 200 lines"
printf '%s' "$out" | grep -q '(truncated)' || fail "memory: no truncated note"
printf '%s' "$out" | grep -q 'inbox pref' || fail "memory: pending inbox missing"
printf '%s' "$out" | grep -q 'not finished' && fail "memory: .tmp inbox file printed"

# hook_broken: unreadable preferences still exits 0
chmod 000 "$T/home/.agents/memory/preferences.md"
run >/dev/null 2>&1 || fail "broken: non-zero exit"
chmod 644 "$T/home/.agents/memory/preferences.md"

# first-party text under 120 lines
lines=$(cat WORKFLOW.md addons/party-board/session.md addons/memory/session.md 2>/dev/null | wc -l)
[ "$lines" -lt 120 ] || fail "first-party injected text is $lines lines (limit 120)"
[ -f addons/party-board/session.md ] && [ -f addons/memory/session.md ] || fail "add-on session.md files missing"
exit 0
