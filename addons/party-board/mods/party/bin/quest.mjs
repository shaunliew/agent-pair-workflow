#!/usr/bin/env node
// quest: an agent posts its Party Board report (summary + cards for the user) at the end of a turn.
//   echo '{"summary":"…","cards":[{"key":"db-push","rank":"S","title":"Approve db push"}],"resolved":[]}' | quest publish [--turn <id>]
//   quest clear            (publish an empty snapshot: nothing needs the user)
// Each publish is the agent's full current list; a card left out is shown to the user as dropped.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, renameSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { parseReport, LIMITS } from "../model.js";

const die = (msg) => { process.stderr.write(`quest: ${msg}\n`); process.exit(2); };

const [cmd, ...rest] = process.argv.slice(2);
if (cmd !== "publish" && cmd !== "clear") die("usage: quest publish [--turn <id>] < report.json | quest clear");
const ti = rest.indexOf("--turn"), turn = ti >= 0 ? rest[ti + 1] ?? "" : "";

const terminal = process.env.HC_TERMINAL_ID;
if (!terminal) die("HC_TERMINAL_ID is not set (run quest inside a Herdr terminal)");

let info;
try { info = JSON.parse(execFileSync(process.env.PARTY_HC || "hc", ["get", terminal, "--json"], { encoding: "utf8" })); }
catch (e) { die(`could not read this terminal with hc get: ${String(e.message ?? e).split("\n")[0]}`); }
if (!Number.isFinite(info?.created_ms)) die("hc get gave no created_ms for this terminal");

// Reads stdin but stops past the report size limit (never buffers a runaway pipe).
function readStdin(max) {
  const chunks = [], buf = Buffer.alloc(65536);
  let total = 0;
  for (;;) {
    let n;
    try { n = readSync(0, buf, 0, buf.length, null); } catch (e) { if (e.code === "EAGAIN") continue; if (e.code === "EOF") break; throw e; }
    if (!n) break;
    total += n;
    if (total > max) die(`report too large (max ${max} bytes)`);
    chunks.push(Buffer.from(buf.subarray(0, n)));
  }
  return Buffer.concat(chunks).toString("utf8");
}

let body = { summary: "", cards: [], resolved: [] };
if (cmd === "publish") {
  try { body = JSON.parse(readStdin(LIMITS.bytes)); } catch { die("stdin must be a JSON object {summary, cards, resolved}"); }
  // A wrong shape must fail loudly, never replace the agent's open cards with an empty list.
  if (!body || typeof body !== "object" || Array.isArray(body)) die("stdin must be a JSON object {summary, cards, resolved}");
  if (body.summary !== undefined && typeof body.summary !== "string") die("summary must be text");
  if (body.cards !== undefined && !Array.isArray(body.cards)) die("cards must be a list");
  if (body.resolved !== undefined && !Array.isArray(body.resolved)) die("resolved must be a list");
}
// gen = the agent process in this terminal: a restarted agent is a new owner of its cards.
const report = { v: 1, terminal, session: info.created_ms, gen: Number.isFinite(info.foreground?.pid) ? info.foreground.pid : null, app: info.status?.app ?? "", published: Date.now(), turn, space: info.labels?.["herdr.space"] ?? "", summary: body.summary ?? "", cards: body.cards ?? [], resolved: body.resolved ?? [] };
const text = JSON.stringify(report, null, 2);
const parsed = parseReport(text);
if (!parsed.ok) die(parsed.error);

const dir = join(process.env.PARTY_BOARD_DIR || join(homedir(), ".config/herdr-app/data/party-board"), "reports");
mkdirSync(dir, { recursive: true });
// One file per agent conversation (terminal session + agent process), so a restarted agent never
// overwrites the old conversation's open cards (they stay visible as stale).
const name = `${terminal.replaceAll("/", "_")}@${info.created_ms}${report.gen ? `.${report.gen}` : ""}.json`;
// Temp name carries its own time: the board removes leftovers older than an hour (Herdr fs has no stat).
const tmp = join(dir, `.${name}.tmp-${Date.now()}-${process.pid}-${randomBytes(3).toString("hex")}`);
writeFileSync(tmp, text);
renameSync(tmp, join(dir, name));
process.stdout.write(`quest: posted ${report.cards.length} card(s) for ${terminal}\n`);
