// Party Board: agents as a party, the cards waiting on you, and the Navigator. One mod drawn in
// several layout blocks (props.part): roster | quests | memberbar | navbar | navpic | navempty | viewswitch.
// The roster copy owns the data (files + live agents) and shares the merged board with the others.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, spaces, focused, layout, run, hc, props, shared, setShared, setAgentOrder, openOverlay, readTextFile, writeTextFile, watchFolder, appHome } from "herdr";
import * as fs from "fs/promises";
import { updateHistory, mergeBoard, endedReports, trackEnded, allMembers, refreshPlan, navigatorOf, sendRefresh, REFRESH_COOLDOWN_MS, liveEffects, allClear, memberAction, setNavInFile, sameSpace, spaceOfTerminal } from "./model.js";
import { createStore, watchLoop } from "./store.js";
import { C, HEAD, slantBg, slantEdge, star, collage } from "./style.js";

const ROW_H = 58, CARD_H = 52, NAV_SMALL = 260, NAV_BIG = 560, POLL_MS = 1500, ENDED_GRACE_MS = 120_000, RECHECK_PENDING_MS = 15_000, RECHECK_MS = 60_000;
// Optional portraits: drop your own PNGs in mods/party/art/ (claude.png, codex.png, navigator.png).
// Missing files are skipped, so the board shows names and program icons instead.
const ART_FILES = { "claude-code": "mods/party/art/claude.png", claude: "mods/party/art/claude.png", codex: "mods/party/art/codex.png", navigator: "mods/party/art/navigator.png" };
const ART = {};
let artLoaded = false;
const loadArt = async () => { if (artLoaded) return; artLoaded = true; for (const [k, p] of Object.entries(ART_FILES)) { try { if (await fs.exists(`${appHome()}/${p}`)) ART[k] = p; } catch {} } };
const REFRESH_PROMPT = "Party Board refresh from the user: re-check your work (git, PRs, terminals you own) and run quest publish with your current cards. Keep it short; this is not a new task.";
const RANK_COLOR = { S: C.s, A: C.accent, "!": C.aqua };

const herdrIo = {
  readDir: (p) => fs.readdir(p),
  exists: (p) => fs.exists(p),
  readFile: (p) => readTextFile(p),
  writeFile: (p, text, expected) => writeTextFile(p, text, expected),
  mkdir: (p, o) => fs.mkdir(p, o),
  remove: (p) => fs.unlink(p),
};

function findNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const c of node.children ?? []) { const hit = findNode(c, id); if (hit) return hit; }
  return null;
}
const ago = (ms) => { const m = Math.floor(ms / 60000); return m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`; };
// A Party layout is any layout whose name ends in "party" (the add-on ships layouts/party.json).
const inParty = () => /party$/.test(shared("layout") ?? "");
const activeSpace = () => spaces().find((s) => s.active)?.id ?? null;

export default class Party extends View {
  init(_p, cx) {
    const p = props() ?? {};
    this.part = p.part ?? "roster";
    this.fx = liveEffects(p);
    this.dir = p.dir ?? `${appHome()}/data/party-board`;
    this.store = createStore(herdrIo, this.dir);
    this.w = 0; this.last = {}; this.sessions = {}; this.watchErrors = {};
    cx.spawn(loadArt);   // optional portraits; the next poll redraws with them
    if (this.part === "roster") this.startData(cx);
    if (this.part === "quests") cx.timer.every(60_000, (cx) => cx.notify());   // card ages tick
  }

  // ---------- data (roster copy only) ----------

  startData(cx) {
    // After a hot reload or close, this copy's cx stops working: the watch loops then end.
    let dead = false;
    const notify = (cx) => { try { cx.notify(); } catch { dead = true; } };
    cx.spawn(async (cx) => {
      await fs.mkdir(`${this.dir}/reports`, { recursive: true }).catch(() => {});
      await fs.mkdir(`${this.dir}/acks`, { recursive: true }).catch(() => {});
      await this.recompute(); cx.notify();
      for (const sub of ["reports", "acks"]) {
        cx.spawn(async (cx) => watchLoop(watchFolder, `${this.dir}/${sub}`, {
          onChange: () => this.recompute().then(() => notify(cx)),
          // Each watcher clears only its own error (a healthy acks watcher can't hide a broken reports one).
          onError: (e) => { const was = this.watchErrors[sub] ?? null; this.watchErrors[sub] = e ? String(e?.message ?? e) : null; if (was !== this.watchErrors[sub]) this.recompute().then(() => notify(cx)); },
          sleep: (ms) => new Promise((res) => cx.timer.after(ms, () => res())),
          stopped: () => dead,
        }));
      }
    });
    // Agents, terminals and the active space change without file events: poll their signature.
    cx.timer.every(POLL_MS, (cx) => {
      const sig = this.signature();
      const due = this.endCheckAt && Date.now() >= this.endCheckAt;   // an ended conversation's wait is over
      if (sig !== this.sig || due) { this.sig = sig; this.endCheckAt = null; this.recompute().then(() => cx.notify()); }
    });
  }

  signature() {
    return JSON.stringify([
      agents().map((a) => [a.address, a.status, a.space, a.app, a.tab_name]),
      terminals().map((t) => [t.address, t.parent, t.agent, t.status, t.state, t.name, t.labels?.["party.role"], t.labels?.["herdr.space"]]),
      spaces().find((s) => s.active)?.id,
      findNode(layout(), "nav-term")?.content ?? null,   // re-check whenever the Navigator box drifts
      shared(this.refreshKey())?.at ?? null,   // a Refresh click reloads at once
    ]);
  }

  // One recompute at a time; requests during a run trigger exactly one more.
  async recompute() {
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    try { do { this.again = false; await this.recomputeOnce(); } while (this.again); }
    finally { this.busy = false; }
  }

  // Any failure while building the board shows as "data unavailable" instead of a frozen old board.
  async recomputeOnce() {
    try { await this.buildBoard(); }
    catch (e) {
      const msg = `board data unavailable: ${String(e?.message ?? e)}`;
      this.publish("board", { ...(this.board() ?? { party: [], moves: [], cleared: [], bySpace: {} }), problems: [msg], dataOk: false });
    }
  }

  async buildBoard() {
    const now = Date.now(), ags = agents(), terms = terminals();
    let data;
    try { data = await this.store.load(now); }
    catch (e) { data = { reports: [], acks: {}, history: { v: 1, cards: {}, cleared: {} }, errors: [`board data unavailable: ${String(e?.message ?? e)}`] }; }
    await this.loadSessions(ags, terms, data.reports);
    const track = trackEnded(this.endedSince, endedReports(data.reports, terms, this.sessions), now, ENDED_GRACE_MS);
    this.endedSince = track.since;
    // Ownership isn't in the poll signature: re-check often while a report waits (resets its timer if
    // the owner is back, retries a failed archive), and now and then otherwise.
    this.endCheckAt = now + (track.pending ? RECHECK_PENDING_MS : RECHECK_MS);
    const { history, changed } = updateHistory(data.history, data.reports, data.acks, now, track.done);
    // Archive only once the "ended" entries are saved, so their cards are never silently lost.
    const saved = changed ? await this.store.saveHistory(history) : true;
    const archiveErrors = [], archived = [];
    if (saved) for (const r of track.done) await this.store.archive(r.file, r.raw, now).then((ok) => ok && archived.push(r), (e) => archiveErrors.push(`could not archive reports/${r.file}: ${String(e?.message ?? e)}`));
    const reports = data.reports.filter((r) => !archived.includes(r));
    const errors = [...data.errors, ...archiveErrors, ...Object.entries(this.watchErrors).filter(([, e]) => e).map(([sub, e]) => `board data unavailable: watching ${sub} (${e})`)];
    const board = mergeBoard({ reports, errors, acks: data.acks, history, agents: ags, terminals: terms, sessions: this.sessions, activeSpace: activeSpace(), now });
    const open = {};
    for (const c of board.moves) if (!c.stale) open[c.terminal] = (open[c.terminal] ?? 0) + 1;
    this.publish("board", board); this.publish("open", open); this.publish("bySpace", board.bySpace);
    if (this.fx.order) {
      const first = board.party.map((m) => m.address);
      const order = [...first, ...ags.map((a) => a.address).filter((a) => !first.includes(a))];
      const text = JSON.stringify(order);
      if (text !== this.lastOrder) { this.lastOrder = text; setAgentOrder(order); }
    }
    await this.resolveNavigator(ags, terms);
  }

  publish(key, value) {
    const text = JSON.stringify(value);
    if (this.last[key] === text) return;
    this.last[key] = text;
    setShared(this.fx.sharedPrefix + key, value);
  }

  // Per agent terminal: created_ms (terminal session) + foreground pid (agent process), as `quest`
  // records them. Re-read every recompute so a restarted agent is seen as a new owner. Terminals with
  // a report are read too, so an agent that exited back to its shell is seen as ended.
  async loadSessions(ags, terms, reports = []) {
    const live = new Set(terms.filter((t) => (t.state ?? "live") === "live").map((t) => t.address));
    const want = [...new Set([...ags.map((a) => a.address), ...terms.filter((t) => t.parent && t.agent).map((t) => t.address), ...reports.map((r) => r.terminal).filter((a) => live.has(a))])];
    const next = {};
    let missed = false;
    await Promise.all(want.map(async (a) => {
      const r = await hc(["get", a, "--json"]).catch(() => null);
      try {
        const d = JSON.parse(r?.stdout ?? "");
        if (Number.isFinite(d.created_ms)) next[a] = { created: d.created_ms, gen: Number.isFinite(d.foreground?.pid) ? d.foreground.pid : null };
        else missed = true;
      } catch { missed = true; }
    }));
    this.sessions = next;
    if (missed) this.sig = null;   // a failed lookup is retried on the next poll, not left stale
  }

  async resolveNavigator(ags, terms) {
    const space = activeSpace();
    if (!terms.length || !space) return;   // core not loaded yet (startup/reconnect): decide nothing
    // One Navigator per space: only this space's labelled terminal fills the box.
    const labelled = terms.filter((t) => t.labels?.["party.role"] === "navigator" && (t.state ?? "live") === "live"
      && sameSpace(space, spaceOfTerminal(t.address, ags, terms))).map((t) => t.address);
    const configured = localStorage.getItem(`navConfigured:${space}`) === "1";
    let state = "none", address = null;
    if (labelled.length > 1) state = "dup";
    else if (labelled.length === 1) { state = "ok"; address = labelled[0]; }
    else if (configured) state = "gone";
    else {
      const mains = ags.filter((a) => sameSpace(space, a.space) && a.app === "claude-code" && (a.tab_name ?? "").trim().toLowerCase() === "main");
      if (mains.length === 1 && this.fx.labels) { await this.setNavigator(mains[0].address, [], space); return; }
    }
    const name = address ? ags.find((a) => a.address === address)?.tab_name ?? address : null;
    await this.queueSwap(state === "ok" ? address : null);
    this.publish("nav", { state, address, name, count: labelled.length, error: this.swapError ?? null });
  }

  async setNavigator(address, previous, space) {
    if (!this.fx.labels) return;
    for (const old of previous) if (old !== address) await hc(["label", old, "party.role="]).catch(() => null);
    const r = await hc(["label", address, "party.role=navigator"]).catch((e) => ({ code: -1, stderr: String(e?.message ?? e) }));
    if (r?.code !== 0) { this.swapError = `could not mark ${address} as Navigator: ${(r?.stderr ?? "").trim() || "hc label failed"}`; return; }
    if (space) localStorage.setItem(`navConfigured:${space}`, "1");
    this.sig = null;   // the next poll re-reads labels
  }

  // The Navigator box is changed by editing ONLY nav-term in the current Party layout file (Herdr reloads
  // the file live). writeTextFile's snapshot check makes it conditional, and other layouts and the
  // person's clicks (sizes, open panels) can't be touched. Serialized; the newest wanted address wins.
  async queueSwap(address) {
    this.wantNav = address;
    if (this.swapping) return;
    this.swapping = true;
    try {
      while (this.wantNav !== undefined) {
        const want = this.wantNav; this.wantNav = undefined;
        if (!this.fx.commands) continue;
        if (!inParty()) continue;
        const path = `${appHome()}/layouts/${shared("layout")}.json`;
        try {
          const text = await readTextFile(path), next = setNavInFile(text, want);
          if (next !== null) await writeTextFile(path, next, text);
          this.swapError = null;
        } catch (e) { this.swapError = String(e?.message ?? e); }
      }
    } finally { this.swapping = false; }
  }

  // ---------- actions ----------

  openMember(address) {
    if (!address || !this.fx.commands || !inParty()) return;
    // The Navigator is already on the board: grow its box instead of showing it twice (squeezes it).
    if (memberAction(address, this.nav().address) === "nav") {
      run("layout.resize", { id: "nav", px: NAV_BIG });
      run("pane.focus", { terminal: address });
      return;
    }
    run("agent.focus", { terminal: address });
    run("layout.select", { stack: "board-right", child: "member" });
  }

  makeNavigator(address, cx) {
    // Replaces only the Navigator of that agent's own space; other spaces keep theirs.
    const ags = agents(), terms = terminals(), space = spaceOfTerminal(address, ags, terms);
    const prev = terms.filter((t) => t.labels?.["party.role"] === "navigator" && sameSpace(space, spaceOfTerminal(t.address, ags, terms))).map((t) => t.address);
    // If that agent is open in member chat, close member chat first so it isn't shown twice.
    if (focused()?.agent === address && findNode(layout(), "board-right")?.active === "member" && this.fx.commands && inParty()) run("layout.select", { stack: "board-right", child: "quests" });
    cx.spawn(async (cx) => { await this.setNavigator(address, prev, space); await this.recompute(); cx.notify(); });
  }

  board() { return shared(this.fx.sharedPrefix + "board"); }
  nav() { return shared(this.fx.sharedPrefix + "nav") ?? { state: "none" }; }
  // Refresh (and its cooldown) is per space: it only prompts the shown space's agents.
  refreshKey() { return `${this.fx.sharedPrefix}refresh.${activeSpace() ?? "none"}`; }

  // ---------- parts ----------

  render() {
    const body = { roster: () => this.roster(), quests: () => this.quests(), memberbar: () => this.memberBar(), navbar: () => this.navBar(), viewswitch: () => this.viewSwitch(), navpic: () => this.navPic(), navempty: () => this.navEmpty() }[this.part];
    return div().id("root").size_full().relative().overflow_hidden().text_color(C.white)
      .on_size_change((size, cx) => { if (size.width !== this.w) { this.w = size.width; cx.notify(); } })
      .child(body ? body() : div().child(`unknown part ${this.part}`));
  }

  portrait(app, program, size) {
    const box = div().size(size).flex_none().flex().items_center().justify_center().bg(C.ink).border_1().border_color(C.glassEdge).overflow_hidden();
    if (ART[app]) return box.child(image(ART[app]).size(size - 2));
    if (program?.icon) return box.child(program.tint ? svg(program.icon).size(size * 0.6).text_color(C.aqua) : image(program.icon).size(size * 0.6));
    return box.child(div().text_color(C.aqua).child("?"));
  }

  roster() {
    const b = this.board(), nav = this.nav(), ags = agents(), focusedAgent = focused()?.agent;
    const rowW = Math.max(0, this.w - 36);
    const rows = (b?.party ?? []).map((m) => {
      const sel = m.address === focusedAgent, h = m.helper ? 44 : ROW_H, isNav = nav.address === m.address;
      const program = ags.find((a) => a.address === m.address)?.program;
      const w = rowW - (m.helper ? 26 : 0);
      return div().id(`m-${m.address}`).relative().h(h).w(w).ml(m.helper ? 26 : 0).flex_none().cursor_pointer()
        .on_click(() => this.openMember(m.address))
        .child(slantBg(w, h, sel ? C.white : C.glass, 14)).child(slantEdge(w, h, sel ? C.white : C.glassEdge, 14))
        .child(h_flex().absolute().inset_0().pl(16).pr(22).gap(10).items_center()
          .child(this.portrait(m.app, program, m.helper ? 32 : 44))
          .child(v_flex().flex_1().min_w(0)
            .child(h_flex().gap(8).items_center()
              .child(div().font_family(HEAD).text_size(m.helper ? 17 : 22).text_color(sel ? C.ink : C.white).truncate().child(m.name))
              .when(m.needsYou, (el) => el.child(div().px(6).bg(C.s).text_color(C.white).font_family(HEAD).text_size(13).child("NEEDS YOU!")))
              .when(m.helper, (el) => el.child(div().text_size(10).text_color(sel ? C.ink : C.dim).child("helper"))))
            .child(div().text_size(11).truncate().text_color(sel ? C.ink : C.muted).child(`${m.word}${m.summary ? ` · ${m.summary}` : ""}`)))
          .child(div().id(`nav-${m.address}`).px(6).py(2).text_size(11).cursor_pointer()
            .text_color(isNav ? "#ffd166" : sel ? C.ink : C.dim).hover((s) => s.text_color("#ffd166"))
            .on_click((_e, cx) => { cx.stop_propagation(); if (!isNav) this.makeNavigator(m.address, cx); })
            .child(isNav ? "★ NAV" : "☆ NAV")));
    });
    const recruit = div().id("recruit").h(42).w(rowW).flex_none().relative().cursor_pointer()
      .on_click(() => { if (this.fx.commands) openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }); })
      .child(slantEdge(rowW, 42, C.aqua, 12))
      .child(h_flex().absolute().inset_0().items_center().justify_center().gap(8).font_family(HEAD).text_size(18).text_color(C.aqua).child("＋ RECRUIT · NEW AGENT OR TERMINAL"));
    return v_flex().size_full().p(14).gap(8)
      .child(h_flex().gap(2).items_center().mb(6).children(collage("PARTY", 20)).child(div().w(10)).children(collage("& QUESTS", 20)))
      .child(v_flex().id("party-rows").flex_1().min_h(0).gap(8).overflow_y_scrollbar()
        .children(rows)
        .when(!(b?.party ?? []).length, (el) => el.child(div().py(6).text_size(12).text_color(C.muted).child(b ? "No agents in this space yet." : "Loading party…"))))
      .child(recruit);
  }

  quests() {
    const b = this.board();
    const w = Math.max(0, this.w - 36);
    const card = (c) => {
      const light = c.rank !== "!";
      return div().id(`q-${c.id}`).relative().h(CARD_H).w(w).flex_none().when(Boolean(c.target), (el) => el.cursor_pointer()).when(c.stale, (el) => el.opacity(0.6))
        .on_click(() => this.openMember(c.target))
        .child(slantBg(w, CARD_H, light ? C.white : C.glass, 12)).child(slantEdge(w, CARD_H, light ? C.white : C.aqua, 12))
        .child(h_flex().absolute().inset_0().pl(14).pr(16).gap(10).items_center()
          .child(div().relative().size(30).flex_none().child(star(30, RANK_COLOR[c.rank]))
            .child(div().absolute().inset_0().flex().items_center().justify_center().font_family(HEAD).text_size(14).text_color(c.rank === "!" ? C.ink : C.white).child(c.rank)))
          .child(v_flex().flex_1().min_w(0)
            .child(div().text_size(10).text_color(light ? "#c0244f" : C.aqua).truncate()
              .child(`FROM ${c.agentName} · ${ago(Date.now() - c.firstSeen)} · ${c.space}${c.stale ? " · OLD SESSION" : ""}`))
            .child(div().text_size(13).text_color(light ? C.ink : C.white).truncate().child(c.title)))
          .child(div().id(`ack-${c.id}`).px(6).text_size(14).text_color(light ? C.ink : C.aqua).hover((s) => s.text_color(C.accent)).cursor_pointer()
            .on_click((_e, cx) => {
              cx.stop_propagation();
              cx.spawn(async (cx) => {
                try { await this.store.writeAck(c.id, c.rev, Date.now()); this.ackError = null; }
                catch (e) { this.ackError = `Couldn't clear "${c.title}": ${String(e?.message ?? e)}`; }
                cx.notify();
              });
            })
            .child("✓ DISMISS")));
    };
    const cleared = (b?.cleared ?? []).slice(0, 8).map((c) => h_flex().gap(8).text_size(11).text_color(C.muted)
      .child(div().text_color(C.done).child("✓")).child(div().flex_1().min_w(0).truncate().child(c.title))
      .child(div().text_color(C.dim).child(`${c.agentName} · ${c.how === "acked" ? "you" : c.how}`)));
    return v_flex().id("quest-list").size_full().p(14).gap(8).overflow_y_scrollbar()
      .child(h_flex().gap(10).items_center().child(this.refreshButton()).child(div().flex_1())
        .child(div().relative().h(30).w(230).child(slantBg(230, 30, C.ink, 10))
        .child(div().absolute().inset_0().flex().items_center().justify_center().font_family(HEAD).text_size(20).child("YOUR NEXT MOVES"))))
      .children((b?.problems ?? []).map((p) => div().text_size(11).text_color(C.aqua).child(p)))
      .when(Boolean(this.ackError), (el) => el.child(div().text_size(11).text_color(C.s).child(this.ackError)))
      .children((b?.moves ?? []).map(card))
      .when(Boolean(b) && allClear(b), (el) => el.child(div().py(4).text_size(12).text_color(C.muted).child("Nothing needs you right now.")))
      .when(Boolean(b) && !allClear(b) && !(b.moves ?? []).length && b.dataOk, (el) => el.child(div().py(4).text_size(12).text_color(C.muted)
        .child([b.blocked?.length ? `Waiting on you in its terminal: ${b.blocked.join(", ")}.` : "", b.unreported?.length ? `No report yet from: ${b.unreported.join(", ")}.` : ""].filter(Boolean).join(" "))))
      .when((b?.cleared ?? []).length > 0, (el) => el.child(div().mt(8).font_family(HEAD).text_size(15).text_color(C.done).child("✓ CLEARED (24 H)")).children(cleared));
  }

  // Refresh: reload the board now, and ask every agent sitting at its prompt to re-check and re-post.
  // hc send waits for the user to pause typing and refuses blocked agents (never --force).
  refresh(cx) {
    const key = this.refreshKey(), now = Date.now(), space = activeSpace();
    const ags = agents(), terms = terminals();
    const plan = refreshPlan(allMembers(ags.filter((a) => sameSpace(space, a.space)), terms), navigatorOf(terms, space, ags), shared(key), now);
    if (plan.wait) return;
    if (plan.noNav) { this.refreshError = { space, msg: "Refresh needs exactly one Navigator in this space (☆ NAV), so it never prompts your own chat." }; cx.notify(); return; }
    this.refreshError = null;
    const state = { at: now, asked: plan.ask.length, skipped: plan.skipped.length, sending: plan.ask.length > 0 && this.fx.commands, errors: [] };
    setShared(key, state);
    if (!state.sending) return;
    cx.spawn(async (cx) => {
      const r = await sendRefresh(plan.ask, hc, REFRESH_PROMPT);
      setShared(key, { ...state, sending: false, asked: r.sent, skipped: state.skipped + r.skipped.length, errors: r.errors });
      cx.notify();
    });
  }

  refreshButton() {
    const r = shared(this.refreshKey()), left = r ? REFRESH_COOLDOWN_MS - (Date.now() - r.at) : 0;
    const label = left > 0 ? `↻ AGAIN IN ${Math.ceil(left / 60000)}m` : "↻ REFRESH";
    const err = this.refreshError?.space === activeSpace() ? this.refreshError.msg : null;   // shown only in the space it's about
    const status = err ? err : !r ? "Asks idle agents to re-check and re-post" : r.sending ? `asking ${r.asked}…`
      : `refreshed ${ago(Date.now() - r.at)}${ago(Date.now() - r.at) === "now" ? "" : " ago"} · asked ${r.asked}, skipped ${r.skipped} busy${r.errors.length ? ` · ${r.errors.length} failed` : ""}`;
    return h_flex().gap(8).items_center().min_w(0)
      .child(div().id("refresh").px(8).py(2).flex_none().font_family(HEAD).text_size(14).bg(left > 0 ? C.glass : C.accent)
        .text_color(left > 0 ? C.dim : C.white).when(left <= 0, (el) => el.cursor_pointer())
        .on_click((_e, cx) => this.refresh(cx)).child(label))
      .child(v_flex().min_w(0).child(div().text_size(10).text_color(C.muted).truncate().child(status))
        .children((r?.errors ?? []).slice(0, 3).map((e) => div().text_size(10).text_color(C.s).truncate().child(e))));
  }

  memberBar() {
    const addr = focused()?.agent, a = agents().find((x) => x.address === addr);
    const btn = (id, label, act) => div().id(id).px(8).py(2).bg(C.accent).font_family(HEAD).text_size(13).cursor_pointer().on_click(act).child(label);
    return h_flex().size_full().px(10).gap(8).items_center().bg(C.glass).border_b(1).border_color(C.aqua)
      .when(Boolean(a), (el) => el.child(this.portrait(a.app, a.program, 24)))
      .child(div().font_family(HEAD).text_size(17).child(a ? a.tab_name || a.address : "No agent picked"))
      .child(div().flex_1().text_size(11).text_color(C.muted).truncate().child(a ? `${a.program?.name ?? a.app ?? ""} · live terminal` : ""))
      .when(Boolean(a), (el) => el.child(btn("open-tab", "↗ OPEN AS TAB", () => {
        if (!this.fx.commands || !inParty()) return;
        run("layout.select", { stack: "views", child: "main" });
        run("pane.focus", { terminal: addr });
      })))
      .child(div().id("member-close").px(6).text_color(C.muted).cursor_pointer().hover((s) => s.text_color(C.white))
        .on_click(() => { if (this.fx.commands && inParty()) run("layout.select", { stack: "board-right", child: "quests" }); }).child("✕"));
  }

  navBar() {
    const nav = this.nav(), node = findNode(layout(), "nav"), big = (node?.size?.px ?? NAV_SMALL) > NAV_SMALL;
    const label = { ok: `NAVIGATOR · ${nav.name ?? ""}`, none: "PICK A NAVIGATOR: tap ☆ NAV on a party row", gone: "NAVIGATOR UNAVAILABLE (its terminal ended): pick one with ☆ NAV", dup: `${nav.count} NAVIGATORS LABELLED: pick one with ☆ NAV` }[nav.state] ?? "NAVIGATOR";
    return h_flex().size_full().px(10).gap(8).items_center().bg(C.glass).border_b(1).border_color(C.aqua)
      .child(div().flex_1().min_w(0).truncate().font_family(HEAD).text_size(16).child(label))
      .when(Boolean(nav.error), (el) => el.child(div().max_w(320).truncate().text_size(11).text_color(C.s).child(`Couldn't switch the box: ${nav.error}`)))
      .child(div().id("nav-expand").px(8).py(2).bg(C.accent).font_family(HEAD).text_size(13).cursor_pointer()
        .on_click(() => { if (this.fx.commands && inParty()) run("layout.resize", { id: "nav", px: big ? NAV_SMALL : NAV_BIG }); })
        .child(big ? "⤡ SMALLER" : "⤢ FULL CHAT"));
  }

  // The board / terminals switch for the top bar (the layout's "views" stack).
  viewSwitch() {
    const onBoard = findNode(layout(), "views")?.active === "board";
    const seg = (id, label, on, child) => div().id(id).px(10).h(24).flex().items_center().text_size(11.5).cursor_pointer()
      .bg(on ? C.accent : C.ink).text_color(on ? C.white : C.aqua)
      .on_click(() => { if (this.fx.commands) run("layout.select", { stack: "views", child }); }).child(label);
    return h_flex().size_full().items_center().justify_center()
      .child(h_flex().rounded(6).overflow_hidden().border_1().border_color(C.glassEdge)
        .child(seg("view-board", "★ PARTY BOARD", onBoard, "board")).child(seg("view-main", "▣ TERMINALS", !onBoard, "main")));
  }

  navPic() {
    if (!ART.navigator) return div().size_full();
    return div().size_full().flex().items_end().justify_center().child(image(ART.navigator).size(Math.min(this.w || 130, 150)));
  }

  navEmpty() {
    const nav = this.nav();
    return div().size_full().flex().items_center().justify_center().bg(C.glass).text_size(13).text_color(C.muted)
      .child(nav.state === "gone" ? "The Navigator's terminal has ended. Pick a new one with ☆ NAV." : "No Navigator yet. Pick your main Claude Code with ☆ NAV on its party row.");
  }
}
