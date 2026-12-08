# Changes

## 0.1.0 (unreleased)

- First version.
- Install check (Claude Code 2.x, Codex CLI 0.173): from a local clone, Claude Code reads the
  folder in place; Codex copies it into its plugin cache, so after editing run
  `scripts/dev-refresh.sh`. Installs from GitHub update with each agent's normal plugin update.
- Clean install from the clone into throwaway Claude Code and Codex homes passes
  (`tests/clean-install.sh`); the real agent configuration is checked unchanged.
