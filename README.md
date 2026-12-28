# TrajPrune

[![CI](https://github.com/rshu/TrajPrune/actions/workflows/ci.yml/badge.svg)](https://github.com/rshu/TrajPrune/actions/workflows/ci.yml)
[![GitHub Release](https://img.shields.io/github/v/release/rshu/TrajPrune?color=0d9488&logo=github)](https://github.com/rshu/TrajPrune/releases)
[![PyPI](https://img.shields.io/pypi/v/trajprune?color=2563eb&logo=pypi&logoColor=white)](https://pypi.org/project/trajprune/)
[![Downloads](https://img.shields.io/pepy/dt/trajprune?color=d946ef)](https://pepy.tech/projects/trajprune)
[![Homebrew](https://img.shields.io/badge/Homebrew-rshu%2Ftrajprune-f59e0b?logo=homebrew&logoColor=white)](https://github.com/rshu/homebrew-trajprune)
[![License: MIT](https://img.shields.io/badge/License-MIT-64748b)](https://github.com/rshu/TrajPrune/blob/main/LICENSE)

Inspect, filter, and safely prune local coding-agent sessions across **OpenCode (1.x & 2.x)**, **Claude Code**, **OpenAI Codex**, **DeepSeek Harness**, **Cursor / Grok Build**, **Antigravity**, and **Pi** in a single local Web UI and CLI. Built with zero native SQLite dependencies (`node:sqlite` on Node.js 22.5+ or `bun:sqlite` on Bun).

![TrajPrune demo showing 7-agent collapsible sidebar, unified footprint overview, split-pane Pi session peek, Clean by Project view, maintenance modal with 1-click backup restore, and light theme](https://raw.githubusercontent.com/rshu/TrajPrune/main/docs/assets/demo.gif)

## Install

### PyPI (`uvx` / `pip` / `pipx`)

Ships with a bundled Node.js runtime (`nodejs-wheel-binaries>=22.5`), so no separate Node.js installation is required.

```sh
# Run without installing
uvx trajprune

# Or install globally
pip install trajprune
```

### Homebrew (macOS & Linux)

Register the tap once, trust the formula on Homebrew 6 or later, then install:

```sh
brew tap rshu/trajprune
brew trust --formula rshu/trajprune/trajprune
brew install trajprune
```

Upgrade later with `brew update && brew upgrade trajprune`.

### GitHub Releases

Download `trajprune-vX.Y.Z.tar.gz` and `SHA256SUMS.txt` from [Releases](https://github.com/rshu/TrajPrune/releases), verify the checksum, and run with Node.js 22.5+ or Bun:

```sh
tar -xzf trajprune-vX.Y.Z.tar.gz
node trajprune-vX.Y.Z/dist/server/cli.js
```

### From source

```sh
git clone https://github.com/rshu/TrajPrune.git
cd TrajPrune
bun install && bun run build
node dist/server/cli.js
```

## Quickstart

```sh
# Launch the local Web UI on http://127.0.0.1:4317
trajprune

# Scope directly to the current project directory
trajprune --project .

# Try safely with synthetic multi-agent demo data
trajprune --demo

# Override default agent directories or port
trajprune --opencode-dir ~/.local/share/opencode --claude-dir ~/.claude --codex-dir ~/.codex --dsh-dir ~/.dsh --grok-dir ~/.grok --antigravity-dir ~/.gemini/antigravity --pi-dir ~/.pi/agent --port 4317
```

Run `trajprune --help` for all CLI flags.

## Supported Agents

| Agent | Default Path | What TrajPrune Manages | Always Protected |
| :--- | :--- | :--- | :--- |
| <img src="https://raw.githubusercontent.com/rshu/TrajPrune/main/docs/assets/logos/opencode.svg" width="16" height="16" align="absmiddle" alt="" /> **OpenCode** (1.x & 2.x) | `~/.local/share/opencode` | Legacy JSON `storage/`, `opencode.db` (v1 & v2 tables + `event` log), orphan events, logs, `VACUUM` | Global & project event aggregates |
| <img src="https://raw.githubusercontent.com/rshu/TrajPrune/main/docs/assets/logos/claude.svg" width="16" height="16" align="absmiddle" alt="" /> **Claude Code** | `$CLAUDE_CONFIG_DIR` or `~/.claude` | Full session cleanup or non-destructive bloat pruning (`subagents/`, `tool-results/`), orphan envs/history, caches | `memory/`, PID-locked active sessions |
| <img src="https://raw.githubusercontent.com/rshu/TrajPrune/main/docs/assets/logos/codex.svg" width="16" height="16" align="absmiddle" alt="" /> **Codex** (CLI & Desktop) | `$CODEX_HOME` or `~/.codex` | Versioned SQLite DBs, `.jsonl`/`.jsonl.zst` rollouts (including rotated segments), visualizations/images, subagent & Guardian filters, `VACUUM` | `memories/`, `memories_*.sqlite`, `worktrees/` |
| <img src="https://raw.githubusercontent.com/rshu/TrajPrune/main/docs/assets/logos/deepseek.svg" width="16" height="16" align="absmiddle" alt="" /> **DeepSeek Harness** | `$DSH_HOME` or `~/.dsh` | Zstd/plain `.jsonl` transcripts (`v0`–`v4`), subagent hierarchy, projection caches, superseded generations, empty workspaces | `.credentials.yaml`, `skills/`, `plugins/`, `profiles/`, `dsh-runtimes/` |
| <img src="https://raw.githubusercontent.com/rshu/TrajPrune/main/docs/assets/logos/cursor.svg" width="16" height="16" align="absmiddle" alt="" /> **Cursor / Grok Build** | `~/.grok`, `~/Library/Application Support/Cursor`, `~/.cursor` | Grok Build daemon SQLite sessions, Cursor IDE `state.vscdb` composers & empty drafts, Cursor CLI `store.db`, migrated duplicate detection, shared transcripts & `VACUUM` | `settings.json`, `extensions/`, `skills-cursor/`, `byok.json`, `empty-state-draft` |
| <img src="https://raw.githubusercontent.com/rshu/TrajPrune/main/docs/assets/logos/antigravity.svg" width="16" height="16" align="absmiddle" alt="" /> **Antigravity** | `$ANTIGRAVITY_HOME` or `~/.gemini/antigravity` | Per-conversation SQLite/PB trajectories (`conversations/`), `brain/` transcripts & step-log caches, `conversation_summaries.db` (FTS5 + parent links), `annotations/`, `presence/`, `VACUUM` | `builtin/`, `bin/`, `mcp/`, `plugin_data/`, `installation_id`, live running chats |
| <img src="https://raw.githubusercontent.com/rshu/TrajPrune/main/docs/assets/logos/pi.svg" width="16" height="16" align="absmiddle" alt="" /> **Pi** (`pi-coding-agent`) | `$PI_CODING_AGENT_DIR` or `~/.pi/agent` | Tree-structured `v1`–`v3` JSONL sessions (active-branch peek, compactions, forks, `edit` diffs, custom `sessionDir`), empty project folders, `pi-debug.log` | `auth.json`, `settings.json`, `extensions/`, `skills/`, `bin/`, `git/`, live `PI_SESSION_ID` sessions |

See [docs/storage.md](https://github.com/rshu/TrajPrune/blob/main/docs/storage.md) for detailed storage schemas, tables, and maintenance actions.

## Safety

- **Local-only:** binds strictly to `127.0.0.1` with host/origin validation and a per-session CSRF token.
- **Live-session guards:** detects running agent processes (plus active Claude PID locks, Grok Build daemon PID, live Antigravity `CASCADE_RUN_STATUS_RUNNING` conversations, and active Pi `PI_SESSION_ID` sessions) before mutating data.
- **Automatic backups & 1-click restore:** snapshots affected files to `.trajprune-backups/` before destructive operations, with 1-click restore from the post-delete toast or Maintenance modal and selective per-agent backup cleanup.

## Development

```sh
bun install
bun run dev:server   # local API server (watch mode)
bun run dev:web      # Vite dev server (proxies /api -> 127.0.0.1:4317)
bun run typecheck && bun run test
```

See [docs/releasing.md](https://github.com/rshu/TrajPrune/blob/main/docs/releasing.md) for the GitHub Release, PyPI, and Homebrew release process.

## License

MIT
