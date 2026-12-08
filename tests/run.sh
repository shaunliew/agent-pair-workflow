#!/bin/sh
# Runs every tests/*.sh except itself; non-zero if any fails.
cd "$(dirname "$0")/.."
fail=0
for t in tests/*.sh; do
  [ "$t" = tests/run.sh ] && continue
  if sh "$t" > /tmp/apw-test.out 2>&1; then echo "ok   $t"; else echo "FAIL $t"; sed 's/^/     /' /tmp/apw-test.out; fail=1; fi
done
exit $fail
