# Party Board (optional)

A board in the [Herdr](https://herdr.dev) app that shows your agents as a party and the cards
only you can act on: approvals, decisions, heads-ups. Each agent posts a short report at the end
of every turn with `quest publish`, so when you come back you see what each one did and what it
needs from you, without reading every terminal.

## What it needs

- The Herdr app (the board is a Herdr app mod) and Herdr Core's `hc` (agents run in its terminals).
- Node.js (for `quest`).
- The agent-pair-workflow plugin, which adds the reminder hooks and tells agents how to post.

## Install

```sh
sh addons/party-board/install.sh            # add --dry-run to see what it would do
```

It copies the `party` mod into the Herdr app's mods folder, adds the `party` layout if you have
none, and links `quest` into `~/.local/bin`. Then switch the Herdr app to the "party" layout.
In Codex, trust the plugin's hooks the first time (`/hooks`).

The hooks do nothing unless the agent runs in a Herdr terminal (`HC_TERMINAL_ID` is set) and
`quest` is on your PATH, so the plugin is quiet without this add-on.

## How agents use it

```sh
echo '{"summary":"Migrated the db","cards":[{"key":"db-push","rank":"S","title":"Approve the db push"}],"resolved":[]}' | quest publish
quest clear     # nothing needs you
```

Ranks: `S` blocked on you, `A` needed soon, `!` a heads-up. Each publish is the agent's full list.
If an agent ends a turn without posting, the Stop hook asks it once.

## Portraits

The board shows each agent's name and program icon. To add pictures, drop PNGs named
`claude.png`, `codex.png` and `navigator.png` into `mods/party/art/` in the Herdr app folder.
