#!/bin/sh
# SessionStart: print the workflow rules, then each installed add-on's section.
# Usage: session-start.sh <claude|codex>. Never fails the session.
ROOT=${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT:-$(dirname "$0")/..}}
MEM="$HOME/.agents/memory"
PREF_CAP=200
INBOX_CAP=50

capped() { # print stdin up to $1 lines, then "(truncated)" if there was more
  n=0
  while IFS= read -r line || [ -n "$line" ]; do
    n=$((n + 1))
    if [ "$n" -gt "$1" ]; then echo "(truncated)"; return 0; fi
    printf '%s\n' "$line"
  done
}

{
  cat "$ROOT/WORKFLOW.md"
  [ -n "${APW_DEBUG:-}" ] && echo "agent-pair-workflow root: $ROOT (${1:-?})"

  if [ -n "${HC_TERMINAL_ID:-}" ] && command -v quest >/dev/null 2>&1; then
    echo; cat "$ROOT/addons/party-board/session.md"
  fi

  if [ -f "$MEM/preferences.md" ]; then
    echo; cat "$ROOT/addons/memory/session.md"
    echo; capped "$PREF_CAP" < "$MEM/preferences.md"
    pending=$(cat "$MEM"/inbox/*.md 2>/dev/null | grep '^- ' | capped "$INBOX_CAP")
    if [ -n "$pending" ]; then
      printf '\n## Recently stated preferences (pending weekly merge)\n%s\n' "$pending"
    fi
  fi
} 2>/dev/null
exit 0
