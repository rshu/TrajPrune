# Supported Storage Formats & Safety Boundaries

TrajPrune inspects and cleans local session storage across three coding agents while preserving long-term memory, worktrees, and active sessions.

## OpenCode (1.x & 2.x)

- **Default directory:** `~/.local/share/opencode` (override with `--opencode-dir` or `--dir`)
- **Early 1.x (loose JSON):** `storage/session/`, `storage/message/`, `storage/part/`, `storage/session_diff/`
  - Removes session JSON, message/part directories, `session_diff/<id>.json`, and empty parent directories.
- **Later 1.x (SQLite v1):** `opencode.db` (`session`, `message`, `part`, plus `todo`/`session_share` when present)
  - Cascading transactional deletes via runtime schema introspection.
- **2.x (SQLite v2):** `opencode.db` (`session_v2`, `session_message`, `session_part`, `event`, `event_sequence`)
  - Cascading deletes plus matching `event` / `event_sequence` rows (`aggregate_id`).
- **Maintenance:** WAL checkpoint & `VACUUM`, purge orphaned session events (preserving `global` and project aggregates), clear diagnostic logs, remove migrated legacy `storage/`.

## Claude Code (1.x & 2.x)

- **Default directory:** `$CLAUDE_CONFIG_DIR` or `~/.claude` (override with `--claude-dir`)
- **Per-session cleanup:**
  - `<uuid>.jsonl`, `<uuid>/subagents/`, `<uuid>/tool-results/`, `<uuid>/workflows/`, legacy root `agent-*.jsonl`
  - Companion `file-history/<uuid>/`, `session-env/<uuid>/`, `todos/<uuid>*`, `tasks/<uuid>/`, `debug/<uuid>.txt`
  - Atomic filtering of `sessions-index.json` and optional `history.jsonl`
- **Non-destructive bloat pruning:** removes `subagents/`, `tool-results/`, `workflows/`, and legacy `agent-*.jsonl` while preserving main `.jsonl` transcripts, `custom-title.json`, and `file-history/`.
- **Maintenance:** global bloat prune, orphaned `session-env/`, orphaned `file-history/`, orphaned `history.jsonl` lines, auxiliary caches (`paste-cache/`, `shell-snapshots/`, `debug/`).
- **Protected:** `projects/<project>/memory/` is never modified; active sessions locked in `sessions/<pid>.json` with live PIDs are blocked from deletion or pruning.

## OpenAI Codex (CLI & Desktop)

- **Default directory:** `$CODEX_HOME` or `~/.codex` (override with `--codex-dir`)
- **Per-thread cleanup:**
  - Versioned SQLite databases: `state_*.sqlite` (`threads`, `thread_spawn_edges`, `thread_attachments`, `thread_read_receipts`), `thread_history_*.sqlite` (`thread_items`, `thread_turns`, projection state), and companion `logs_*.sqlite`, `queue_*.sqlite`, `turn_metadata_*.sqlite`, `goals_*.sqlite`
  - Plain `.jsonl` and Zstandard-compressed `.jsonl.zst` rollouts across `sessions/` and `archived_sessions/` (including multi-segment rotated rollouts)
  - Optional per-thread `visualizations/YYYY/MM/DD/<threadId>/` and `generated_images/<threadId>/`
  - Atomic filtering of `session_index.jsonl` and `history.jsonl`
- **Role filtering:** separates primary **User threads**, spawned **Subagents**, and automated **Guardian review** threads.
- **Maintenance:** `VACUUM` fragmented SQLite DBs, truncate `logs_*.sqlite`, purge orphaned `thread_history_*.sqlite` rows, purge orphaned `session_index.jsonl` / `history.jsonl` lines, clear auxiliary caches (`.tmp/`, `cache/`, `shell_snapshots/`, stale global-state temp files).
- **Protected:** `memories/`, `memories_*.sqlite`, and `worktrees/` are never modified or recursively scanned.

## Backups & Security

- Binds strictly to `127.0.0.1` with host/origin checks and a per-session CSRF token (`X-TrajPrune-Token`).
- Rejects path-traversal session IDs and enforces directory containment on DB-referenced paths.
- Writes automatic safety backups to `<agent-dir>/.trajprune-backups/` (also reads legacy `.agent-cleaner-backups/` and `.opencode-cleaner-backups/`), manageable in-app per agent.
