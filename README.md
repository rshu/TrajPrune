# TrajPrune (`trajprune`)

[![CI](https://github.com/rshu/TrajPrune/actions/workflows/ci.yml/badge.svg)](https://github.com/rshu/TrajPrune/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.5-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Bun](https://img.shields.io/badge/bun-compatible-fbf0df?logo=bun&logoColor=14151a)](https://bun.sh/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![SQLite](https://img.shields.io/badge/SQLite-zero--native--deps-003B57?logo=sqlite&logoColor=white)](#supported-coding-agents--storage-formats)
[![License: MIT](https://img.shields.io/badge/License-MIT-f59e0b.svg)](LICENSE)

A local Web UI and CLI to **inspect, filter by flexible date ranges, prune subagent bloat, and safely clean up local coding agent sessions**—supporting **OpenCode (1.x & 2.x)**, **Claude Code (1.x & 2.x)**, and **OpenAI Codex (CLI & Desktop)** side by side.

Built with **zero native SQLite compilation dependencies** (uses built-in `bun:sqlite` on Bun or `node:sqlite` on Node.js 22.5+).

## Supported Coding Agents & Storage Formats

| Agent / Generation | Location / Schema | What gets cleaned |
| :--- | :--- | :--- |
| **OpenCode Early 1.x (JSON)** | `~/.local/share/opencode/storage/` (`session/`, `message/`, `part/`, `session_diff/`) | Session JSON, message folder, per-message `part/` folders, `session_diff/<id>.json`, empty parent dirs |
| **OpenCode Later 1.x (SQLite v1)** | `opencode.db` (`session`, `message`, `part`, plus `todo`/`session_share` if present) | Cascading transactional deletes across v1 tables via runtime schema introspection |
| **OpenCode 2.x (SQLite v2)** | `opencode.db` (`session_v2`, `session_message`, `session_part`, `event` + `event_sequence`) | Cascading deletes across v2 tables **plus** matching `event` / `event_sequence` rows (`aggregate_id`) and orphaned session event cleanup |
| **Claude Code (1.x & 2.x)** | `~/.claude/projects/<encoded-cwd>/` (or `$CLAUDE_CONFIG_DIR`) | Full per-session cleanup (`<uuid>.jsonl`, `<uuid>/subagents/`, `tool-results/`, `workflows/`, legacy root `agent-*.jsonl`, `file-history/<uuid>/`, `session-env/<uuid>/`, `todos/<uuid>*`, `tasks/<uuid>/`, `debug/<uuid>.txt`, atomic `sessions-index.json` + optional `history.jsonl` filtering) **or non-destructive bloat pruning** (remove `subagents/` + `tool-results/` while preserving main `.jsonl` transcripts). **`memory/` is always protected.** |
| **Codex (CLI & Desktop)** | `~/.codex/` (or `$CODEX_HOME`): `state_*.sqlite`, `thread_history_*.sqlite`, `sessions/` (`.jsonl` & `.jsonl.zst`), `archived_sessions/`, `session_index.jsonl`, `visualizations/`, `generated_images/` | Transactional deletes across `state_*.sqlite` (`threads`, `thread_spawn_edges`, `thread_attachments`, `thread_read_receipts`), `thread_history_*.sqlite` (`thread_items`, `thread_turns`, projection state), companion `logs_*.sqlite`/`queue_*.sqlite`/`turn_metadata_*.sqlite`/`goals_*.sqlite` rows, `.jsonl`/`.jsonl.zst` rollouts, per-thread `visualizations/` & `generated_images/`, and atomic `session_index.jsonl`/`history.jsonl` filtering. **`memories/`, `memories_*.sqlite`, and `worktrees/` are always protected.** |

## Key Features

- **Multi-Agent Switcher & Scalable Workspace**
  - Switch cleanly between **All Agents**, **OpenCode**, **Claude Code**, and **Codex** with per-agent overview cards, collapsible multi-directory configuration (`--opencode-dir`, `--claude-dir`, `--codex-dir`), and agent-tabbed maintenance tools
- **Codex Full-Stack Cleanup & Role Filtering**
  - Separates primary **User threads** from spawned **Subagents** and automated **Guardian review** threads with one-click filtering
  - Handles modern versioned SQLite databases (`state_5.sqlite`, `thread_history_1.sqlite`, `logs_2.sqlite`, `queue_1.sqlite`), Zstandard-compressed rollouts (`.jsonl.zst`), `archived_sessions/`, AND legacy unindexed CLI-only rollouts
  - Maintenance actions to **VACUUM** fragmented Codex SQLite DBs (e.g. `queue_*.sqlite` freelist), truncate `logs_*.sqlite`, purge orphaned `thread_history_*.sqlite` rows, prune orphaned `session_index.jsonl` entries, and clear `.tmp/`, `cache/`, `shell_snapshots/`, and stale global-state temp files
- **Claude Code Non-Destructive Bloat Pruning & Orphan Maintenance**
  - Prune `subagents/` and spilled `tool-results/` on selected sessions or globally while keeping main `.jsonl` transcripts, `custom-title.json`, and `file-history/` checkpoints intact
  - Clean orphaned `session-env/`, `file-history/`, `history.jsonl` prompt lines, and auxiliary caches (`paste-cache/`, `shell-snapshots/`, `debug/`)
  - Reads `~/.claude/sessions/<pid>.json` with PID liveness checks to protect actively running Claude sessions
- **Flexible Date & Range Filtering + Fast Range Selection**
  - **Last N days**, **Older than N days**, **Custom Date Ranges** (inclusive to end-of-day), and **Inside / Outside Range** toggle
  - Filter by storage backend, project directory, git branch, thread role (`Root / User`, `Subagents`, `Guardian reviews`), archive status, minimum size (`100 KB` up to `500 MB`), or free-text search
  - Desktop-grade **Shift + Click** and **Shift + ↑/↓** range selection with live hover preview, `⌘/Ctrl + Click` multi-select, `Space` toggle, `⌘/Ctrl + A` select all, cross-tab hidden-selection indicator, and smooth pagination
- **Split-Pane Session Peek Drawer & Light/Dark Theme**
  - Instant indexed peeks on multi-GB SQLite databases (`opencode.db` and `thread_history_*.sqlite`) and streaming peeks on huge `.jsonl` / `.jsonl.zst` transcripts, with collapsible reasoning & tool blocks, real file diffs, companion storage breakdowns, and JSON export
- **Safety Guardrails & Per-Agent Backup Management**
  - Binds strictly to `127.0.0.1` with per-session CSRF token protection
  - Detects running OpenCode, Claude Code, and Codex processes before mutating live data
  - Automatic safety backups into `.trajprune-backups/` (also reads legacy `.agent-cleaner-backups/` and `.opencode-cleaner-backups/`) with in-app multi-select backup cleanup per agent

## Quick Start

### Try with Synthetic Demo Data (Risk-Free)
```bash
bun install
bun run build
bun run demo
```
`--demo` creates a temporary workspace containing synthetic **OpenCode (1.x/2.x)**, **Claude Code**, and **Codex** datasets and cleans it up automatically when you press `Ctrl+C`.

### Run on Your Real Agent Storage
```bash
# Build once
npm install
npm run build

# Launch Web UI pointing at ~/.local/share/opencode, ~/.claude, and ~/.codex
node dist/server/cli.js

# Or customize any directory
node dist/server/cli.js \
  --opencode-dir /path/to/opencode \
  --claude-dir /path/to/claude \
  --codex-dir /path/to/codex \
  --port 4317
```

### CLI Options
```text
-d, --opencode-dir <path>  OpenCode data directory (default: ~/.local/share/opencode; alias: --dir)
    --claude-dir <path>    Claude Code directory (default: $CLAUDE_CONFIG_DIR or ~/.claude)
    --codex-dir <path>     Codex directory (default: $CODEX_HOME or ~/.codex)
-p, --port <port>          Local HTTP port on 127.0.0.1 (default: 4317)
    --no-open              Do not automatically open the browser
    --demo                 Launch with synthetic OpenCode + Claude Code + Codex datasets
-v, --version              Print version
-h, --help                 Show help
```
*(Installs `trajprune` with legacy `opencode-cleaner` bin alias.)*

## Development

```bash
bun install

# Terminal 1: local API server (watch mode)
bun run dev:server

# Terminal 2: Vite React dev server (proxies /api -> 127.0.0.1:4317)
bun run dev:web

# Typecheck & run automated tests
bun run typecheck
bun run test
```

## License

MIT
