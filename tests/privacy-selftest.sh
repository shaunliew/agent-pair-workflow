#!/bin/sh
# The scanner must catch the known-bad fixture.
cd "$(dirname "$0")/.."
if sh tests/privacy.sh tests/fixtures/privacy-bad.txt 2>/dev/null; then echo "privacy-selftest: scanner missed the bad fixture" >&2; exit 1; fi
