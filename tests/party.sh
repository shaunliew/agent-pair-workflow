#!/bin/sh
# Party Board add-on: code parses, nothing personal, reminders stay quiet when they should,
# the installer writes where it says.
set -u
cd "$(dirname "$0")/.."
ROOT=$PWD; P=addons/party-board
fail() { echo "party: $*" >&2; exit 1; }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT

for f in $P/mods/party/*.js $P/mods/party/bin/quest.mjs; do node --check "$f" 2>/dev/null || fail "syntax: $f"; done
grep -n 'shaun-party' $P/mods/party/*.js && fail "hard-coded layout name"
grep -nw 'Shaun' $P/mods/party/*.js $P/mods/party/bin/* && fail "prose still names Shaun"
grep -n 'art/navigator.png").size' $P/mods/party/main.js && fail "navigator art drawn without checking it exists"

node -e '
const l = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const mods = []; (function walk(n){ if (n && typeof n === "object") { if (n.content && n.content.mod) mods.push(n.content.mod); (n.children||[]).forEach(walk); } })(l);
const bad = mods.filter(m => /^my-/.test(m) || m === "party-switch" || m === "party-tabs");
if (bad.length) { console.error("layout uses unshipped mods: " + bad); process.exit(1); }
if (!mods.includes("party")) { console.error("layout has no party block"); process.exit(1); }
const parts = []; (function walk(n){ if (n && typeof n === "object") { if (n.content && n.content.props && n.content.props.part) parts.push(n.content.props.part); (n.children||[]).forEach(walk); } })(l);
if (!parts.includes("viewswitch")) { console.error("layout has no board/terminals switch"); process.exit(1); }
' $P/layouts/party.json || fail "layout"

# The Navigator slot exists and setNavInFile can set and clear it on the shipped layout.
node --input-type=module -e '
import { readFileSync } from "node:fs";
const { setNavInFile } = await import(process.argv[1] + "/mods/party/model.js");
const text = readFileSync(process.argv[1] + "/layouts/party.json", "utf8");
const set = setNavInFile(text, "x7");
if (!set || !set.includes("\"terminal\": \"x7\"")) { console.error("cannot set the Navigator"); process.exit(1); }
const cleared = setNavInFile(set, null);
if (!cleared || !cleared.includes("navempty")) { console.error("cannot clear the Navigator"); process.exit(1); }
' "$ROOT/$P" || fail "Navigator slot"
grep -q 'viewswitch' $P/mods/party/main.js || fail "party mod has no viewswitch part"

# Reminder: silent without a Herdr terminal, silent in a helper terminal, silent without quest.
R=$P/mods/party/bin/quest-reminder.sh
out=$(echo '{}' | env -u HC_TERMINAL_ID sh $R stop) || fail "reminder exit (no terminal)"; [ -z "$out" ] || fail "reminder spoke without a terminal"
mkdir -p "$T/bin"; printf '#!/bin/sh\necho "{\\"parent\\":\\"x9\\"}"\n' > "$T/bin/hc"; printf '#!/bin/sh\n' > "$T/bin/quest"; chmod +x "$T/bin/"*
out=$(echo '{}' | HC_TERMINAL_ID=x1 PATH="$T/bin:$PATH" PARTY_BOARD_DIR="$T/board" sh $R stop) || fail "reminder exit (helper)"; [ -z "$out" ] || fail "reminder spoke in a helper terminal"
rm "$T/bin/quest"; printf '#!/bin/sh\necho "{}"\n' > "$T/bin/hc"; chmod +x "$T/bin/hc"
mkdir -p "$T/board/turns"; echo 1 > "$T/board/turns/x1"
out=$(echo '{}' | HC_TERMINAL_ID=x1 PATH="$T/bin:/usr/bin:/bin" PARTY_BOARD_DIR="$T/board" sh $R stop) || fail "reminder exit (no quest)"; [ -z "$out" ] || fail "reminder spoke without quest installed"

# Plugin wires both reminder events in both agents.
for h in hooks/hooks.json hooks/codex-hooks.json; do
  grep -q '"UserPromptSubmit"' $h && grep -q '"Stop"' $h && grep -q 'quest-reminder.sh' $h || fail "$h lacks the reminder hooks"
done

# Installer: dry run writes nothing; copy installs mod, layout, quest link.
H="$T/home"; mkdir -p "$H"
APPDIR="$H/.config/herdr-app"
# An inherited HERDR_APP_HOME must never be touched by the tests.
OUTSIDE="$T/outside-app"; mkdir -p "$OUTSIDE/mods/party"; echo sentinel > "$OUTSIDE/mods/party/main.js"
export HERDR_APP_HOME="$OUTSIDE"
inst() { HOME="$H" HERDR_APP_HOME="$APPDIR" sh $P/install.sh "$@"; }
inst --dry-run >/dev/null || fail "dry run failed"
[ -z "$(ls -A "$H")" ] || fail "dry run wrote files"
inst >/dev/null || fail "install failed"
[ -f "$H/.config/herdr-app/mods/party/main.js" ] || fail "mod not installed"
[ -f "$H/.config/herdr-app/layouts/party.json" ] || fail "layout not installed"
[ -L "$H/.local/bin/quest" ] || fail "quest not linked"
echo keep > "$H/.config/herdr-app/layouts/party.json"
inst >/dev/null; [ "$(cat "$H/.config/herdr-app/layouts/party.json")" = keep ] || fail "install overwrote an existing layout"
inst --link >/dev/null; [ -L "$H/.config/herdr-app/mods/party" ] || fail "--link did not link the mod"
[ "$(cat "$OUTSIDE/mods/party/main.js")" = sentinel ] || fail "test touched an inherited HERDR_APP_HOME"
# Existing files are backed up, never overwritten, even twice in the same second.
H2="$T/home2"; A2="$H2/.config/herdr-app"; mkdir -p "$H2/.local/bin" "$A2/mods/party"
echo mine > "$H2/.local/bin/quest"; echo old > "$A2/mods/party/main.js"
HOME="$H2" HERDR_APP_HOME="$A2" APW_STAMP=same sh $P/install.sh >/dev/null || fail "install over existing"
echo old2 > "$A2/mods/party/main.js.new"; rm -rf "$A2/mods/party"; mkdir -p "$A2/mods/party"; echo old2 > "$A2/mods/party/main.js"
HOME="$H2" HERDR_APP_HOME="$A2" APW_STAMP=same sh $P/install.sh >/dev/null || fail "second install over existing"
grep -rqx mine "$H2/.local/bin/" || fail "existing quest was lost"
grep -rlx old "$A2/mods-backup" | grep -q bak || fail "first mod backup lost"
ls "$A2/mods" | grep -q bak && fail "mod backup left inside mods/ (Herdr would load it)"
[ "$(ls "$A2/mods-backup" | wc -l)" -ge 2 ] || fail "two backups did not get two names"
grep -rlx old2 "$A2/mods-backup" | grep -q bak || fail "second mod backup lost"
exit 0
