#!/bin/sh
# Install shared memory: ~/.agents/memory with preferences.md, inbox/ and the weekly distiller.
# The agent-pair-workflow plugin loads the preferences into every session once this exists.
# Usage: install.sh [--dry-run] [--link] [--no-schedule]
#   --link         symlink the distiller code to this folder (to run from a clone you edit)
#   --no-schedule  skip the weekly job
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
MEM=$HOME/.agents/memory
LABEL=dev.agent-pair-workflow.pref-distiller
DRY=0; LINK=0; SCHED=1
for a in "$@"; do case "$a" in --dry-run) DRY=1 ;; --link) LINK=1 ;; --no-schedule) SCHED=0 ;;
  *) echo "usage: install.sh [--dry-run] [--link] [--no-schedule]" >&2; exit 2 ;; esac; done
command -v python3 >/dev/null 2>&1 || { echo "install.sh: python3 is required" >&2; exit 1; }
command -v git >/dev/null 2>&1 || { echo "install.sh: git is required" >&2; exit 1; }
do_() { if [ $DRY = 1 ]; then echo "would: $*"; else "$@"; fi; }
stamp=${APW_STAMP:-$(date +%Y%m%d-%H%M%S)}
# Move an existing file, folder or link aside; never overwrite an earlier backup.
backup() {
  _bk="$1.bak-$stamp"; _n=1
  while [ -e "$_bk" ] || [ -L "$_bk" ]; do _bk="$1.bak-$stamp-$_n"; _n=$((_n + 1)); done
  do_ mv "$1" "$_bk"
}

do_ mkdir -p "$MEM/inbox" "$MEM/distill/logs"
fresh_pref=0
if [ ! -e "$MEM/preferences.md" ]; then do_ cp "$HERE/preferences.template.md" "$MEM/preferences.md"; fresh_pref=1; fi

if [ $DRY = 1 ]; then echo "would: make $MEM a git repo and commit preferences.md if it is not one"
elif [ ! -d "$MEM/.git" ]; then
  git -C "$MEM" init -q
  git config --global user.email >/dev/null 2>&1 || {
    git -C "$MEM" config user.name agent-pair-workflow; git -C "$MEM" config user.email noreply@localhost; }
  for rule in distill/logs/ distill/.lock inbox/; do   # add ours, keep any existing rules
    grep -qxF "$rule" "$MEM/.gitignore" 2>/dev/null || echo "$rule" >> "$MEM/.gitignore"
  done
  git -C "$MEM" add preferences.md .gitignore
  git -C "$MEM" -c commit.gpgsign=false commit -q -m "memory: first snapshot"
elif [ $fresh_pref = 1 ]; then
  git -C "$MEM" add preferences.md && git -C "$MEM" -c commit.gpgsign=false commit -q -m "memory: add preferences.md" -- preferences.md
fi

for f in distill.py prompt.md schema.json test_distill.py; do
  dst="$MEM/distill/$f"
  if [ -L "$dst" ] && [ "$(readlink "$dst")" = "$HERE/distill/$f" ]; then continue; fi
  if [ -e "$dst" ] || [ -L "$dst" ]; then backup "$dst"; fi
  if [ $LINK = 1 ]; then do_ ln -s "$HERE/distill/$f" "$dst"; else do_ cp "$HERE/distill/$f" "$dst"; fi
done

if [ $SCHED = 1 ]; then
  if [ "$(uname)" = Darwin ]; then
    plist=$HOME/Library/LaunchAgents/$LABEL.plist
    py=$(command -v python3)
    if [ $DRY = 1 ]; then echo "would: write $plist and load it with launchctl"
    else
      mkdir -p "$HOME/Library/LaunchAgents"
      new=$(sed -e "s|__PYTHON__|$py|" -e "s|__HOME__|$HOME|g" -e "s|__PATH__|$PATH|" "$HERE/launchd/pref-distiller.plist.template")
      if [ -e "$plist" ] && [ "$(cat "$plist")" != "$new" ]; then launchctl unload "$plist" 2>/dev/null || true; backup "$plist"; fi
      printf '%s\n' "$new" > "$plist"
      launchctl unload "$plist" 2>/dev/null || true
      launchctl load "$plist"
    fi
    echo "Weekly run: Sundays 10:00 ($LABEL). If you had another distiller job, unload it."
  else
    echo "Schedule it weekly yourself, e.g. cron: 0 10 * * 0 python3 -I $MEM/distill/distill.py"
  fi
fi
echo "Shared memory installed at $MEM. The distiller calls the claude CLI once a week (it uses your plan)."
