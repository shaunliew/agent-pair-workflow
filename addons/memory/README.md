# Shared memory (optional)

One preferences file that both Claude Code and Codex load at the start of every session, kept up
to date by a weekly distiller that learns from how you actually work.

- `~/.agents/memory/preferences.md`: your preferences. You edit the top sections; the distiller
  only writes inside its managed "Learned" section.
- `~/.agents/memory/inbox/`: when you state a lasting preference ("from now on..."), the agent
  writes it here as one small file. Nothing races, because each entry is its own file.
- The distiller (weekly): reads your own messages from the last week of Claude Code and Codex
  sessions plus the inbox, asks Claude for evidence-backed changes, checks them, commits
  `preferences.md` to a local git repo, and removes the merged inbox entries. Lines about
  permissions, tools or running software are never applied; they go to `distill/review.md` for
  you to decide.

## What it needs

- Python 3 and git. The `claude` CLI (Claude Code): the distiller calls it once a week, which uses
  your Claude plan (capped at $0.50 a run).
- macOS for the automatic weekly job (launchd). Elsewhere, the installer prints a cron line.

## Install

```sh
sh addons/memory/install.sh            # --dry-run to see what it would do, --no-schedule to skip the job
```

An existing `preferences.md` or memory repo is kept as it is. Run once by hand to try it:

```sh
python3 -I ~/.agents/memory/distill/distill.py --dry-run
```
