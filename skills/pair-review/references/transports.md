# Reaching the other agent

## hc (Herdr Core)

`hc` runs programs and coding agents in terminals that stay alive. `hc --help` is the authority.

```sh
hc ls                                   # find an idle reviewer you started (agent: codex / claude-code)
hc run --bg --name codex-review codex --no-daemon   # start one if none (Codex needs --no-daemon under hc)
hc run --bg --name claude-review claude             # when Codex is the author
hc send <terminal> "Read <brief path> and answer it."
hc wait <terminal> --timeout 900        # until it stops working; use this, not sleep
hc read <terminal>                      # its screen; prefer the answer file
```

Fresh session for a plan review: `hc send <terminal> "/new"` before the brief.

## Herdr panes (HERDR_ENV=1)

```sh
herdr agent list                                    # reuse an idle agent you started, named codex-*
herdr pane split --current --direction right --cwd "$PWD" --no-focus   # "down" if the pane is narrow
herdr agent start codex-discuss --kind codex --pane <new pane id>
herdr agent prompt codex-discuss "Read <brief path> and answer it." --wait --timeout 900000
herdr agent read codex-discuss --source recent-unwrapped --lines 400
```

Run `herdr <group>` (for example `herdr agent`) to see the installed syntax. Never run bare
`herdr`: it opens the app.

## Manual

No Herdr: ask the user to open the other agent in a second terminal in the same folder and paste
"Read <brief path> and answer it." Wait for them to say it is done, then read the answer file.
