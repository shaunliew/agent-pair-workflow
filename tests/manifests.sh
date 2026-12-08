#!/bin/sh
# Every JSON file parses; the Claude plugin validates when the CLI is present.
set -e
cd "$(dirname "$0")/.."
git ls-files -co --exclude-standard -- '*.json' | while IFS= read -r f; do
  node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "$f" || { echo "bad JSON: $f" >&2; exit 1; }
done
if command -v claude >/dev/null 2>&1; then claude plugin validate . ; fi
