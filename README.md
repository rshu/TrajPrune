# opencode-cleaner

A local Web UI and CLI to **inspect, filter by flexible date ranges, and safely clean up OpenCode 1.x & 2.x sessions**.

Supports all three OpenCode storage generations side by side—including mixed/upgraded installations—with **zero native SQLite compilation dependencies** (uses built-in `bun:sqlite` on Bun or `node:sqlite` on Node.js 22.5+).

## Supported OpenCode Storage Formats

| Generation | Location / Schema | What gets cleaned |
| :--- | :--- | :--- |
| **Early 1.x (JSON)** | `~/.local/share/opencode/storage/` (`session/`, `message/`, `part/`, `session_diff/`) | Session JSON, message folder, per-message `part/` folders, `session_diff/<id>.json`, empty parent dirs |
| **Later 1.x (SQLite v1)** | `opencode.db` (`session`, `message`, `part`, plus `todo`/`session_share` if present) | Cascading transactional deletes across v1 tables via runtime schema introspection |
| **2.x (SQLite v2)** | `opencode.db` (`session_v2`, `session_message`, `session_part`, append-only `event` log) | Cascading deletes across v2 tables **plus** matching `event` rows (`aggregate_id`) and orphaned event cleanup |

## Key Features

- **Flexible Date & Range Filtering**
  - **Less than N days** (`< 1d`, `< 7d`, `< 14d`, `< 30d`, or custom N days)
  - **Older than N days** (`> 7d`, `> 30d`, `> 90d`, or custom N days)
  - **Custom Date Ranges** (e.g., `Dec 1 – Dec 15`, inclusive to end-of-day)
  - **Inside / Outside Range toggle** (delete a range, or keep a range and select everything outside it)
  - Filter by **Last Updated** or **Created** timestamp
- **Multi-Facet Filtering & Cross-Generation Awareness**
  - Filter by storage backend (`1.x JSON`, `1.x SQLite`, `2.x SQLite`), project directory, parent/subagent role, minimum size, or free-text search
  - Automatically detects **migrated 1.x duplicates** whose session ID already exists in `session_v2`, letting you delete legacy leftovers without touching your 2.x history
  - Composite keys (`<source>:<session_id>`) allow independent selection across generations
- **Split-Pane Session Peek Drawer**
  - Inspect full conversation transcripts (User / Assistant turns, collapsible Reasoning blocks, collapsible Tool call inputs/outputs), file diffs, 2.x event-log breakdown by event type, and raw JSON before deleting
  - Navigate rows quickly with `↑` / `↓` and `Esc`, or export any session to JSON
- **Safety Guardrails & Space Reclamation**
  - Binds strictly to `127.0.0.1` with per-session CSRF token protection
  - Detects running `opencode` processes before mutating `opencode.db`
  - Automatic backups into `.opencode-cleaner-backups/` before deletion (using SQLite `VACUUM INTO` so WAL contents are preserved)
  - Optional child subagent inclusion, one-click **WAL checkpoint + `VACUUM`**, orphaned 2.x `event` purging, legacy `storage/` removal, and `log/` cleanup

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
