# agent-pair-workflow

Claude Code and Codex working as a pair. Every task gets a size first, and the size decides how
much planning and review it needs. One agent writes the change, the other reviews it read-only
and scores it, and nothing is reported done until the review passes.

This is the workflow I ([Shaun Liew](https://github.com/shaunliew)) use every day. My own machine
runs from this repo, so what you install is what I run.

## How it works

| Size | When | What happens |
|---|---|---|
| **S** | One sentence describes it: a rename, an obvious fix, a typo | Do it, run the checks. No plan, no review |
| **M** | A clear goal touching a few files | A 5-10 line plan in chat, build, then a code review by the other agent |
| **L** | Unclear design, many files, or risky work | Brainstorm, write a plan, the other agent reviews and scores the plan, build, then a code review |

The review loop:

1. The author writes a short brief to a file: what changed, how it was checked, what to look at.
2. The other agent reads the code, runs the tests if it can, and returns a score table
   (correctness, safety, test coverage, maintainability, overall) and findings with file:line.
3. It passes at **7.0 overall with no score at 3 or below** and no blocking finding left open.
   Otherwise the author fixes and sends it back, at most 3 rounds.
4. The author marks every finding **FIX**, **CONTEST** (with evidence the reviewer can check),
   **DECLINE** (a nit, with a reason) or **NEEDS DECISION** (only you can answer it).
5. You get both positions, including where the two agents disagree.

Plan reviews start in a fresh reviewer session, and the reviewer must first explain in its own
words what the change does and how the code behaves today. That catches a plan built on a wrong
idea of the code before any code is written.

The agents also answer in plain language: main point first, short sentences, technical terms
explained. Say "bro" and they restate their last message more simply.

The full rules are in [`WORKFLOW.md`](WORKFLOW.md). The plugin loads them into every session of
both agents, so Claude Code and Codex always follow the same text.

## Install

You need Claude Code, the Codex CLI, and the two plugins this workflow is built on:
[superpowers](https://github.com/obra/superpowers) (the process: brainstorming, plans,
test-driven development, debugging) and [Ponytail](https://github.com/DietrichGebert/ponytail)
(keeps every change as small as it can be).

**Claude Code**

```text
/plugin install superpowers@claude-plugins-official
/plugin marketplace add DietrichGebert/ponytail
/plugin install ponytail@ponytail
/plugin install agent-pair-workflow --marketplace shaunliew/agent-pair-workflow
```

**Codex**

```sh
codex plugin marketplace add DietrichGebert/ponytail
codex plugin add ponytail@ponytail
codex plugin marketplace add shaunliew/agent-pair-workflow
codex plugin add agent-pair-workflow@agent-pair-workflow
```

Install superpowers in Codex from the official plugin list (`/plugins`, search "superpowers").
Then open `/hooks` in Codex, trust the plugins' hooks, and start a new session.

To check it worked, ask either agent: "What are the task sizes in agent-pair-workflow?"

## How the two agents reach each other

When a review is due, the `pair-review` skill picks the first way that works:

- **[Herdr](https://herdr.dev) Core (`hc`)**: the reviewer runs in a terminal that stays alive,
  and you can watch the two agents talk and join in.
- **Herdr panes** (`herdr agent ...`): the same, in a Herdr workspace.
- **By hand**: open the other agent in a second terminal; the author writes the brief to a file
  and tells you what to paste.

## Add-ons (optional)

- **[Party Board](addons/party-board/README.md)**: a board in the Herdr app showing each agent
  and the cards only you can act on (approvals, decisions, heads-ups). Agents post with
  `quest publish` at the end of every turn. Needs the Herdr app and Node.js.
- **[Shared memory](addons/memory/README.md)**: one preferences file loaded into both agents,
  updated weekly by a distiller that reads how you actually work. Needs Python 3 and git; the
  distiller calls the `claude` CLI once a week, which uses your Claude plan.

Each has its own `install.sh`. Without them, the plugin's hooks stay quiet.

## Working on it

```sh
sh tests/run.sh               # every test, including a privacy scan and a clean install
sh scripts/dev-refresh.sh     # after editing a local clone: Codex keeps a copy, this refreshes it
```

## Credits

Built on [superpowers](https://github.com/obra/superpowers) by Jesse Vincent and
[Ponytail](https://github.com/DietrichGebert/ponytail) by Dietrich Gebert. The optional toolbox
skills it names come from [pstack](https://github.com/michael-denyer/pstack-claude) (Lauren Tan's
pstack, ported by Michael Denyer). Party Board is a mod for the [Herdr](https://herdr.dev) app.

## License

MIT. See [LICENSE](LICENSE).
