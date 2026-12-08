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
stamp=${APW_STAMP:-$(date +%Y%m%d-%H%M%S)}
# Move an existing file, folder or link aside; never overwrite an earlier backup.
backup() {   # backup PATH [DEST_BASE]: DEST_BASE defaults to PATH
  _bk="${2:-$1}.bak-$stamp"; _n=1
  while [ -e "$_bk" ] || [ -L "$_bk" ]; do _bk="${2:-$1}.bak-$stamp-$_n"; _n=$((_n + 1)); done
  do_ mv "$1" "$_bk"
}

MOD="$APP/mods/party"
if [ -e "$MOD" ] || [ -L "$MOD" ]; then
  if [ -L "$MOD" ] && [ "$(readlink "$MOD")" = "$HERE/mods/party" ]; then :
  else   # back up outside mods/, or Herdr would load the copy as a second mod
    do_ mkdir -p "$APP/mods-backup"
    backup "$MOD" "$APP/mods-backup/party"
  fi
fi
if [ ! -L "$MOD" ] || [ $DRY = 1 ]; then
  do_ mkdir -p "$APP/mods"
  if [ $LINK = 1 ]; then do_ ln -s "$HERE/mods/party" "$MOD"; else do_ cp -R "$HERE/mods/party" "$MOD"; fi
fi

if [ -e "$APP/layouts/party.json" ]; then echo "kept your existing layouts/party.json"
else do_ mkdir -p "$APP/layouts"; do_ cp "$HERE/layouts/party.json" "$APP/layouts/party.json"; fi

do_ mkdir -p "$BIN"
if [ -e "$BIN/quest" ] || [ -L "$BIN/quest" ]; then
  [ -L "$BIN/quest" ] && [ "$(readlink "$BIN/quest")" = "$MOD/bin/quest.mjs" ] || backup "$BIN/quest"
fi
[ -L "$BIN/quest" ] || do_ ln -s "$MOD/bin/quest.mjs" "$BIN/quest"
do_ chmod +x "$HERE/mods/party/bin/quest.mjs"

echo "Party Board installed. In the Herdr app, switch to the \"party\" layout."
case ":$PATH:" in *":$BIN:"*) ;; *) echo "Add $BIN to your PATH so agents can run quest." ;; esac
