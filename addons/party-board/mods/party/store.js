// Party Board files: reports (written by `quest`), the user's acks, and the card history. All disk
// access goes through `io` so node tests can fake it; main.js passes Herdr's fs functions.
//   io = { readDir, exists, readFile, writeFile(path, text, expected), mkdir, remove }
import { parseReport, validHistory } from "./model.js";

const TMP_MAX_AGE = 3600_000;
const EMPTY_HISTORY = () => ({ v: 1, cards: {}, cleared: {} });
const safe = (id) => id.replaceAll("/", "_");

export function createStore(io, dir) {
  let historyText = null;   // what history.json held when last read (the write snapshot)
  let historyLocked = false;   // true while history.json couldn't be read or backed up: never overwrite it

  // A missing folder is created (first run); a folder that exists but can't be read is an error,
  // so the board says "data unavailable" instead of an empty all-clear.
  async function names(sub, errors) {
    try { return await io.readDir(`${dir}/${sub}`); }
    catch (e) {
      if (await io.exists(`${dir}/${sub}`).catch(() => true)) { errors.push(`board data unavailable: ${sub} (${String(e?.message ?? e)})`); return []; }
      await io.mkdir(`${dir}/${sub}`, { recursive: true }).catch((m) => errors.push(`board data unavailable: ${sub} (${String(m?.message ?? m)})`));
      return [];
    }
  }

  async function cleanTmp(sub, list, now) {
    for (const n of list) {
      const ms = Number(/\.tmp-(\d+)-/.exec(n)?.[1]);
      if (n.startsWith(".") && Number.isFinite(ms) && now - ms > TMP_MAX_AGE) await io.remove(`${dir}/${sub}/${n}`).catch(() => {});
    }
  }

  // A broken history is set aside (never silently lost) and the board starts a fresh one.
  async function keepBad(text, now, errors) {
    const name = `history.bad-${now}.json`;
    try {
      await io.writeFile(`${dir}/${name}`, text, null);
      errors.push(`history.json: unreadable, kept as ${name}, starting fresh`);
    } catch (e) {
      historyLocked = true;   // the original stays the only copy: don't replace it
      errors.push(`board data unavailable: history.json is broken and could not back up (${String(e?.message ?? e)})`);
    }
  }

  return {
    async load(now) {
      const errors = [], reports = [], acks = {};
      const rep = await names("reports", errors);
      await cleanTmp("reports", rep, now);
      for (const n of rep.filter((x) => x.endsWith(".json") && !x.startsWith("."))) {
        try {
          const raw = await io.readFile(`${dir}/reports/${n}`), r = parseReport(raw);
          if (r.ok) reports.push({ ...r.report, file: n, raw }); else errors.push(`reports/${n}: ${r.error}`);
        } catch (e) { errors.push(`reports/${n}: ${String(e?.message ?? e)}`); }
      }
      for (const n of (await names("acks", errors)).filter((x) => x.endsWith(".json") && !x.startsWith("."))) {
        try {
          const a = JSON.parse(await io.readFile(`${dir}/acks/${n}`));
          const id = typeof a.id === "string" ? a.id : n.slice(0, -5);
          if (Number.isInteger(a.rev) && Number.isFinite(a.at)) acks[id] = { rev: a.rev, at: a.at };
        } catch { errors.push(`acks/${n}: unreadable`); }
      }
      let history = EMPTY_HISTORY();
      historyLocked = false;
      if (await io.exists(`${dir}/history.json`).catch(() => false)) {
        let text;
        // A failed READ is not a broken file: keep the real one untouched until it reads again.
        try { text = await io.readFile(`${dir}/history.json`); }
        catch (e) { historyLocked = true; errors.push(`board data unavailable: history.json could not be read (${String(e?.message ?? e)})`); }
        if (typeof text === "string") {
          historyText = text;
          let h = null;
          try { h = JSON.parse(text); } catch { /* broken JSON: handled below */ }
          if (validHistory(h)) history = h; else await keepBad(text, now, errors);
        }
      } else historyText = null;
      return { reports, acks, history, errors };
    },

    /** Writes only when the history changed; false on a conflicting write (recomputed next cycle). */
    async saveHistory(history) {
      if (historyLocked) return false;
      const text = JSON.stringify(history);
      if (text === historyText) return true;
      try { await io.writeFile(`${dir}/history.json`, text, historyText); historyText = text; return true; }
      catch { return false; }
    },

    /** Moves an ended conversation's report to archive/ (Herdr fs has no rename: copy, then remove).
     *  `expected` is the text the board judged; a changed or missing file is left alone. True only when
     *  the report was removed. */
    async archive(file, expected, now) {
      if ((await io.readFile(`${dir}/reports/${file}`)) !== expected) return false;
      await io.mkdir(`${dir}/archive`, { recursive: true });
      await io.writeFile(`${dir}/archive/${file}.${now}`, expected, null);
      // shortcut: Herdr fs has no conditional delete, so a publish landing between this re-read and the
      // remove is lost (tiny window; an ended process can't publish under this name). Upgrade if fs gains rename.
      if ((await io.readFile(`${dir}/reports/${file}`)) !== expected) return false;
      await io.remove(`${dir}/reports/${file}`);
      return true;
    },

    async writeAck(id, rev, now) {
      const path = `${dir}/acks/${safe(id)}.json`;
      await io.mkdir(`${dir}/acks`, { recursive: true });
      const current = (await io.exists(path)) ? await io.readFile(path) : null;
      await io.writeFile(path, JSON.stringify({ id, rev, at: now }), current);
    },
  };
}

/** Re-runs `watch(path)` forever: each resolve is a change; failures back off 2 s → 30 s and are
 *  reported through onError (null once it works again), so the board can say "data unavailable". */
export async function watchLoop(watch, path, { onChange, onError, sleep, stopped }) {
  let delay = 2000;
  while (!stopped()) {
    try {
      await watch(path);
      delay = 2000;
      onError(null);
      onChange();
    } catch (e) {
      if (stopped()) break;
      onError(e);
      await sleep(delay);
      delay = Math.min(delay * 2, 30_000);
    }
  }
}
