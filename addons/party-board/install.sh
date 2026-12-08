#!/bin/sh
# Install the Party Board into the Herdr app: the `party` mod, the Party layout (only if you have
# none) and the `quest` command. The agent hooks come with the agent-pair-workflow plugin.
# Usage: install.sh [--dry-run] [--link]
#   --link  symlink the mod to this folder instead of copying (to run from a clone you edit)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
APP=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
BIN=$HOME/.local/bin
DRY=0; LINK=0
for a in "$@"; do case "$a" in --dry-run) DRY=1 ;; --link) LINK=1 ;; *) echo "usage: install.sh [--dry-run] [--link]" >&2; exit 2 ;; esac; done
command -v node >/dev/null 2>&1 || { echo "install.sh: Node.js is required for quest" >&2; exit 1; }

do_() { if [ $DRY = 1 ]; then echo "would: $*"; else "$@"; fi; }
stamp=$(date +%Y%m%d-%H%M%S)

MOD="$APP/mods/party"
if [ -e "$MOD" ] || [ -L "$MOD" ]; then
  if [ -L "$MOD" ] && [ "$(readlink "$MOD")" = "$HERE/mods/party" ]; then :
  else do_ mv "$MOD" "$MOD.bak-$stamp"; fi
fi
if [ ! -L "$MOD" ] || [ $DRY = 1 ]; then
  do_ mkdir -p "$APP/mods"
  if [ $LINK = 1 ]; then do_ ln -s "$HERE/mods/party" "$MOD"; else do_ cp -R "$HERE/mods/party" "$MOD"; fi
fi

if [ -e "$APP/layouts/party.json" ]; then echo "kept your existing layouts/party.json"
else do_ mkdir -p "$APP/layouts"; do_ cp "$HERE/layouts/party.json" "$APP/layouts/party.json"; fi

do_ mkdir -p "$BIN"
do_ ln -sf "$MOD/bin/quest.mjs" "$BIN/quest"
do_ chmod +x "$HERE/mods/party/bin/quest.mjs"

echo "Party Board installed. In the Herdr app, switch to the \"party\" layout."
case ":$PATH:" in *":$BIN:"*) ;; *) echo "Add $BIN to your PATH so agents can run quest." ;; esac
