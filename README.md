# opencode-cleaner

[![CI](https://github.com/rshu/opencode-cleaner/actions/workflows/ci.yml/badge.svg)](https://github.com/rshu/opencode-cleaner/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.5-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Bun](https://img.shields.io/badge/bun-compatible-fbf0df?logo=bun&logoColor=14151a)](https://bun.sh/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![SQLite](https://img.shields.io/badge/SQLite-zero--native--deps-003B57?logo=sqlite&logoColor=white)](#supported-opencode-storage-formats)
[![License: MIT](https://img.shields.io/badge/License-MIT-f59e0b.svg)](LICENSE)

A local Web UI and CLI to **inspect, filter by flexible date ranges, and safely clean up OpenCode 1.x & 2.x sessions**.

Supports all three OpenCode storage generations side by side—including mixed/upgraded installations—with **zero native SQLite compilation dependencies** (uses built-in `bun:sqlite` on Bun or `node:sqlite` on Node.js 22.5+).

## Supported OpenCode Storage Formats

| Generation | Location / Schema | What gets cleaned |
| :--- | :--- | :--- |
| **Early 1.x (JSON)** | `~/.local/share/opencode/storage/` (`session/`, `message/`, `part/`, `session_diff/`) | Session JSON, message folder, per-message `part/` folders, `session_diff/<id>.json`, empty parent dirs |
| **Later 1.x (SQLite v1)** | `opencode.db` (`session`, `message`, `part`, plus `todo`/`session_share` if present) | Cascading transactional deletes across v1 tables via runtime schema introspection |
| **2.x (SQLite v2)** | `opencode.db` (`session_v2`, `session_message`, `session_part`, `event` + `event_sequence`) | Cascading deletes across v2 tables **plus** matching `event` / `event_sequence` rows (`aggregate_id`) and orphaned session event cleanup |

## Key Features

- **Flexible Date & Range Filtering**
  - **Last N days** (`< 1d`, `< 3d`, `< 7d`, `< 14d`, `< 30d`, `< 90d`, or custom N days)
  - **Older than N days** (`> 7d`, `> 14d`, `> 30d`, `> 60d`, `> 90d`, `> 180d`, or custom N days)
  - **Custom Date Ranges** (inclusive to end-of-day, with quick presets for This month, Last month, Last 90d, and This year)
  - **Inside / Outside Range toggle** (delete a range, or keep a range and select everything outside it)
  - Filter by **Last Updated** or **Created** timestamp
- **Multi-Facet Filtering, Pagination & Fast Range Selection**
  - Filter by storage backend (`1.x JSON`, `1.x SQLite`, `2.x SQLite`), project directory, parent/subagent role, active/archived status, minimum size, or free-text search
  - Automatically detects **migrated 1.x duplicates** whose session ID already exists in `session_v2`, letting you delete legacy leftovers without touching your 2.x history
  - Composite keys (`<source>:<session_id>`) allow independent selection across generations
  - Desktop-grade **Shift + Click** and **Shift + ↑/↓** range selection with live hover preview, `⌘/Ctrl + Click` multi-select, `Space` toggle, `⌘/Ctrl + A` select all, and smooth pagination for 10,000+ session databases
- **Split-Pane Session Peek Drawer & Light/Dark Theme**
  - Instant indexed peeks (single-session queries—even on multi-GB `opencode.db` files) with full transcripts, collapsible Reasoning & Tool blocks, file diffs, 2.x event-log breakdown, raw JSON, one-click Session ID copy, and JSON export
  - Navigate rows quickly with `↑` / `↓`, `Enter`, and `Esc`, and toggle seamlessly between **Dark** and **Light** themes
- **Safety Guardrails, Backup Management & Space Reclamation**
  - Binds strictly to `127.0.0.1` with per-session CSRF token protection
  - Detects running `opencode` processes before mutating `opencode.db`
  - Automatic backups into `.opencode-cleaner-backups/` before deletion (using SQLite `VACUUM INTO` so WAL contents are preserved), plus **in-app multi-select backup cleanup** (Select all / Select older / Shift+Click range)
  - Optional child subagent inclusion, one-click **WAL checkpoint + `VACUUM`**, orphaned 2.x `event` purging (preserving `global` & project aggregates), legacy `storage/` removal, and `log/` cleanup

## Quick Start

### Try with Synthetic Demo Data (Risk-Free)
```bash
bun install
bun run build
bun run demo
```
`--demo` creates a temporary directory containing synthetic Early 1.x JSON, Later 1.x SQLite v1, and 2.x SQLite v2 sessions (including duplicates, subagents, bloated event logs, and orphaned events) and cleans it up when you press `Ctrl+C`.

### Run on Your Real OpenCode Storage
```bash
# Build once
npm install
npm run build

# Launch Web UI pointing at ~/.local/share/opencode (or $XDG_DATA_HOME/opencode)
node dist/server/cli.js

# Or point at a custom directory / backup folder
node dist/server/cli.js --dir /path/to/opencode-backup --port 4317
```

### CLI Options
```text
-d, --dir <path>    OpenCode data directory (default: ~/.local/share/opencode)
-p, --port <port>   Local HTTP port on 127.0.0.1 (default: 4317)
    --no-open       Do not automatically open the browser
    --demo          Launch with a temporary synthetic 1.x + 2.x demo dataset
-v, --version       Print version
-h, --help          Show help
```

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
