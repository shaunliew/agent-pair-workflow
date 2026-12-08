#!/bin/sh
# Fails if a tracked or new file holds a private string (tests/privacy-patterns.txt).
# Usage: tests/privacy.sh            scan the repo
#        tests/privacy.sh FILE...    scan only these files (self-test)
set -u
cd "$(dirname "$0")/.."
PATTERNS=tests/privacy-patterns.txt
if [ $# -gt 0 ]; then files=$(printf '%s\n' "$@")
else
  files=$(git ls-files -co --exclude-standard | grep -vxF -e "$PATTERNS" -e tests/fixtures/privacy-bad.txt)
fi
hits=$(printf '%s\n' "$files" | while IFS= read -r f; do [ -f "$f" ] && grep -nHE -f "$PATTERNS" -- "$f"; done)
if [ $# -eq 0 ] && git rev-parse -q --verify HEAD >/dev/null; then
  # Commit metadata is published too: only the public name and a GitHub noreply address.
  bad=$(git log --format='%an <%ae>%n%cn <%ce>' | sort -u | grep -vxE 'Shaun Liew <[0-9]+\+shaunliew@users\.noreply\.github\.com>')
  [ -n "$bad" ] && hits="$hits
commit identity not allowed: $bad"
  # Earlier versions of every file are published with the history.
  old=$(git log -p --format= -- . ':(exclude)tests/privacy-patterns.txt' ':(exclude)tests/fixtures/privacy-bad.txt' | grep '^[-+]' | grep -nE -f "$PATTERNS" | head -5)
  [ -n "$old" ] && hits="$hits
in history: $old"
fi
if [ -n "$hits" ]; then printf 'privacy: private strings found\n%s\n' "$hits" >&2; exit 1; fi
exit 0
