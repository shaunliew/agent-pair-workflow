"""Weekly preference distiller for ~/.agents/memory/preferences.md.

Reads the user's own messages from recent Claude Code and Codex transcripts plus
the agent inbox, asks a tool-less Claude for evidence-backed changes, validates
them, and applies them only inside the managed "Learned" section. The runner is
the only writer of preferences.md. Agents record stated preferences as one new
file per entry in inbox/, so nothing races; an entry is deleted only once merged.

Usage: python3 -I distill.py [--dry-run] [--days N]
"""

from __future__ import annotations

import argparse
import datetime as dt
import fcntl
import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys

HOME = os.path.expanduser("~")
MEM = os.path.join(HOME, ".agents", "memory")
PREFS = os.path.join(MEM, "preferences.md")
INBOX_DIR = os.path.join(MEM, "inbox")
DISTILL = os.path.join(MEM, "distill")
LOGS = os.path.join(DISTILL, "logs")
REVIEW = os.path.join(DISTILL, "review.md")
LOCK = os.path.join(DISTILL, ".lock")
def find_claude() -> str | None:
    """$APW_CLAUDE_BIN, else `claude` on PATH, else ~/.local/bin/claude."""
    for cand in (os.environ.get("APW_CLAUDE_BIN"), shutil.which("claude"), os.path.join(HOME, ".local", "bin", "claude")):
        if cand and os.path.isfile(cand) and os.access(cand, os.X_OK):
            return cand
    return None

BEGIN, END = "<!-- distiller:begin -->", "<!-- distiller:end -->"

MSG_MAX, DIGEST_MAX, TAIL_MAX = 1200, 80_000, 300
MAX_CHANGES, SECTION_MAX_LINES, SECTION_MAX_CHARS, FILE_MAX_CHARS, LINE_MAX = 6, 40, 4000, 9000, 200
CLAUDE_TIMEOUT_S = 600
INBOX_SETTLE_S = 120

SECRET_PATTERNS = [
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|\Z)", re.S),
    re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}"),
    re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}"),
    re.compile(r"\b(?:sk|rk|pk)-[A-Za-z0-9_-]{16,}"),
    re.compile(r"\bhch-[A-Za-z0-9_-]{8,}"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"\bxox[abpr]-[A-Za-z0-9-]{10,}"),
    re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._~+/=-]{12,}"),
    re.compile(r"(?i)\b(password|passwd|token|secret|api[_-]?key)\s*[:=]\s*\S+"),
]
# Heuristic only: lines touching agent authority go to manual review, never into the file.
AUTHORITY = re.compile(
    r"(?i)(permission|approv|\bhooks?\b|settings|install|\brun\b|execut|command|credential|secret|"
    r"token|password|api.?key|network|https?://|curl|wget|\bskills?\b|plugin|\bmcp\b|reviewer|"
    r"disable|bypass|sudo|\brm\b|delete|\btrust|skip|\btests?\b|lint|verif|\bchecks?\b|review|\bci\b|"
    r"commit|push|merge|deploy|force|ignore|without asking|auto.?approve)"
)
STOPWORDS = {"always", "never", "from", "prefer", "please", "should", "would", "with", "that", "this", "your",
             "when", "them", "they", "into", "about", "just", "then", "than", "more", "less", "keep", "make"}
EXPLICIT = re.compile(
    r"(?i)(from now on|going forward|in future|always|never|i prefer|i'd prefer|prefer|i like|"
    r"i don't like|i hate|stop |don't|do not|dont|i want you to|please (?:always|never|don't))"
)
CLAUDE_STRIP = re.compile(
    r"<(system-reminder|command-[a-z-]+|local-command-[a-z-]+|bash-[a-z-]+)>.*?</\1>"
    r"|<pasted_content[^>]*>.*?</pasted_content[^>]*>", re.S
)
CODEX_NOISE = (
    ">>>", "Assess the exact planned action", "Retained source order", "Host notice:", "The following is the Codex",
    "<environment_context>", "# AGENTS.md", "The active permission", "Reviewed Codex session",
    "The Codex agent has reque", "<user_instructions>", "# Files mentioned by the user",
)
SKIP_CODEX_ORIGINATORS = {"codex_exec", "Claude Code"}
# A typed Codex user turn follows its turn_context record; tool output and subagent history don't.
TYPED_TURN_PRECEDERS = {("turn_context", None), ("event_msg", "token_count")}


def redact(text: str) -> str:
    for pat in SECRET_PATTERNS:
        text = pat.sub("[REDACTED]", text)
    return text


def excerpt(text: str, limit: int, tail: bool = False) -> str:
    """Redact the full text first, then cut, so a truncated secret can't slip past the patterns."""
    clean = redact(text)
    return clean[-limit:] if tail else clean[:limit]


def _content_words(text: str) -> set[str]:
    return {w[:5] for w in re.findall(r"[a-z]{4,}", text.lower()) if w not in STOPWORDS}


def norm(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().lower()


def _parse_ts(value: str | None) -> dt.datetime | None:
    if not value:
        return None
    try:
        return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def _text_items(content, kinds: tuple[str, ...]) -> str:
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return ""
    return "\n".join(c.get("text", "") for c in content if isinstance(c, dict) and c.get("type") in kinds)


def _project(cwd: str | None) -> str:
    return os.path.basename(cwd.rstrip("/")) if cwd else "?"


def extract_claude(cutoff: dt.datetime, stats: dict) -> list[dict]:
    msgs, seen = [], set()
    for path in glob.glob(os.path.join(HOME, ".claude", "projects", "*", "*.jsonl")):
        if os.path.getmtime(path) < cutoff.timestamp():
            continue
        last_assistant = ""
        with open(path, errors="replace") as fh:
            for raw in fh:
                try:
                    rec = json.loads(raw)
                except json.JSONDecodeError:
                    continue
                if rec.get("type") == "assistant":
                    last_assistant = _text_items(rec.get("message", {}).get("content"), ("text",)) or last_assistant
                    continue
                if rec.get("type") != "user":
                    continue
                if rec.get("entrypoint") == "sdk-cli" or rec.get("isSidechain") or rec.get("isMeta") \
                        or rec.get("isCompactSummary") or "toolUseResult" in rec:
                    stats["dropped"] += 1
                    continue
                ts = _parse_ts(rec.get("timestamp"))
                uid = rec.get("uuid")
                if ts is None or ts < cutoff or uid in seen:
                    continue
                text = CLAUDE_STRIP.sub("", _text_items(rec.get("message", {}).get("content"), ("text",))).strip()
                if not text:
                    stats["dropped"] += 1
                    continue
                seen.add(uid)
                msgs.append({
                    "id": f"C:{rec.get('sessionId', '?')[:8]}:{uid[:8]}", "session": f"C:{rec.get('sessionId')}",
                    "ts": ts, "project": _project(rec.get("cwd")), "text": redact(text),
                    "context": excerpt(last_assistant, TAIL_MAX, tail=True),
                })
    return msgs


def extract_codex(cutoff: dt.datetime, stats: dict) -> list[dict]:
    msgs, seen = [], set()
    for path in glob.glob(os.path.join(HOME, ".codex", "sessions", "**", "*.jsonl"), recursive=True):
        if os.path.getmtime(path) < cutoff.timestamp():
            continue
        meta, last_assistant, short, prev = {}, "", os.path.basename(path)[-14:-6], None
        with open(path, errors="replace") as fh:
            for lineno, raw in enumerate(fh):
                try:
                    rec = json.loads(raw)
                except json.JSONDecodeError:
                    continue
                payload = rec.get("payload") or {}
                kind = (rec.get("type"), payload.get("type"))
                is_user = kind == ("response_item", "message") and payload.get("role") == "user"
                prev_kind, prev = prev, (prev if is_user else kind)
                if rec.get("type") == "session_meta":
                    meta = payload
                    if meta.get("originator") in SKIP_CODEX_ORIGINATORS:
                        stats["dropped_sessions"] += 1
                        break
                    continue
                if rec.get("type") != "response_item" or payload.get("type") != "message":
                    continue
                if payload.get("role") == "assistant":
                    last_assistant = _text_items(payload.get("content"), ("output_text",)) or last_assistant
                    continue
                if payload.get("role") != "user":
                    continue
                if prev_kind not in TYPED_TURN_PRECEDERS:  # tool output, subagent history, injected context
                    stats["dropped"] += 1
                    continue
                ts = _parse_ts(rec.get("timestamp"))
                if ts is None or ts < cutoff:
                    continue
                for item_text in (_text_items([c], ("input_text",)) for c in payload.get("content") or []):
                    text = item_text.strip()
                    if not text or text.startswith(CODEX_NOISE) or text.startswith(("<", "{")) \
                            or re.match(r"\[\d+\] ", text):
                        stats["dropped"] += 1
                        continue
                    key = (norm(text)[:200], ts.isoformat()[:16])
                    if key in seen:  # forks and resumes copy history
                        continue
                    seen.add(key)
                    msgs.append({
                        "id": f"X:{short}:{rec.get('ordinal', lineno)}", "session": f"X:{meta.get('id', path)}",
                        "ts": ts, "project": _project(meta.get("cwd")), "text": redact(text),
                        "context": excerpt(last_assistant, TAIL_MAX, tail=True),
                    })
    return msgs


def read_inbox(inbox_dir: str = INBOX_DIR) -> list[dict]:
    """One entry per *.md file. Writers publish by renaming a finished *.tmp, so a *.md is complete."""
    entries, now = [], dt.datetime.now().timestamp()
    for path in sorted(glob.glob(os.path.join(inbox_dir, "*.md"))):
        if now - os.path.getmtime(path) < INBOX_SETTLE_S:  # may still be mid-write; next run takes it
            continue
        with open(path, "rb") as fh:
            raw = fh.read()
        text = " ".join(raw.decode(errors="replace").split()).removeprefix("- ")[:LINE_MAX * 2]
        if text:
            stem = os.path.basename(path)[:-3]
            entries.append({"id": f"I:{stem}", "session": f"I:{stem}", "text": redact(text),
                            "project": "inbox", "path": path, "sha": hashlib.sha256(raw).hexdigest()})
    return entries


def _same_pref(stored: str, line: str, scope: str) -> bool:
    """Same text and same scope: a project-only line never stands in for a global one."""
    m = re.match(r"^\[(project:[^\]]+)\] ", stored)
    stored_scope = m.group(1) if m else "global"
    body = re.sub(r" \(\d{4}-\d{2}-\d{2}\)$", "", stored[m.end():] if m else stored)
    return stored_scope == scope and norm(body).rstrip(".") == norm(line).rstrip(".")


def consume_inbox(applied: list[dict], rejected: list[dict], inbox: list[dict], persisted: list[str]) -> list[str]:
    """Delete inbox files that were merged, or whose line is already in the persisted section. Keep the rest."""
    by_id = {e["id"]: e for e in inbox}
    done = {e["id"] for c in applied for e in c.get("evidence") or [] if e.get("id") in by_id}
    done |= {e["id"] for c in rejected if c.get("reason") == "duplicate"
             and any(_same_pref(x, c.get("line", ""), c.get("scope") or "global") for x in persisted)
             for e in c.get("evidence") or [] if e.get("id") in by_id}
    removed = []
    for entry_id in sorted(done):
        entry = by_id[entry_id]
        try:
            with open(entry["path"], "rb") as fh:
                if hashlib.sha256(fh.read()).hexdigest() != entry.get("sha"):
                    continue  # changed since we read it: keep it for the next run
            os.remove(entry["path"])
            removed.append(entry_id)
        except FileNotFoundError:
            pass
    return removed


def build_digest(msgs: list[dict], stats: dict) -> tuple[str, list[dict]]:
    """Return the digest text and the messages it includes (the only citable ones)."""
    out, included, size = [], [], 0
    # Corrections are usually short, so short messages go first, newest first within each group.
    for m in sorted(msgs, key=lambda m: (len(m["text"]) > 600, -m["ts"].timestamp())):
        m["text"] = m["text"][:MSG_MAX]  # already redacted at full length during extraction
        block = f"### {m['id']} | {m['ts']:%Y-%m-%d} | project {m['project']}\n"
        if m["context"]:
            block += f"(context only, assistant said: …{m['context']!r})\n"
        block += f"USER: {m['text']}\n\n"
        if size + len(block) > DIGEST_MAX:
            stats["capped"] = True
            break
        out.append(block)
        included.append(m)
        size += len(block)
        stats["included"] += 1
    return "".join(out), included


def split_section(doc: str) -> tuple[str, list[str], str]:
    if doc.count(BEGIN) != 1 or doc.count(END) != 1 or doc.index(BEGIN) > doc.index(END):
        raise ValueError("preferences.md must contain exactly one ordered distiller marker pair")
    head, rest = doc.split(BEGIN, 1)
    body, tail = rest.split(END, 1)
    lines = [ln[2:] for ln in body.splitlines() if ln.startswith("- ")]
    return head + BEGIN, lines, END + tail


def join_section(head: str, lines: list[str], tail: str) -> str:
    return head + "\n" + "".join(f"- {ln}\n" for ln in lines) + tail


def _valid_new_line(text: str) -> str | None:
    if not text or "\n" in text or "\r" in text or len(text) > LINE_MAX:
        return "line must be one line under 200 chars"
    if "<!--" in text or "distiller:" in text or text.lstrip().startswith("#"):
        return "line contains structure markers"
    if AUTHORITY.search(text):
        return "touches agent authority (manual review)"
    if redact(text) != text:
        return "looks like it contains a secret"
    return None


def _check_evidence(change: dict, by_id: dict[str, dict]) -> str | None:
    ev = change.get("evidence") or []
    if not ev:
        return "no evidence"
    for e in ev + (change.get("contradiction") or []):
        msg = by_id.get(e.get("id", ""))
        quote = (e.get("quote") or "").strip()
        if msg is None or len(quote) < 8 or norm(quote) not in norm(msg["text"]):
            return f"quote not found in message {e.get('id')}"
    basis = change.get("basis")
    if basis == "explicit" and not any(EXPLICIT.search(e["quote"]) for e in ev):
        return "explicit basis without an explicit statement"
    if basis == "repeated":
        sessions = {by_id[e["id"]]["session"] for e in ev}
        texts = {norm(by_id[e["id"]]["text"])[:120] for e in ev}
        if len(sessions) < 2 or len(texts) < 2:
            return "repeated basis needs two distinct sessions"
    if basis == "inbox" and not all(e["id"].startswith("I:") for e in ev):
        return "inbox basis must cite inbox lines"
    if basis not in ("explicit", "repeated", "inbox"):
        return "unknown basis"
    if change.get("op") in ("update", "remove") and not change.get("contradiction"):
        return "update/remove needs contradiction evidence"
    if change.get("op") in ("add", "update"):
        line_words = _content_words(change.get("line", ""))
        quote_words = set().union(*(_content_words(e["quote"]) for e in ev))
        need = 1 if len(line_words) <= 3 else 2
        if len(line_words & quote_words) < need:
            return "evidence doesn't support the line (no shared content words)"
    return None


def apply_changes(lines: list[str], changes: list[dict], by_id: dict[str, dict], today: str):
    """Return (new_lines, applied, rejected). Never raises on bad model output."""
    new, applied, rejected, touched = list(lines), [], [], set()
    for ch in changes[:MAX_CHANGES]:
        op, scope = ch.get("op"), ch.get("scope") or "global"
        reason = _valid_new_line(ch.get("line", "")) if op in ("add", "update") else None
        if reason is None:  # authority and structure first, so held lines are labelled for manual review
            reason = _check_evidence(ch, by_id)
        if reason is None and not re.fullmatch(r"global|project:[A-Za-z0-9._-]{1,40}", scope):
            reason = "bad scope"
        if reason is None and op in ("update", "remove"):
            old = ch.get("old", "")
            if old not in new or old in touched:
                reason = "old line does not match exactly (or already changed this run)"
        if reason is None and op not in ("add", "update", "remove"):
            reason = "unknown op"
        if reason:
            rejected.append({**ch, "reason": reason})
            continue
        stored = (f"[{scope}] " if scope != "global" else "") + f"{ch.get('line', '').strip()} ({today})"
        if op == "add":
            if any(norm(stored[:-13]) == norm(x[:-13]) for x in new):
                rejected.append({**ch, "reason": "duplicate"})
                continue
            new.append(stored)
        elif op == "update":
            new[new.index(ch["old"])] = stored
        else:
            new.remove(ch["old"])
        touched.add(stored if op != "remove" else ch["old"])
        applied.append(ch)
    return new, applied, rejected


def call_claude(prompt: str) -> dict:
    with open(os.path.join(DISTILL, "schema.json")) as fh:
        schema = fh.read()
    claude = find_claude()
    if not claude:
        raise RuntimeError("the claude CLI was not found (install Claude Code or set APW_CLAUDE_BIN)")
    cmd = [claude, "-p", "--safe-mode", "--no-session-persistence", "--tools", "", "--model", "sonnet",
           "--max-budget-usd", "0.50", "--output-format", "json", "--json-schema", schema]
    proc = subprocess.run(cmd, input=prompt, capture_output=True, text=True, timeout=CLAUDE_TIMEOUT_S, cwd=MEM)
    if proc.returncode != 0:
        raise RuntimeError(f"claude exited {proc.returncode}")
    return parse_envelope(proc.stdout)


def parse_envelope(stdout: str) -> dict:
    env = json.loads(stdout)
    if not isinstance(env, dict) or env.get("is_error") or env.get("subtype") not in (None, "success"):
        raise RuntimeError("claude returned an error envelope")
    out = env.get("structured_output")
    if out is None:
        out = json.loads(env.get("result") or "{}")
    if not isinstance(out, dict) or not isinstance(out.get("changes"), list) or not isinstance(out.get("summary"), str):
        raise RuntimeError("claude output does not match the schema")
    return out


def git(*args: str) -> None:
    subprocess.run(["git", "-C", MEM, "-c", "commit.gpgsign=false", *args], check=True, capture_output=True)


def commit_path(message: str) -> None:
    git("commit", "-q", "-m", message, "--", "preferences.md")


def notify(message: str) -> None:
    """A desktop notification on macOS; elsewhere, or on any error, only the log has it."""
    if not shutil.which("osascript"):
        return
    try:
        safe = re.sub(r'["\\\n]', " ", redact(message))[:180]
        subprocess.run(["osascript", "-e", f'display notification "{safe}" with title "Preference distiller"'],
                       capture_output=True, timeout=10)
    except Exception:
        pass


def log(line: str) -> None:
    os.makedirs(LOGS, exist_ok=True)
    with open(os.path.join(LOGS, "distill.log"), "a") as fh:
        fh.write(f"{dt.datetime.now():%Y-%m-%d %H:%M} {redact(line)}\n")


def write_review(summary: str, applied: list[dict], rejected: list[dict]) -> None:
    def fmt(c: dict) -> str:
        ev = "; ".join(f"{e.get('id')}: {e.get('quote', '')[:120]!r}" for e in c.get("evidence") or [])
        return redact(f"- {c.get('op')} {c.get('line') or c.get('old')!r} [{c.get('basis')}] {ev}"
                      + (f" -> rejected: {c['reason']}" if "reason" in c else ""))
    body = [f"# Distiller run {dt.date.today()}", "", redact(summary), "", "## Applied"]
    body += [fmt(c) for c in applied] or ["(none)"]
    body += ["", "## Not applied (approve by hand if you agree)"] + ([fmt(c) for c in rejected] or ["(none)"])
    body += ["", "Pending inbox entries stay in inbox/ until merged. To accept a held line yourself, add it to",
             "preferences.md outside the managed section, then delete its inbox file.", "", ""]
    previous = open(REVIEW).read() if os.path.exists(REVIEW) else ""
    runs = [r for r in previous.split("# Distiller run ") if r.strip()][:19]
    with open(REVIEW, "w") as fh:  # newest run first, last 20 runs kept
        fh.write("\n".join(body) + "".join("# Distiller run " + r for r in runs))


def run(dry_run: bool, days: int) -> int:
    cutoff = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=days)
    stats = {"dropped": 0, "dropped_sessions": 0, "included": 0, "capped": False}
    msgs = extract_claude(cutoff, stats) + extract_codex(cutoff, stats)
    digest, included = build_digest(msgs, stats)
    inbox = read_inbox()
    with open(PREFS) as fh:
        before = fh.read()
    head, lines, tail = split_section(before)
    coverage = f"included {stats['included']} msgs, dropped {stats['dropped']} records/{stats['dropped_sessions']} sessions, capped={stats['capped']}, inbox {len(inbox)}"
    if not digest and not inbox:
        if not dry_run:
            log(f"nothing to distill ({coverage})")
        return 0
    prompt_path = os.path.join(DISTILL, "prompt.md")
    with open(prompt_path) as fh:
        prompt = fh.read()
    prompt += "\n\nCURRENT SECTION:\n" + ("".join(f"- {ln}\n" for ln in lines) or "(empty)\n")
    prompt += "\nINBOX:\n" + ("".join(f"[{m['id']}] {m['text']}\n" for m in inbox) or "(empty)\n")
    prompt += f"\nDIGEST ({coverage}):\n{digest or '(empty)'}"
    out = call_claude(prompt)
    by_id = {m["id"]: m for m in included + inbox}
    new_lines, applied, rejected = apply_changes(lines, out["changes"], by_id, f"{dt.date.today()}")
    after = join_section(head, new_lines, tail)
    if len(new_lines) > SECTION_MAX_LINES or sum(map(len, new_lines)) > SECTION_MAX_CHARS or len(after) > FILE_MAX_CHARS:
        rejected += [{**c, "reason": "size limit"} for c in applied]
        applied, after, new_lines = [], before, lines
    if split_section(after)[0] != head or split_section(after)[2] != tail:
        raise RuntimeError("text outside the managed section changed")
    if dry_run:
        print(coverage)
        print(json.dumps({"summary": out["summary"], "applied": applied, "rejected": rejected}, indent=2))
        return 0
    if after != before:
        before_hash = hashlib.sha256(before.encode()).hexdigest()
        with open(PREFS) as fh:
            if hashlib.sha256(fh.read().encode()).hexdigest() != before_hash:
                raise RuntimeError("preferences.md changed during the run; aborted without writing")
        tmp = PREFS + ".tmp"
        with open(tmp, "w") as fh:
            fh.write(after)
        os.replace(tmp, PREFS)
        try:
            commit_path("distill: " + redact(out["summary"])[:120] + "\n\n"
                        + "\n".join(redact(f"{c['op']}: {c.get('line') or c.get('old')}") for c in applied))
        except subprocess.CalledProcessError:
            with open(PREFS) as fh:  # only roll back our own write
                if fh.read() == after:
                    with open(tmp, "w") as out_fh:
                        out_fh.write(before)
                    os.replace(tmp, PREFS)
                    subprocess.run(["git", "-C", MEM, "reset", "-q", "HEAD", "--", "preferences.md"], capture_output=True)
            raise RuntimeError("git commit failed; restored the previous file")
    write_review(out["summary"], applied, rejected)  # only after the change is persisted
    removed = consume_inbox(applied, rejected, inbox, new_lines)  # only after the file change is committed
    log(f"ok: applied {len(applied)}, not applied {len(rejected)}, inbox merged {len(removed)}/{len(inbox)} ({coverage})")
    notify(f"{len(applied)} preference change(s), {len(rejected)} for review. {out['summary']}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--days", type=int, default=7)
    args = ap.parse_args()
    if args.dry_run:
        return run(True, args.days)
    os.makedirs(DISTILL, exist_ok=True)
    with open(LOCK, "w") as lock_fh:
        try:
            fcntl.flock(lock_fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            log("another run holds the lock; skipped")
            return 0
        try:
            status = subprocess.run(["git", "-C", MEM, "status", "--porcelain", "--", "preferences.md"],
                                    capture_output=True, text=True, check=True).stdout
            if status.strip():  # commit pending manual edits first, touching only this path
                commit_path("manual: snapshot")
            return run(False, args.days)
        except Exception as exc:  # fail closed: log a sanitized reason; inbox files are untouched
            log(f"failed: {type(exc).__name__}: {str(exc)[:200]}")
            notify(f"Run failed: {type(exc).__name__}. See distill/logs/distill.log")
            return 1


if __name__ == "__main__":
    sys.exit(main())
