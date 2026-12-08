---
name: pair-review
description: Use when starting a code review, adversarial review, plan review, second opinion or discussion with the other coding agent (Claude Code with Codex, or Codex with Claude Code), as the agent-pair-workflow rules require for M and L tasks.
---

# Pair review

You are the author. The other agent reviews read-only and reports; you fix. The gate, the finding
marks and when each review is due are in the workflow rules (WORKFLOW.md, injected at session
start). This skill is how to run one.

## Steps

1. **Pick the transport**, first that works (details: `references/transports.md`):
   - `hc` on PATH: Herdr Core terminals.
   - `HERDR_ENV=1` and `herdr` on PATH: Herdr panes.
   - Neither: manual. Ask the user to open the other agent in a second terminal.
2. **Reuse** an idle reviewer terminal you started earlier for this task. Never prompt a terminal
   the user is typing in, and never answer the other agent's approval prompts without asking the
   user. Plan reviews start in a fresh session (send `/new` first, or start a new terminal).
3. **Write the brief** to a file in a temp or scratch folder, from `references/briefs.md`: context,
   paths to read, your position, the exact questions, and where to write the answer.
4. **Send** "Read <brief path> and answer it.", **wait** for the reviewer to finish, then **read the
   answer file**. Ask for long answers in a file: a terminal's scrollback cuts them off.
5. **Mark every finding** FIX, CONTEST, DECLINE or NEEDS DECISION. Fix the FIX ones, then send a
   follow-up round to the same reviewer saying what changed. At most 3 rounds.
6. **Report to the user**: the score table, what you fixed, and where you and the reviewer still
   disagree. Leave the reviewer's terminal open.
