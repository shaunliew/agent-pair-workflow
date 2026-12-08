#!/bin/sh
# Every skill has name + description frontmatter, and its references exist.
set -u
cd "$(dirname "$0")/.."
ls skills/*/SKILL.md >/dev/null 2>&1 || { echo "skills: none found" >&2; exit 1; }
for f in skills/*/SKILL.md; do
  head -1 "$f" | grep -qx -- '---' || { echo "skills: $f has no frontmatter" >&2; exit 1; }
  sed -n '2,/^---$/p' "$f" | grep -q '^name: ' || { echo "skills: $f has no name" >&2; exit 1; }
  sed -n '2,/^---$/p' "$f" | grep -q '^description: Use when' || { echo "skills: $f description must start 'Use when'" >&2; exit 1; }
  for ref in $(grep -o 'references/[a-z-]*\.md' "$f" | sort -u); do
    [ -f "$(dirname "$f")/$ref" ] || { echo "skills: $f points at missing $ref" >&2; exit 1; }
  done
done
