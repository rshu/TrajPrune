export type StorageSource = "json-v1" | "sqlite-v1" | "sqlite-v2";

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
  total: number;
}

export interface SessionSummary {
  /** Composite key `${source}:${id}` so duplicate IDs across 1.x & 2.x can be selected independently. */
  key: string;
  id: string;
  source: StorageSource;
  title: string;
  slug: string | null;
  projectId: string | null;
  directory: string | null;
  parentId: string | null;
  parentKey: string | null;
  childKeys: string[];
  isSubagent: boolean;
  version: string | null;
  model: string | null;
  timeCreated: number;
  timeUpdated: number;
  timeArchived: number | null;
  messageCount: number;
  partCount: number;
  eventCount: number;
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
}

export interface BackupEntry {
  name: string;
  path: string;
  createdAt: number;
  bytes: number;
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

export interface ScanResponse {
  overview: StorageOverview;
  sessions: SessionSummary[];
  projects: string[];
}

export interface FilterParams {
  sources?: StorageSource[];
  dateMode?: DateFilterMode;
  dateField?: DateField;
  days?: number;
  dateFrom?: string | null;
  dateTo?: string | null;
  invertDateRange?: boolean;
  project?: string | null;
  search?: string;
  roleFilter?: "all" | "root" | "subagents";
  archivedFilter?: "all" | "active" | "archived";
  onlyLegacyDuplicates?: boolean;
  minBytes?: number | null;
  maxBytes?: number | null;
  sortBy?: SortField;
  sortDir?: "asc" | "desc";
  nowMs?: number;
}

export interface DeleteRequest {
  keys: string[];
  includeChildren?: boolean;
  createBackup?: boolean;
  vacuumAfter?: boolean;
  forceWhileRunning?: boolean;
}

export interface DeleteResult {
  deletedKeys: string[];
  deletedBySource: Record<StorageSource, number>;
  filesRemoved: number;
  rowsRemoved: number;
  eventsRemoved: number;
  backupPath: string | null;
  dbBytesBefore: number;
  dbBytesAfter: number;
  jsonBytesFreed: number;
  vacuumRan: boolean;
  warnings: string[];
}

export type MaintenanceAction =
  | "vacuum"
  | "purge_orphaned_events"
  | "purge_legacy_json_dir"
  | "purge_logs";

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
}

export interface DeleteBackupsResult {
  deletedNames: string[];
  bytesFreed: number;
  warnings: string[];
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
    (source === "json-v1" || source === "sqlite-v1" || source === "sqlite-v2") &&
    id.length > 0
  ) {
    return { source, id };
  }
  return null;
}
