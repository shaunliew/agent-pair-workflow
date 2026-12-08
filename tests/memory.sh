#!/bin/sh
# Shared memory add-on: unit tests, installer, and a full stubbed distiller run on a fresh install.
set -u
cd "$(dirname "$0")/.."
ROOT=$PWD; M=addons/memory
fail() { echo "memory: $*" >&2; exit 1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin"
# launchctl and osascript stubs: record calls, never touch the real user session.
printf '#!/bin/sh\necho "$@" >> "%s/launchctl.log"\n' "$T" > "$T/bin/launchctl"
printf '#!/bin/sh\necho "$@" >> "%s/osascript.log"\n' "$T" > "$T/bin/osascript"
chmod +x "$T/bin/"*

python3 -I $M/distill/test_distill.py >"$T/unit.log" 2>&1 || { cat "$T/unit.log" >&2; fail "unit tests"; }

H="$T/home"; mkdir -p "$H"
gitid() { GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t "$@"; }
HOME="$H" PATH="$T/bin:$PATH" sh $M/install.sh --dry-run >/dev/null || fail "dry run failed"
[ -z "$(ls -A "$H")" ] || fail "dry run wrote files"

HOME="$H" PATH="$T/bin:$PATH" GIT_CONFIG_GLOBAL=/dev/null sh $M/install.sh >/dev/null || fail "install failed"
MEM="$H/.agents/memory"
[ -f "$MEM/preferences.md" ] && [ -d "$MEM/inbox" ] && [ -f "$MEM/distill/distill.py" ] || fail "tree not created"
git -C "$MEM" ls-files --error-unmatch preferences.md >/dev/null 2>&1 || fail "preferences.md not committed"
grep -q 'distiller:begin' "$MEM/preferences.md" || fail "template has no managed section"
grep -q 'pref-distiller' "$T/launchctl.log" 2>/dev/null || [ "$(uname)" != Darwin ] || fail "launchd job not loaded on macOS"

# Existing .gitignore, plist and distiller files survive, even with a repeated timestamp.
H3="$T/home3"; M3="$H3/.agents/memory"; mkdir -p "$M3/distill" "$H3/Library/LaunchAgents"
echo "my-rule" > "$M3/.gitignore"; echo old > "$M3/distill/distill.py"
echo "<plist>mine</plist>" > "$H3/Library/LaunchAgents/dev.agent-pair-workflow.pref-distiller.plist"
gitid env HOME="$H3" PATH="$T/bin:$PATH" APW_STAMP=same sh $M/install.sh >/dev/null || fail "install over existing"
echo old2 > "$M3/distill/distill.py.tmp"; rm "$M3/distill/distill.py"; mv "$M3/distill/distill.py.tmp" "$M3/distill/distill.py"
gitid env HOME="$H3" PATH="$T/bin:$PATH" APW_STAMP=same sh $M/install.sh >/dev/null || fail "second install"
grep -qx my-rule "$M3/.gitignore" || fail "existing .gitignore lost its rules"
grep -rlx old "$M3/distill" | grep -q bak || fail "first distiller backup lost"
grep -rlx old2 "$M3/distill" | grep -q bak || fail "second distiller backup lost"
if [ "$(uname)" = Darwin ]; then
  ls "$H3/Library/LaunchAgents" | grep -q 'plist.bak' || fail "existing plist not backed up"
else
  grep -qx '<plist>mine</plist>' "$H3/Library/LaunchAgents/dev.agent-pair-workflow.pref-distiller.plist" || fail "plist changed off macOS"
fi

echo "# mine" > "$T/keep.md"; cp "$T/keep.md" "$MEM/preferences.md"
HOME="$H" PATH="$T/bin:$PATH" sh $M/install.sh --no-schedule >/dev/null || fail "re-install failed"
cmp -s "$T/keep.md" "$MEM/preferences.md" || fail "re-install changed an existing preferences.md"
git -C "$MEM" checkout -q preferences.md

# fresh_distill_e2e: one inbox entry, a stub model that adds it.
echo "- [global] Prefer small pull requests" > "$MEM/inbox/20260101-000000-claude.md"
touch -t 202601010000 "$MEM/inbox/20260101-000000-claude.md"
cat > "$T/bin/fake-claude" <<'PY'
#!/usr/bin/env python3
import json, re, sys
prompt = sys.stdin.read()
ids = re.findall(r"^\[(I:[^\]]+)\] (.*)$", prompt, re.M)
iid, text = ids[0]
out = {"summary": "Added one line.", "changes": [{"op": "add", "line": "Prefer small pull requests", "scope": "global", "basis": "inbox", "evidence": [{"id": iid, "quote": text}]}]}
print(json.dumps({"subtype": "success", "structured_output": out}))
PY
chmod +x "$T/bin/fake-claude"
for notifier in with without; do
  [ $notifier = without ] && { rm -f "$T/bin/osascript"; echo "- [global] Keep functions short and focused" > "$MEM/inbox/20260101-000001-codex.md"; touch -t 202601010000 "$MEM/inbox/20260101-000001-codex.md";
    sed -i.bak 's/Prefer small pull requests/Keep functions short and focused/' "$T/bin/fake-claude"; }
  before=$(git -C "$MEM" rev-list --count HEAD)
  gitid env HOME="$H" PATH="$T/bin:/usr/bin:/bin" APW_CLAUDE_BIN="$T/bin/fake-claude" python3 -I "$MEM/distill/distill.py" >"$T/run.log" 2>&1 \
    || { cat "$T/run.log" "$MEM/distill/logs/distill.log" >&2; fail "distill run failed ($notifier osascript)"; }
  [ "$(git -C "$MEM" rev-list --count HEAD)" -gt "$before" ] || { cat "$T/run.log" "$MEM/distill/logs/distill.log" "$MEM/distill/review.md" >&2; ls -la "$MEM/inbox" >&2; fail "no commit ($notifier osascript)"; }
  [ "$(git -C "$MEM" show --name-only --format= HEAD)" = preferences.md ] || fail "commit touched more than preferences.md"
done
grep -q 'Prefer small pull requests' "$MEM/preferences.md" && grep -q 'Keep functions short and focused' "$MEM/preferences.md" || fail "lines not merged"
[ -z "$(ls "$MEM/inbox")" ] || fail "inbox entries not consumed"

# missing claude: clear error, non-zero
echo "- [global] x" > "$MEM/inbox/20260101-000002-claude.md"; touch -t 202601010000 "$MEM/inbox/20260101-000002-claude.md"
env HOME="$H" PATH="/usr/bin:/bin" APW_CLAUDE_BIN="$T/none" python3 -I "$MEM/distill/distill.py" --dry-run >"$T/miss.log" 2>&1 && fail "ran without claude"
grep -qi 'claude' "$T/miss.log" || fail "no clear message when claude is missing"
exit 0
