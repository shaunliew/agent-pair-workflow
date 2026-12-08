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
if [ -n "$hits" ]; then printf 'privacy: private strings found\n%s\n' "$hits" >&2; exit 1; fi
exit 0
