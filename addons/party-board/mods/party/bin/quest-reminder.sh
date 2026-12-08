#!/bin/sh
# Party Board reminder for agent hooks (wired by the agent-pair-workflow plugin's hooks files).
#   quest-reminder.sh start   -> UserPromptSubmit hook: remember when this turn began
#   quest-reminder.sh stop    -> Stop hook: if no report was published since the turn began, ask the
#                                agent ONCE to run `quest publish` (or `quest clear`).
# Needs HC_TERMINAL_ID (set in every Herdr terminal) and quest; does nothing without them.
[ -n "$HC_TERMINAL_ID" ] || exit 0
command -v quest >/dev/null 2>&1 || exit 0
# Helpers (terminals with a parent) report to their lead instead; prompting them stalls Codex on approvals.
hc get "$HC_TERMINAL_ID" 2>/dev/null | grep -q '"parent":"' && exit 0
DIR="${PARTY_BOARD_DIR:-$HOME/.config/herdr-app/data/party-board}"
SAFE=$(printf %s "$HC_TERMINAL_ID" | tr '/' '_')
MARK="$DIR/turns/$SAFE"
input=$(cat)
case "$1" in
  start) mkdir -p "$DIR/turns" && date +%s > "$MARK"; exit 0 ;;
  stop)
    # Claude sets stop_hook_active when this hook already sent the agent back once: never loop.
    printf %s "$input" | grep -q '"stop_hook_active": *true' && exit 0
    [ -f "$MARK" ] || exit 0
    started=$(cat "$MARK")
    # At most one reminder per turn, even if the agent app doesn't send stop_hook_active (Codex).
    [ -f "$MARK.reminded" ] && [ "$(cat "$MARK.reminded")" = "$started" ] && exit 0
    newest=$(ls -t "$DIR/reports/$SAFE@"*.json 2>/dev/null | head -1)
    if [ -n "$newest" ] && [ "$(stat -f %m "$newest" 2>/dev/null || stat -c %Y "$newest")" -ge "$started" ]; then exit 0; fi
    printf %s "$started" > "$MARK.reminded"
    printf '%s\n' '{"decision":"block","reason":"Party Board: post your report before stopping. Run: echo '"'"'{\"summary\":\"<one line>\",\"cards\":[...],\"resolved\":[...]}'"'"' | quest publish   (cards: S = blocking the user, A = soon, ! = heads-up; repeat open cards each time). If nothing needs the user: quest clear"}'
    exit 0 ;;
esac
