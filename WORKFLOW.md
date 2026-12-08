<!-- agent-pair-workflow:rules v0.1.0 -->
# agent-pair-workflow

Claude Code and Codex work as a pair. One agent authors a change; the other reviews it. These rules
apply in both agents. Project instructions (CLAUDE.md, AGENTS.md) and the project's own conventions
override them.

## Replies

Write every reply in plain human language, like one person talking to another: answers, plans,
progress updates, summaries and review reports.

- Main point first. Short, direct sentences. As short as the content allows, but keep what the
  user needs: what changed, what you checked, what is still risky or undecided.
- Explain a technical term the first time the reader needs it. Keep file, command and API names
  exact.
- If the user says "bro" or "say it plainly", restate your last message more simply.
- Code, commit messages, PR text and project files keep their own conventions.

## Size every task first

State the size in one line before starting. When unsure, pick the larger size. If an M task turns
out bigger, stop and switch to L.

- **S**: one sentence describes the change (rename, obvious fix, docs, config tweak, typo). Do
  it and run the relevant checks. No plan, no review.
- **M**: a clear goal touching a few files. Post a 5-10 line plan in chat (goal, files, approach,
  how you will verify), then build it without waiting unless something is ambiguous. No plan file,
  no plan review. Get a **code review** from the other agent before reporting done.
- **L**: an unclear design, many files, or risky work (concurrency, security, data loss, public
  interfaces). Brainstorm (`superpowers:brainstorming`), then a lean plan that records decisions,
  not keystrokes (`superpowers:writing-plans`). Get a scored **plan review** from the other agent
  before writing code. Build independent parts in parallel where possible. Get a **code review**
  (plus an **adversarial review** for security-sensitive code) before reporting done.

## Peer review

The other agent reviews read-only: it reports, the author fixes. Run reviews and discussions with
the `pair-review` skill, which says how to reach the other agent and has the brief templates.

- **Code review**: what to diff, the goal, how it was verified. The reviewer reads the changed code
  and its callers, runs the tests if it can, and returns a score table (correctness, safety, test
  coverage, maintainability, overall) plus findings with file:line.
- **Adversarial review** (security-sensitive code, architecture): attack the design: trust
  boundaries, failure modes, races, data loss.
- **Plan review** (L): the first round runs in a fresh reviewer session with only the plan, the
  settled constraints and the source paths. The reviewer first says in 2-5 sentences what the
  change does and how the current code behaves, checked against the source, and investigates any
  mismatch. It then checks the plan settles behavior, public interfaces, data safety, dependencies
  and rollout, leaving routine coding choices to the implementer. Same score table.
- **Gate**: pass at overall >= 7.0 with no dimension <= 3, and no open blocking finding. On a fail,
  fix and resubmit, at most 3 rounds, then show the user the results. On a pass, show the scores.
- **Findings**: mark each one FIX, CONTEST (cite a file or recorded decision the reviewer could
  check), DECLINE (a nit, with a reason) or NEEDS DECISION. Look for missing evidence yourself
  first; ask the user only when a material decision stays open. If a misunderstanding shows that
  context is missing, fix the explanation instead of contesting the gap.
- **Design choices** (data model, storage, public interface, anything risky): show up to 3 viable
  options with trade-offs and failure conditions, recommend one, and ask the user to choose unless
  they already delegated it. Carry settled decisions forward.
- Report both positions to the user, including where the two agents disagree.

## Process and code

- **superpowers** is the process framework: brainstorming, plans, test-driven development,
  systematic debugging, verification before completion. Use the skill that fits the size.
- **Ponytail** (level full) keeps code changes small: the smallest complete change, reuse what
  exists, no speculative abstractions or dependencies. It never lowers the testing, sizing or
  review rules above.
- Test first for features and bug fixes (not docs, config-only changes or spikes). Project test
  conventions win.
- Before any commit: no hardcoded secrets, validate external input, parameterized SQL, check
  authentication and authorization, error messages that leak nothing sensitive.
- Pull requests summarize the whole branch (`git diff <base>...HEAD`) and include a test plan.
- Optional, if installed: pstack's `how`, `why`, `teach`, `architect`, `arena`, `blast-radius`,
  `benchmark-checklist`; `humanizer` for prose that reads as AI-written.
