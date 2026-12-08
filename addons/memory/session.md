<!-- agent-pair-workflow:memory -->
## Shared preferences

`~/.agents/memory/preferences.md` (below) is the user's coding memory, shared by Claude Code and
Codex. Never edit it: a weekly distiller is its only writer. When the user states a lasting
preference ("from now on...", "I prefer..."), create a new file
`~/.agents/memory/inbox/<YYYYMMDD-HHMMSS>-<claude|codex>.md.tmp` holding one line,
`- [global|project:<name>] <preference>`, rename it to drop `.tmp`, and tell the user. Never edit
an existing inbox file. Project-only facts go in project memory instead.
