# Supported Storage Formats & Safety Boundaries

TrajPrune inspects and cleans local session storage across seven coding agents while preserving long-term memory, credentials, skills, worktrees, and active sessions.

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

## DeepSeek Harness (`dsh`)

- **Default directory:** `$DSH_HOME` / `$DEEPSEEK_HARNESS_HOME` or `~/.dsh` (override with `--dsh-dir`)
- **Per-session cleanup:**
  - `sessions/--<encoded-cwd>--/<sessionId>/` containing `session[.v1..v4].jsonl[.zstd]` (supports parent/child subagent hierarchy via `parentSession`)
  - Fast projection caches in `storages/session_projcache/sessions/<sessionId>.json` and legacy `storages/session_projcache.json`
  - Atomic removal of deleted session IDs from `storages/workspace.json` (`archivedSessionIds`, `pinnedSessionIds`, and per-workspace `sessionIds`)
- **Maintenance:** purge superseded older generation files (`session.jsonl.zstd` / `session.v1–v3` coexisting alongside newer versions), purge orphaned projection cache entries, clean empty workspace folders and stale `workspace.json` entries.
- **Protected:** `.credentials.yaml`, `skills/`, `plugins/`, `profiles/`, and `dsh-runtimes/` are never modified.

## Cursor / Grok Build

- **Default directories:**
  - Grok Build daemon: `$GROK_HOME` or `~/.grok` (override with `--grok-dir`)
  - Cursor IDE app support: `$CURSOR_USER_DATA_DIR` or platform default (`~/Library/Application Support/Cursor` on macOS, `%APPDATA%\Cursor` on Windows, `~/.config/Cursor` on Linux; override with `--cursor-app-dir`)
  - Cursor CLI & transcripts: `$CURSOR_PROJECTS_DIR` / `$CURSOR_HOME` or `~/.cursor` (override with `--cursor-dir`)
- **Unified backends under one agent:**
  - **Grok Build (`cursor-grok`):** `~/.grok/agent-host-daemon/sessions/<uuid>/` (`meta.json`, `session.sqlite`), `data.sqlite` (`agentHostDaemon:execConfig:*`, `agentHostDaemon:subagentChild:*`), and `cursor_agent_stores/<uuid>/`.
  - **Cursor IDE (`cursor-vscdb`):** `User/globalStorage/state.vscdb` (`cursorDiskKV`: `composerData:*`, `bubbleId:*`, `checkpointId:*`, `codeBlockDiff:*`, `messageRequestContext:*`, `codeBlockPartialInlineDiffFates:*`), `User/workspaceStorage/*/state.vscdb` (`composer.composerData`), `conversation-search.db`, and `agent-host-import-ledger.json` for cross-backend migration duplicate detection.
  - **Cursor CLI (`cursor-cli`):** `~/.cursor/chats/<wsHash>/<uuid>/` (`store.db`, `meta.json`).
  - **Shared companions:** `~/.cursor/projects/*/agent-transcripts/<uuid>/` and `AgentStores/cursor_agent_stores/<uuid>/` are only removed once no surviving copy of `<uuid>` exists in another backend.
- **Maintenance:** `VACUUM` Cursor / Grok SQLite databases, purge empty Cursor composer drafts, purge orphaned transcripts & AgentStores, clear `daemon.log`, Cursor `logs/`, and `molten/media-cache/`.
- **Protected:** `settings.json`, `extensions/`, `skills-cursor/`, `plugins/`, `byok.json`, `host-skills.json`, `versions/`, `empty-state-draft`, and all non-composer `ItemTable` keys (auth, settings, UI state).

## Antigravity (`agy`)

- **Default directory:** `$ANTIGRAVITY_HOME` / `$AGY_DATA_DIR` or `~/.gemini/antigravity` (override with `--antigravity-dir` or `--agy-dir`)
- **Per-conversation cleanup:**
  - Per-conversation trajectory DBs `conversations/<uuid>.db` (plus `-wal`/`-shm` or legacy `.pb`)
  - Companion `brain/<uuid>/` workspace (`.system_generated/logs/transcript.jsonl`, `.system_generated/steps/`, `.system_generated/tasks/`, `scratch/`, `.user_uploaded/`, artifacts)
  - Companion `annotations/<uuid>.pbtxt` (title & archive status) and `presence/<uuid>.lock`
  - Transactional removal from `conversation_summaries.db` (`conversation_summaries`, `conversations_fts`, `conversation_parents`) with optional parent-to-subagent cascading
- **Live-session protection:** automatically blocks modifying conversations marked `CASCADE_RUN_STATUS_RUNNING`, `not_fully_idle = 1`, matching `ANTIGRAVITY_CONVERSATION_ID`, or holding a hot SQLite WAL while `agy` is running.
- **Maintenance:** prune idle `.system_generated/steps/` & `tasks/` caches (preserving `transcript.jsonl`, `scratch/`, and artifacts), `VACUUM` `conversation_summaries.db`, purge orphaned `brain/`/`annotations/`/`presence/` entries, and clear `log/`, `cache/`, `crashes/`, and `brain/tempmediaStorage/`.
- **Protected:** `builtin/`, `bin/`, `lib/`, `mcp/`, `plugin_bin/`, `plugin_cli_shims/`, `plugin_data/`, `secplugins/`, `daemon/`, `installation_id`, `antigravity_state.pbtxt`, `persistent_terminals/`, and `sidecar_data/`.

## Pi (`pi` / `@earendil-works/pi-coding-agent`)

- **Default directory:** `$PI_CODING_AGENT_DIR` or `~/.pi/agent` (override with `--pi-dir`; passing `~/.pi` automatically resolves to `~/.pi/agent`)
- **Session storage:**
  - Default tree-structured JSONL sessions in `sessions/--<encoded-cwd>--/<timestamp>_<session-id>.jsonl` (`v1` linear, `v2`/`v3` `id`/`parentId` trees), plus custom `sessionDir` configured via `settings.json` or `$PI_CODING_AGENT_SESSION_DIR`
  - Parses `session_info` display names, active-branch traversal (skipping abandoned `/tree` branches in peek while reporting branch & compaction metrics), `/fork` / `/clone` lineage (`parentSession`), `compaction`, `branch_summary`, `bashExecution`, `label` bookmarks, `edit` tool diffs, and token/cost totals across assistant messages, `toolResult.usage`, and `usage` entries
  - Automatically removes now-empty `--<encoded-cwd>--` folders after deleting sessions; never cascades deletion onto independent forked sessions
- **Live-session protection:** detects running `pi` CLI / RPC processes, active `PI_SESSION_ID` / `PI_SESSION_FILE` markers, and recently modified session files while `pi` is active.
- **Maintenance:** clean empty `sessions/--<cwd>--/` folders (`pi_purge_empty_dirs`) and clear `pi-debug.log` (`pi_purge_debug_log`).
- **Protected:** `auth.json`, `settings.json`, `keybindings.json`, `mcp.json`, `models.json`, `models-store.json`, `AGENTS.md`, `SYSTEM.md`, `extensions/`, `skills/`, `prompts/`, `themes/`, `bin/` (managed `fd`/`rg`), `git/`, and `npm/` packages are never modified.

## Backups & Security

- Binds strictly to `127.0.0.1` with host/origin checks and a per-session CSRF token (`X-TrajPrune-Token`).
- Rejects path-traversal session IDs and enforces directory containment on DB-referenced paths.
- Writes automatic safety backups to `<agent-dir>/.trajprune-backups/` (also reads legacy `.agent-cleaner-backups/` and `.opencode-cleaner-backups/`), manageable in-app per agent.
