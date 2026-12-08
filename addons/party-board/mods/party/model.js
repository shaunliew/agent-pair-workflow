// Party Board logic: report validation, card history, and the merged board. Pure (no herdr
// imports) so node tests and the `quest` CLI share it.

export const LIMITS = { title: 120, detail: 600, summary: 160, cards: 20, bytes: 65536, key: 64, resolved: 50, terminal: 64, turn: 128, app: 32, space: 128 };
const RANKS = ["S", "A", "!"];
const DAY = 24 * 3600_000;
const WORDS = { blocked: "WAITING ON YOU", working: "WORKING", done: "QUEST CLEAR", idle: "RESTING" };

const clamp = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const str = (v, n) => (typeof v === "string" ? clamp(v.trim(), n) : "");
// UTF-8 length by hand: Herdr's JS engine has no TextEncoder.
const bytes = (s) => { let n = 0; for (const ch of s) { const c = ch.codePointAt(0); n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; } return n; };

/** Validates one report file's text; never throws. */
export function parseReport(text) {
  const fail = (error) => ({ ok: false, error });
  if (typeof text !== "string") return fail("not text");
  if (bytes(text) > LIMITS.bytes) return fail(`report over ${LIMITS.bytes} bytes`);
  let d;
  try { d = JSON.parse(text); } catch { return fail("not valid JSON"); }
  if (!d || typeof d !== "object" || d.v !== 1) return fail("unknown report version");
  const terminal = str(d.terminal, LIMITS.terminal);
  if (!terminal) return fail("missing terminal");
  if (!Number.isFinite(d.session)) return fail("missing session");
  if (!Number.isFinite(d.published)) return fail("missing published time");
  const cards = d.cards ?? [];
  if (!Array.isArray(cards)) return fail("cards must be a list");
  if (cards.length > LIMITS.cards) return fail(`too many cards (max ${LIMITS.cards})`);
  const out = [], keys = new Set();
  for (const c of cards) {
    if (c && keys.has(c.key)) return fail(`duplicate card key ${c.key}`);
    if (c) keys.add(c.key);
    if (!c || typeof c.key !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(c.key)) return fail("card key must be 1-64 of A-Z a-z 0-9 . _ -");
    if (!RANKS.includes(c.rank)) return fail(`card ${c.key}: rank must be S, A or !`);
    const title = str(c.title, LIMITS.title);
    if (!title) return fail(`card ${c.key}: missing title`);
    const rev = c.rev === undefined ? 1 : c.rev;
    if (!Number.isInteger(rev) || rev < 1) return fail(`card ${c.key}: rev must be a positive whole number`);
    out.push({ key: c.key, rank: c.rank, title, detail: str(c.detail, LIMITS.detail), rev });
  }
  const resolved = d.resolved ?? [];
  if (!Array.isArray(resolved) || resolved.length > LIMITS.resolved || resolved.some((k) => typeof k !== "string")) return fail("resolved must be a short list of card keys");
  return {
    ok: true,
    report: {
      v: 1, terminal, session: d.session, gen: Number.isFinite(d.gen) ? d.gen : null, app: str(d.app, LIMITS.app), published: d.published,
      summary: str(d.summary, LIMITS.summary), cards: out, resolved: resolved.slice(), turn: str(d.turn, LIMITS.turn),
      space: str(d.space, LIMITS.space),
    },
  };
}

export const cardId = (terminal, session, key) => `${terminal}@${session}#${key}`;
/** One agent conversation: terminal session + agent process (gen), so a restart is a new owner. */
export const sessKey = (r) => (r.gen ? `${r.session}.${r.gen}` : `${r.session}`);

const openCards = (r) => r.cards.filter((c) => !r.resolved.includes(c.key));
// The space a report was posted from (quest records it), kept on history entries so cards of ended
// sessions stay in their own space.
const withSpace = (o, space) => (space ? { ...o, space } : o);

/**
 * Folds the latest reports and the user's acks into the card history: first-seen times, and the Cleared
 * lane (resolved / dropped by the agent, acked by the user). Idempotent; entries go 24 h after clearing.
 */
export function updateHistory(history, reports, acks, now, ended = []) {
  const before = JSON.stringify(history ?? {});
  const cards = { ...(history?.cards ?? {}) }, cleared = { ...(history?.cleared ?? {}) };
  const reported = new Set(reports.map((r) => `${r.terminal}@${sessKey(r)}`));
  const seen = new Set();
  for (const r of reports) {
    // Remember every listed card (open or resolved), so a card resolved on first sight still has a title.
    for (const c of r.cards) {
      const id = cardId(r.terminal, sessKey(r), c.key);
      cards[id] = withSpace({ title: c.title, rank: c.rank, terminal: r.terminal, firstSeen: cards[id]?.firstSeen ?? now }, r.space);
    }
    for (const c of openCards(r)) {
      const id = cardId(r.terminal, sessKey(r), c.key);
      seen.add(id);
      const ack = acks[id];
      if (ack && ack.rev === c.rev) { if (!cleared[id]) cleared[id] = withSpace({ title: c.title, terminal: r.terminal, at: ack.at, by: "shaun", how: "acked" }, r.space); }
      else if (cleared[id]) delete cleared[id];   // reopened: changed since the user's ack
    }
    for (const key of r.resolved) {
      const id = cardId(r.terminal, sessKey(r), key);
      if (!cleared[id] && cards[id]) cleared[id] = withSpace({ title: cards[id].title, terminal: r.terminal, at: now, by: "agent", how: "resolved" }, r.space);
    }
  }
  // Open cards of a conversation that ended (its report is about to be archived) go to Cleared as "ended".
  for (const r of ended) for (const c of openCards(r)) {
    const id = cardId(r.terminal, sessKey(r), c.key);
    if (!cleared[id]) cleared[id] = withSpace({ title: c.title, terminal: r.terminal, at: now, by: "agent", how: "ended" }, r.space);
  }
  // A card its agent stopped listing is "dropped": shown in Cleared, never silently gone.
  for (const [id, meta] of Object.entries(cards)) {
    const session = id.slice(0, id.indexOf("#"));
    if (!seen.has(id) && reported.has(session) && !cleared[id]) cleared[id] = withSpace({ title: meta.title, terminal: meta.terminal, at: now, by: "agent", how: "dropped" }, meta.space);
  }
  // Expired Cleared entries are dropped only once no report lists the card any more; otherwise a card
  // that stays in a report's `resolved` would be re-cleared (and re-shown) every day.
  const listed = new Set(reports.flatMap((r) => [...r.cards.map((c) => c.key), ...r.resolved].map((k) => cardId(r.terminal, sessKey(r), k))));
  for (const [id, c] of Object.entries(cleared)) {
    if (now - c.at > DAY && !listed.has(id)) { delete cleared[id]; if (!seen.has(id)) delete cards[id]; }
  }
  // Cards of sessions that no longer report at all (agent gone) are forgotten after a week.
  for (const [id, c] of Object.entries(cards)) if (!seen.has(id) && !cleared[id] && now - c.firstSeen > 7 * DAY) delete cards[id];
  const next = { v: 1, cards, cleared };
  return { history: next, changed: JSON.stringify(next) !== before };
}

/**
 * Reports whose agent conversation is over for sure: the terminal is gone or finished, or a different
 * terminal session / agent process now owns the address. Anything unknown (core not loaded, failed
 * lookup, report without gen on the same session) is kept.
 */
export function endedReports(reports, terminals, sessions) {
  if (!terminals.length) return [];
  return reports.filter((r) => {
    if (!terminals.some((t) => t.address === r.terminal && (t.state ?? "live") === "live")) return true;
    const s = sessions[r.terminal];
    if (!s) return false;
    if (s.created !== r.session) return true;
    return Boolean(r.gen && s.gen && s.gen !== r.gen);
  });
}

/**
 * A report counts as ended only after looking ended for `graceMs` in a row (rides out a flicker in the
 * foreground pid). `since` maps report file -> first time seen ended; a report that looks alive or
 * unknown drops out, so its timer starts over. `pending`: something is still waiting or not archived.
 */
export function trackEnded(prev, candidates, now, graceMs) {
  const since = {}, done = [];
  for (const r of candidates) {
    since[r.file] = prev?.[r.file] ?? now;
    if (now - since[r.file] >= graceMs) done.push(r);
  }
  return { since, done, pending: candidates.length > 0 };
}

/** The whole board from live Herdr data + files. Reports from dead/old sessions stay visible as stale. */
const normApp = (a) => (a ?? "").replace(/-code$/, "");   // "claude-code" (agents()) == "claude" (hc ls)

// Live helpers (hc run children that are agents, any depth) under one agent, in tree order.
const SHELLS = ["bash", "zsh", "sh", "fish", "dash", "nu", "pwsh"];
// A child is an agent if Herdr's program table says so (terminals().program.agent); hc's plain
// listing only has the program name, so shells are excluded by name there.
const isAgent = (t) => (t.program ? Boolean(t.program.agent) : Boolean(t.agent) && !SHELLS.includes(t.agent));
function helpersOf(address, terminals, depth = 0, skip = new Set()) {
  if (depth > 8) return [];
  return terminals.filter((t) => t.parent === address && isAgent(t) && (t.state ?? "live") === "live" && !skip.has(t.address))
    .flatMap((t) => [t, ...helpersOf(t.address, terminals, depth + 1, skip)]);
}

export const REFRESH_COOLDOWN_MS = 5 * 60_000;

/** Every live agent plus its live agent helpers (any depth), once each, as { address, status }. */
export function allMembers(agents, terminals) {
  const asAgent = new Set(agents.map((a) => a.address));
  const helpers = agents.flatMap((a) => helpersOf(a.address, terminals, 0, asAgent));
  return [...new Map([...agents, ...helpers].map((m) => [m.address, { address: m.address, status: m.status }])).values()];
}

/** Remote space ids carry a "machine/" prefix that labels on that machine leave out. */
export const sameSpace = (a, b) => Boolean(a && b) && (a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`));

/** A terminal's space: from agents(), the core's herdr.space label, or (helpers) its parent's. */
export function spaceOfTerminal(address, agents, terminals, depth = 0) {
  const t = terminals.find((x) => x.address === address);
  const own = agents.find((a) => a.address === address)?.space ?? t?.labels?.["herdr.space"];
  if (own) return own;
  return t?.parent && depth < 8 ? spaceOfTerminal(t.parent, agents, terminals, depth + 1) : null;
}

/** The Navigator (the user's own chat) of one space, protected from Refresh: the one live terminal
 *  there labelled party.role=navigator, or null when that isn't exactly one (uncertain: Refresh sends nothing). */
export function navigatorOf(terminals, space, agents = []) {
  const l = terminals.filter((t) => t.labels?.["party.role"] === "navigator" && (t.state ?? "live") === "live"
    && sameSpace(space, spaceOfTerminal(t.address, agents, terminals))).map((t) => t.address);
  return l.length === 1 ? l[0] : null;
}

/** Who a Refresh click asks to re-report: agents at their prompt (idle/done), never the Navigator.
 *  Busy and blocked ones are skipped; they post at the end of their turn anyway. */
export function refreshPlan(members, navAddress, last, now) {
  if (last && now - last.at < REFRESH_COOLDOWN_MS) return { wait: REFRESH_COOLDOWN_MS - (now - last.at) };
  if (!navAddress) return { noNav: true };
  const ask = [], skipped = [];
  for (const m of members) {
    if (m.address === navAddress) continue;
    if (m.status === "idle" || m.status === "done") ask.push(m); else skipped.push(m.address);
  }
  return { ask, skipped };
}

/** Sends the Refresh prompt (hc injected for tests). Status is re-read just before each send, since hc
 *  has `--if idle` but no `--if done`. hc send itself waits for the user to pause typing and refuses
 *  blocked agents (never --force).
 *  shortcut: a done agent that starts working between the re-check and the send gets the prompt queued
 *  into its turn as a note (harmless, like any hc message); upgrade if hc adds --if done. */
export async function sendRefresh(ask, hc, prompt) {
  const out = { sent: 0, skipped: [], errors: [] };
  const firstLine = (s) => (s ?? "").trim().split("\n")[0];
  await Promise.all(ask.map(async (m) => {
    try {
      const got = await hc(["get", m.address, "--json"]);
      if (got?.code !== 0) { out.errors.push(`${m.address}: ${firstLine(got?.stderr) || "status lookup failed"}`); return; }
      const state = JSON.parse(got.stdout).status?.state;
      if (state !== "idle" && state !== "done") { out.skipped.push(m.address); return; }
      const r = await hc(["send", ...(state === "idle" ? ["--if", "idle"] : []), m.address, prompt]);
      if (r?.code === 0) out.sent += 1; else out.errors.push(`${m.address}: ${firstLine(r?.stderr) || "send failed"}`);
    } catch (e) { out.errors.push(`${m.address}: ${firstLine(String(e?.message ?? e))}`); }
  }));
  return out;
}

export function mergeBoard({ reports, errors = [], acks, history, agents, terminals, sessions, activeSpace, now }) {
  // One identity table for live agents and their live helpers (helpers inherit the agent's space).
  const byAddr = new Map(), asAgent = new Set(agents.map((a) => a.address));
  for (const a of agents) {
    byAddr.set(a.address, a);
    for (const t of helpersOf(a.address, terminals, 0, asAgent)) byAddr.set(t.address, { address: t.address, app: t.agent || t.report?.app || t.program?.key || null, space: a.space, space_name: a.space_name, tab_name: t.name || t.address, status: t.status, helper: true });
  }
  // A report is live only for the same terminal session AND the same agent process (restarting
  // Claude inside one terminal starts a new process: old cards must not route to it).
  const live = (r) => {
    const a = byAddr.get(r.terminal), raw = sessions[r.terminal];
    const s = typeof raw === "number" ? { created: raw, gen: null } : raw;
    if (!a || !s || s.created !== r.session) return false;
    if (!r.gen || !s.gen || r.gen !== s.gen) return false;   // unknown process on either side: stale
    return !r.app || !a.app || normApp(r.app) === normApp(a.app);
  };
  const name = (addr) => byAddr.get(addr)?.tab_name || terminals.find((t) => t.address === addr)?.name || addr;
  // Each space has its own board. A card or cleared entry whose space is unknown (ended session from
  // before quest recorded spaces) shows in every space rather than disappearing.
  const spaceOf = (addr, recorded) => byAddr.get(addr)?.space ?? terminals.find((t) => t.address === addr)?.labels?.["herdr.space"] ?? (recorded || null);
  const here = (space) => !activeSpace || !space || sameSpace(activeSpace, space);
  const moves = [], bySpace = {};
  for (const r of reports) {
    const a = byAddr.get(r.terminal), stale = !live(r);
    const shown = here(spaceOf(r.terminal, r.space));
    for (const c of openCards(r)) {
      const id = cardId(r.terminal, sessKey(r), c.key);
      if (acks[id] && acks[id].rev === c.rev) continue;
      // target: where a click may go; null for an old/replaced session (never route to its successor).
      if (shown) moves.push({ id, key: c.key, rank: c.rank, title: c.title, detail: c.detail, rev: c.rev, terminal: r.terminal, target: stale ? null : r.terminal, agentName: name(r.terminal), space: a?.space_name ?? "?", firstSeen: history?.cards?.[id]?.firstSeen ?? r.published, stale });
      if (a && !stale && c.rank !== "!") bySpace[a.space] = (bySpace[a.space] ?? 0) + 1;
    }
  }
  moves.sort((x, y) => RANKS.indexOf(x.rank) - RANKS.indexOf(y.rank) || x.firstSeen - y.firstSeen);
  const latest = new Map();
  for (const r of reports) if (live(r)) latest.set(r.terminal, r);
  const member = (a, helper) => ({
    address: a.address, name: a.tab_name || a.name || a.address, app: a.app ?? a.agent ?? null, status: a.status, word: WORDS[a.status] ?? "OFFLINE",
    summary: latest.get(a.address)?.summary ?? "", needsYou: moves.some((c) => c.terminal === a.address && c.rank === "S" && !c.stale), helper, space: a.space, stale: false,
  });
  const party = [];
  for (const a of agents.filter((x) => x.space === activeSpace)) {
    party.push(member(a, false));
    for (const t of helpersOf(a.address, terminals, 0, asAgent)) party.push(member(byAddr.get(t.address), true));
  }
  const cleared = Object.entries(history?.cleared ?? {}).filter(([, c]) => now - c.at <= DAY && here(spaceOf(c.terminal, c.space)))
    .map(([id, c]) => ({ id, ...c, agentName: name(c.terminal) })).sort((x, y) => y.at - x.at);
  const problems = [...errors];
  if (!reports.length) problems.push("No reports yet");
  // dataOk: every report/ack/history file was readable and valid. unreported/blocked: agents whose
  // needs we can't know; any of these means no "all clear".
  // Coverage spans the active space's agents and helpers, like the cards.
  const everyone = [...byAddr.values()].filter((m) => here(m.space));
  const unreported = everyone.filter((m) => !latest.has(m.address)).map((m) => m.tab_name || m.address);
  const blocked = everyone.filter((m) => m.status === "blocked").map((m) => m.tab_name || m.address);
  return { party, moves, cleared, problems, bySpace, dataOk: errors.length === 0, unreported, blocked };
}

/** A copy of the layout tree with only the Navigator block's content replaced. */
export function swapNavigator(tree, address) {
  const copy = JSON.parse(JSON.stringify(tree));
  const walk = (n) => {
    if (!n || typeof n !== "object") return false;
    if (n.id === "nav-term") { n.content = address ? { terminal: address } : { mod: "party", props: { part: "navempty" } }; return true; }
    return (n.children ?? []).some(walk);
  };
  walk(copy);
  return copy;
}

/** What a block may do to the live app: preview copies touch nothing outside their fixture dir. */
export function liveEffects(props) {
  const live = !props?.preview;
  return { order: live, labels: live, commands: live, sharedPrefix: live ? "party." : "party.preview." };
}

/** "Nothing needs you" may only show when the data was actually readable. */
export function allClear(board) {
  return Boolean(board) && board.dataOk === true && !(board.moves ?? []).length
    && !(board.unreported ?? []).length && !(board.blocked ?? []).length;
}

/** Clicking the Navigator's own row goes to the Navigator box (showing it twice would squeeze it). */
export function memberAction(address, navAddress) {
  return navAddress && address === navAddress ? "nav" : "member";
}

/** The layout FILE text with only nav-term pointing at `address`; null when nothing should be
 *  written (unparsable, no nav-term, or already right). Editing the file (Herdr reloads it live) is
 *  scoped to this one layout and keeps clicks, unlike replacing the whole live tree. */
export function setNavInFile(text, address) {
  let tree;
  try { tree = JSON.parse(text); } catch { return null; }
  const find = (n) => (!n || typeof n !== "object" ? null : n.id === "nav-term" ? n : (n.children ?? []).map(find).find(Boolean) ?? null);
  const node = find(tree);
  const next = address ? { terminal: address } : { mod: "party", props: { part: "navempty" } };
  if (!node || JSON.stringify(node.content) === JSON.stringify(next)) return null;
  return JSON.stringify(swapNavigator(tree, address), null, 2) + "\n";
}

/** Every history entry has the fields updateHistory reads (else it would throw mid-update). */
export function validHistory(h) {
  if (!h || h.v !== 1 || typeof h.cards !== "object" || typeof h.cleared !== "object" || !h.cards || !h.cleared) return false;
  const card = (c) => c && typeof c.title === "string" && typeof c.terminal === "string" && Number.isFinite(c.firstSeen);
  const clr = (c) => c && typeof c.title === "string" && typeof c.terminal === "string" && Number.isFinite(c.at) && ["agent", "shaun"].includes(c.by);
  return Object.values(h.cards).every(card) && Object.values(h.cleared).every(clr);
}
