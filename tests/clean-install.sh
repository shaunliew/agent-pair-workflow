#!/bin/sh
# Installs the plugin into throwaway Claude Code and Codex homes from this clone and checks the
# hook prints the rules from the installed copy. Never touches the real agent configuration.
set -u
cd "$(dirname "$0")/.."
REPO=$PWD
fail() { echo "clean-install: $*" >&2; exit 1; }
command -v claude >/dev/null 2>&1 && command -v codex >/dev/null 2>&1 || { echo "clean-install: skipped (needs claude and codex)"; exit 0; }
REAL_HOME=$HOME
sums() { for f in "$REAL_HOME/.claude/settings.json" "$REAL_HOME/.codex/config.toml" "$REAL_HOME/.codex/hooks.json"; do
  [ -f "$f" ] && shasum -a 256 "$f"; done; }
before=$(sums)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/home" "$T/claude" "$T/codex" "$T/work"
(
  unset CODEX_HOME CLAUDE_CONFIG_DIR CLAUDE_PLUGIN_ROOT PLUGIN_ROOT
  export HOME="$T/home" CLAUDE_CONFIG_DIR="$T/claude" CODEX_HOME="$T/codex"
  cd "$T/work"
  claude plugin marketplace add "$REPO" >/dev/null 2>&1 || fail "claude marketplace add"
  claude plugin install agent-pair-workflow@agent-pair-workflow >/dev/null 2>&1 || fail "claude install"
  claude plugin list 2>/dev/null | grep -q 'agent-pair-workflow' || fail "claude does not list the plugin"
  codex plugin marketplace add "$REPO" >/dev/null 2>&1 || fail "codex marketplace add"
  root=$(codex plugin add agent-pair-workflow@agent-pair-workflow 2>&1 | sed -n 's/^Installed plugin root: //p')
  [ -n "$root" ] && [ -f "$root/hooks/session-start.sh" ] || fail "codex install root"
  n=$(CLAUDE_PLUGIN_ROOT="$root" sh "$root/hooks/session-start.sh" codex | grep -c '<!-- agent-pair-workflow:rules')
  [ "$n" = 1 ] || fail "codex copy: rules marker printed $n times"
  n=$(CLAUDE_PLUGIN_ROOT="$REPO" sh "$REPO/hooks/session-start.sh" claude | grep -c '<!-- agent-pair-workflow:rules')
  [ "$n" = 1 ] || fail "claude (in place): rules marker printed $n times"
) || exit 1
[ "$before" = "$(sums)" ] || fail "real agent configuration changed"
exit 0
