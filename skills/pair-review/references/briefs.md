# Brief templates

Every brief ends with: "Write the whole answer to <answer path>, then say done." Reviews are
read-only: the reviewer changes nothing but the answer file.

Score table, for every review:

| Dimension | Score /10 |
|---|---:|
| Correctness | |
| Safety | |
| Test coverage | |
| Maintainability | |
| **Overall** | |

Pass: overall >= 7.0, no dimension <= 3, no open blocking finding.

## Code review

- What to diff: `git diff HEAD` plus untracked files for uncommitted work, or
  `git diff <base>...HEAD` for a branch.
- The goal of the change, and how you verified it (commands and results).
- Ask: read the changed code and its callers, run the tests if you can, return the score table
  and actionable findings with file:line, most severe first.

## Adversarial review

For security-sensitive code or architecture. Same inputs as a code review; ask the reviewer to
attack the design instead: trust boundaries, failure modes, races, data loss. Same table.

## Plan review (L tasks)

Fresh reviewer session, no chat history. Give only the plan path, the settled constraints and the
source paths. Ask, in order:

1. In 2-5 sentences, what the change does and how the current code behaves, checked against the
   source. Investigate any mismatch between that, the plan and the source; report the underlying
   error or missing explanation.
2. Does the plan settle behavior, public interfaces, data safety, dependencies and rollout?
   Routine coding choices stay with the implementer.
3. The score table and findings with plan section or file:line.

Later rounds go to the same reviewer: "Round N: I marked findings <list>; changes are <where>.
Re-score the same way."

## Discussion or second opinion

Context, file paths to read, your current position, the exact questions. Ask for its position and
where it disagrees with yours, not a score.
