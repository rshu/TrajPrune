export type AgentId =
  | "opencode"
  | "claude-code"
  | "codex"
  | "deepseek-harness"
  | "cursor"
  | "antigravity"
  | "pi";

export type StorageSource =
  | "json-v1"
  | "sqlite-v1"
  | "sqlite-v2"
  | "claude-jsonl"
  | "codex-sqlite"
  | "codex-jsonl"
  | "dsh-jsonl"
  | "cursor-grok"
  | "cursor-vscdb"
  | "cursor-cli"
  | "antigravity-db"
  | "pi-jsonl";

export type DateFilterMode = "all" | "within_days" | "older_than_days" | "between";

export type DateField = "timeUpdated" | "timeCreated";

export type SortField =
  | "timeUpdated"
  | "timeCreated"
  | "totalBytes"
  | "messageCount"
  | "eventBytes"
  | "title";

export interface SessionSizeBreakdown {
  session: number;
  messages: number;
  parts: number;
  events: number;
  diffs: number;
  subagents?: number;
  toolResults?: number;
  workflows?: number;
  fileHistory?: number;
  visualizations?: number;
  total: number;
}

export interface SessionSummary {
  /** Composite key `${source}:${id}` so duplicate IDs across generations/agents can be selected independently. */
  key: string;
  id: string;
  agent: AgentId;
  source: StorageSource;
  title: string;
  slug: string | null;
  projectId: string | null;
  directory: string | null;
  gitBranch?: string | null;
  parentId: string | null;
  parentKey: string | null;
  childKeys: string[];
  isSubagent: boolean;
  threadKind?: "user" | "subagent" | "guardian_review" | "realtime_voice" | string | null;
  agentNickname?: string | null;
  originator?: string | null;
  isCompressed?: boolean;
  isActive?: boolean;
  version: string | null;
  model: string | null;
  timeCreated: number;
  timeUpdated: number;
  timeArchived: number | null;
  messageCount: number;
  partCount: number;
  eventCount: number;
  subagentFileCount?: number;
  toolResultFileCount?: number;
  /** Reclaimable companion bloat (e.g., Claude subagents + tool-results + workflows) removable without deleting the main transcript. */
  bloatBytes?: number;
  hasDiff: boolean;
  bytes: SessionSizeBreakdown;
  cost: number | null;
  tokensInput: number | null;
  tokensOutput: number | null;
  tokensReasoning: number | null;
  duplicateInSources: StorageSource[];
  isMigratedLegacy: boolean;
}

export interface PeekPart {
  id: string;
  type: string;
  text?: string;
  toolName?: string;
  toolStatus?: string;
  toolInput?: unknown;
  toolOutput?: string;
  filePath?: string;
  raw: unknown;
}

export interface PeekMessage {
  id: string;
  role: string;
  seq: number | null;
  timeCreated: number | null;
  model: string | null;
  parts: PeekPart[];
  raw: unknown;
}

export interface PeekDiffEntry {
  file: string;
  additions?: number;
  deletions?: number;
  before?: string | null;
  after?: string | null;
  raw?: unknown;
}

export interface EventTypeBreakdown {
  type: string;
  count: number;
  bytes: number;
}

export interface SampleEventEntry {
  seq: number | null;
  type: string;
  timeCreated: number | null;
  preview: string;
}

export interface SessionDetail {
  summary: SessionSummary;
  messages: PeekMessage[];
  messagesTruncated?: boolean;
  diffs: PeekDiffEntry[];
  eventBreakdown: EventTypeBreakdown[];
  sampleEvents: SampleEventEntry[];
  storagePaths: string[];
  rawSession: unknown;
}

export interface SourceStats {
  available: boolean;
  sessionCount: number;
  estimatedBytes: number;
  eventBytes: number;
}

export interface RunningProcessInfo {
  pid: number;
  command: string;
  agent?: AgentId;
  sessionId?: string;
}

export interface BackupEntry {
  name: string;
  path: string;
  createdAt: number;
  bytes: number;
  agent?: AgentId;
  rootName?: string;
}

export interface StorageOverview {
  dataDir: string;
  dbPath: string | null;
  dbExists: boolean;
  dbFileBytes: number;
  dbWalBytes: number;
  dbFreelistBytes: number;
  jsonStoragePath: string;
  jsonStorageExists: boolean;
  jsonStorageBytes: number;
  logDirBytes: number;
  snapshotDirBytes: number;
  toolOutputDirBytes: number;
  sources: Record<StorageSource, SourceStats>;
  orphanedEvents: {
    count: number;
    bytes: number;
    aggregateCount: number;
  };
  migratedLegacyCount: number;
  tablesPresent: string[];
  runningProcesses: RunningProcessInfo[];
  backups: BackupEntry[];
  scannedAt: number;
}

export interface ClaudeOverview {
  dataDir: string;
  exists: boolean;
  projectsDirBytes: number;
  mainJsonlBytes: number;
  subagentsBytes: number;
  toolResultsBytes: number;
  workflowsBytes: number;
  memoryBytes: number;
  fileHistoryBytes: number;
  sessionCount: number;
  archivedCount: number;
  subagentFileCount: number;
  toolResultFileCount: number;
  orphanedSessionEnv: {
    count: number;
    bytes: number;
  };
  orphanedFileHistory: {
    count: number;
    bytes: number;
  };
  orphanedHistoryLines: {
    count: number;
    totalLines: number;
    fileBytes: number;
  };
  auxCacheBytes: {
    pasteCache: number;
    shellSnapshots: number;
    debug: number;
    total: number;
  };
  activeSessionIds: string[];
  runningProcesses: RunningProcessInfo[];
  backups: BackupEntry[];
}

export interface CodexOverview {
  dataDir: string;
  exists: boolean;
  stateDbPath: string | null;
  stateDbBytes: number;
  stateDbFreelistBytes: number;
  threadHistoryDbPath: string | null;
  threadHistoryDbBytes: number;
  threadHistoryFreelistBytes: number;
  logsDbPath: string | null;
  logsDbBytes: number;
  queueDbBytes: number;
  queueDbFreelistBytes: number;
  turnMetadataDbBytes: number;
  totalSqliteFreelistBytes: number;
  sessionsDirBytes: number;
  archivedSessionsDirBytes: number;
  visualizationsBytes: number;
  generatedImagesBytes: number;
  memoriesBytes: number;
  worktreesExists: boolean;
  worktreesCount: number;
  sessionCount: number;
  userThreadCount: number;
  subagentThreadCount: number;
  guardianReviewCount: number;
  archivedThreadCount: number;
  compressedRolloutCount: number;
  orphanedHistoryThreads: number;
  orphanedIndexLines: {
    count: number;
    totalLines: number;
    fileBytes: number;
  };
  auxCacheBytes: {
    tmp: number;
    cache: number;
    shellSnapshots: number;
    staleGlobalStateTmp: number;
    total: number;
  };
  runningProcesses: RunningProcessInfo[];
  backups: BackupEntry[];
}

export interface DeepSeekOverview {
  dataDir: string;
  exists: boolean;
  sessionCount: number;
  rootSessionCount: number;
  subagentCount: number;
  archivedCount: number;
  sessionsDirBytes: number;
  legacyGenerationBytes: number;
  legacyGenerationFileCount: number;
  projcacheBytes: number;
  orphanedCacheCount: number;
  orphanedCacheBytes: number;
  emptyWorkspaceCount: number;
  runtimesBytes: number;
  runningProcesses: RunningProcessInfo[];
  backups: BackupEntry[];
}

export interface CursorOverview {
  cursorDir: string;
  cursorAppDir: string;
  grokDir: string;
  exists: boolean;
  grokExists: boolean;
  vscdbExists: boolean;
  cliExists: boolean;
  sessionCount: number;
  grokSessionCount: number;
  vscdbSessionCount: number;
  cliSessionCount: number;
  subagentCount: number;
  archivedCount: number;
  migratedDuplicateCount: number;
  emptyDraftCount: number;
  grokSessionsBytes: number;
  vscdbBytes: number;
  vscdbFreelistBytes: number;
  cliChatsBytes: number;
  transcriptsBytes: number;
  agentStoresBytes: number;
  auxCacheBytes: {
    grokLogs: number;
    cursorLogs: number;
    moltenMediaCache: number;
    total: number;
  };
  orphanedTranscriptCount: number;
  orphanedTranscriptBytes: number;
  runningProcesses: RunningProcessInfo[];
  backups: BackupEntry[];
}

export interface AntigravityOverview {
  dataDir: string;
  exists: boolean;
  sessionCount: number;
  rootSessionCount: number;
  subagentCount: number;
  archivedCount: number;
  activeSessionIds: string[];
  conversationsDirBytes: number;
  brainDirBytes: number;
  stepLogsBytes: number;
  summariesDbBytes: number;
  summariesDbFreelistBytes: number;
  orphanedBrainCount: number;
  orphanedBrainBytes: number;
  auxCacheBytes: {
    logs: number;
    cache: number;
    crashes: number;
    tempMedia: number;
    total: number;
  };
  runningProcesses: RunningProcessInfo[];
  backups: BackupEntry[];
}

export interface PiOverview {
  dataDir: string;
  sessionsDir: string;
  exists: boolean;
  sessionCount: number;
  projectDirCount: number;
  emptyProjectDirCount: number;
  branchedSessionCount: number;
  compactedSessionCount: number;
  forkedSessionCount: number;
  sessionsDirBytes: number;
  debugLogBytes: number;
  packagesAndBinBytes: number;
  activeSessionIds: string[];
  runningProcesses: RunningProcessInfo[];
  backups: BackupEntry[];
}

export interface AgentSummaryInfo {
  id: AgentId;
  label: string;
  dataDir: string;
  available: boolean;
  sessionCount: number;
  totalBytes: number;
  runningCount: number;
}

export interface ScanResponse {
  overview: StorageOverview;
  claudeOverview: ClaudeOverview;
  codexOverview: CodexOverview;
  deepseekOverview: DeepSeekOverview;
  cursorOverview: CursorOverview;
  antigravityOverview: AntigravityOverview;
  piOverview: PiOverview;
  agents: Record<AgentId, AgentSummaryInfo>;
  sessions: SessionSummary[];
  projects: string[];
  /** Map of normalized absolute project directory path -> whether it currently exists on disk. */
  projectDirectoryExists?: Record<string, boolean>;
}

export interface FilterParams {
  agents?: AgentId[];
  sources?: StorageSource[];
  dateMode?: DateFilterMode;
  dateField?: DateField;
  days?: number;
  dateFrom?: string | null;
  dateTo?: string | null;
  invertDateRange?: boolean;
  project?: string | null;
  search?: string;
  roleFilter?: "all" | "root" | "subagents" | "guardian";
  archivedFilter?: "all" | "active" | "archived";
  onlyLegacyDuplicates?: boolean;
  minBytes?: number | null;
  maxBytes?: number | null;
  sortBy?: SortField;
  sortDir?: "asc" | "desc";
  nowMs?: number;
}

export type DeleteMode = "delete" | "prune_bloat";

export interface DeleteRequest {
  keys: string[];
  mode?: DeleteMode;
  includeChildren?: boolean;
  createBackup?: boolean;
  vacuumAfter?: boolean;
  cleanHistoryJsonl?: boolean;
  cleanVisualizations?: boolean;
  forceWhileRunning?: boolean;
}

export interface DeleteResult {
  mode: DeleteMode;
  deletedKeys: string[];
  deletedBySource: Record<StorageSource, number>;
  filesRemoved: number;
  rowsRemoved: number;
  eventsRemoved: number;
  backupPath: string | null;
  claudeBackupPath?: string | null;
  codexBackupPath?: string | null;
  deepseekBackupPath?: string | null;
  cursorBackupPath?: string | null;
  antigravityBackupPath?: string | null;
  piBackupPath?: string | null;
  dbBytesBefore: number;
  dbBytesAfter: number;
  jsonBytesFreed: number;
  claudeBytesFreed: number;
  codexBytesFreed: number;
  deepseekBytesFreed?: number;
  cursorBytesFreed?: number;
  antigravityBytesFreed?: number;
  piBytesFreed?: number;
  vacuumRan: boolean;
  warnings: string[];
}

export type MaintenanceAction =
  | "vacuum"
  | "purge_orphaned_events"
  | "purge_legacy_json_dir"
  | "purge_logs"
  | "claude_purge_orphaned_env"
  | "claude_purge_orphaned_file_history"
  | "claude_purge_orphaned_history"
  | "claude_purge_aux_caches"
  | "claude_prune_all_bloat"
  | "codex_vacuum_dbs"
  | "codex_purge_logs"
  | "codex_purge_orphaned_history_db"
  | "codex_purge_orphaned_index"
  | "codex_purge_aux_caches"
  | "dsh_purge_old_generations"
  | "dsh_purge_orphaned_cache"
  | "dsh_purge_empty_workspaces"
  | "cursor_vacuum_dbs"
  | "cursor_purge_empty_drafts"
  | "cursor_purge_orphaned_transcripts"
  | "cursor_purge_aux_caches"
  | "agy_vacuum_db"
  | "agy_purge_orphaned_brain"
  | "agy_purge_step_logs"
  | "agy_purge_aux_caches"
  | "pi_purge_empty_dirs"
  | "pi_purge_debug_log";

export interface MaintenanceRequest {
  action: MaintenanceAction;
  createBackup?: boolean;
  forceWhileRunning?: boolean;
}

export interface MaintenanceResult {
  action: MaintenanceAction;
  message: string;
  bytesBefore: number;
  bytesAfter: number;
  bytesFreed: number;
  itemsRemoved: number;
  backupPath: string | null;
}

export interface DeleteBackupsRequest {
  names: string[];
  agent?: AgentId;
}

export interface DeleteBackupsResult {
  deletedNames: string[];
  bytesFreed: number;
  warnings: string[];
}

export interface RestoreBackupRequest {
  name: string;
  agent: AgentId;
  forceWhileRunning?: boolean;
}

export interface RestoreBackupResult {
  restoredName: string;
  agent: AgentId;
  filesRestored: number;
  bytesRestored: number;
  warnings: string[];
}

export interface PathCheckStatus {
  input: string;
  resolvedPath: string;
  exists: boolean;
  isDirectory: boolean;
  readable: boolean;
}

export type PathsCheckResponse = Record<string, PathCheckStatus>;

export function agentForSource(source: StorageSource): AgentId {
  if (source === "claude-jsonl") return "claude-code";
  if (source === "codex-sqlite" || source === "codex-jsonl") return "codex";
  if (source === "dsh-jsonl") return "deepseek-harness";
  if (
    source === "cursor-grok" ||
    source === "cursor-vscdb" ||
    source === "cursor-cli"
  ) {
    return "cursor";
  }
  if (source === "antigravity-db") return "antigravity";
  if (source === "pi-jsonl") return "pi";
  return "opencode";
}

export function isSafeSessionId(id: string): boolean {
  if (!id || id.length === 0 || id.length > 256) return false;
  if (id === "." || id === "..") return false;
  if (id.includes("/") || id.includes("\\") || id.includes("\0")) return false;
  if (id.includes("..")) return false;
  return true;
}

export function makeSessionKey(source: StorageSource, id: string): string {
  return `${source}:${id}`;
}

export function parseSessionKey(
  key: string
): { source: StorageSource; id: string } | null {
  const idx = key.indexOf(":");
  if (idx <= 0) return null;
  const source = key.slice(0, idx) as StorageSource;
  const id = key.slice(idx + 1);
  if (
    (source === "json-v1" ||
      source === "sqlite-v1" ||
      source === "sqlite-v2" ||
      source === "claude-jsonl" ||
      source === "codex-sqlite" ||
      source === "codex-jsonl" ||
      source === "dsh-jsonl" ||
      source === "cursor-grok" ||
      source === "cursor-vscdb" ||
      source === "cursor-cli" ||
      source === "antigravity-db" ||
      source === "pi-jsonl") &&
    isSafeSessionId(id)
  ) {
    return { source, id };
  }
  return null;
}
