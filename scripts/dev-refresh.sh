#!/bin/sh
# After editing a local clone: Claude Code reads a local marketplace's folder in place (next session
# or /reload-plugins), but Codex installs a copy, so re-add it to copy the edits in.
set -e
codex plugin add agent-pair-workflow@agent-pair-workflow
echo "Codex refreshed. Claude Code picks up edits at the next session start or /reload-plugins."
