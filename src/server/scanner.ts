import fs from "node:fs";
import path from "node:path";
import {
  isAbsoluteProjectPath,
  normalizeProjectPath,
} from "../shared/projects.js";
import {
  parseSessionKey,
  type AgentId,
  type AgentSummaryInfo,
  type ClaudeOverview,
  type DeleteMode,
  type DeleteRequest,
  type DeleteResult,
  type MaintenanceRequest,
  type MaintenanceResult,
  type RestoreBackupRequest,
  type RestoreBackupResult,
  type ScanResponse,
  type SessionDetail,
  type SessionSummary,
  type SourceStats,
  type StorageSource,
} from "../shared/types.js";
import {
  deleteAntigravitySessions,
  detectRunningAntigravity,
  emptyAntigravityOverview,
  peekAntigravitySession,
  runAntigravityMaintenance,
  scanAntigravity,
} from "./adapters/antigravity.js";
import {
  deleteClaudeSessions,
  peekClaudeSession,
  runClaudeMaintenance,
  scanClaudeCode,
} from "./adapters/claude-code.js";
import {
  deleteCodexSessions,
  detectRunningCodex,
  emptyCodexOverview,
  peekCodexSession,
  runCodexMaintenance,
  scanCodex,
} from "./adapters/codex.js";
import {
  deleteCursorSessions,
  detectRunningCursor,
  emptyCursorOverview,
  peekCursorSession,
  runCursorMaintenance,
  scanCursor,
  type CursorDirs,
} from "./adapters/cursor.js";
import {
  deleteDeepSeekSessions,
  detectRunningDeepSeek,
  emptyDeepSeekOverview,
  peekDeepSeekSession,
  runDeepSeekMaintenance,
  scanDeepSeekHarness,
} from "./adapters/deepseek-harness.js";
import {
  deletePiSessions,
  detectRunningPi,
  emptyPiOverview,
  normalizePiAgentDir,
  peekPiSession,
  runPiMaintenance,
  scanPi,
} from "./adapters/pi.js";
import {
  deleteJsonV1Sessions,
  getJsonV1Summary,
  hasJsonV1Session,
  peekJsonV1Session,
  scanJsonV1,
} from "./adapters/json-v1.js";
import {
  deleteSqliteV1Sessions,
  getSqliteV1Summary,
  peekSqliteV1Session,
  scanSqliteV1,
} from "./adapters/sqlite-v1.js";
import {
  deleteSqliteV2Sessions,
  getOrphanedEventStats,
  getSqliteV2Summary,
  peekSqliteV2Session,
  purgeOrphanedEvents,
  scanSqliteV2,
} from "./adapters/sqlite-v2.js";
import {
  BACKUPS_DIR_NAME,
  LEGACY_BACKUPS_DIR_NAMES,
  backupSqliteDb,
  createBackupDir,
  detectRunningOpencode,
  getDbFileStats,
  getDirectoryBytes,
  getDirectoryBytesCached,
  getFileSizeSafe,
  isOpenCodeDbFilename,
  listBackups,
  resolveClaudeAppSupportBaseDir,
  resolveDbPath,
  resolveOpenCodeDbPaths,
  vacuumDatabase,
} from "./safety.js";
import { getTableColumns, listTables, openSqlite } from "./sqlite-driver.js";

export interface ExtraWorkspaceDirs {
  dshDir?: string | null;
  cursorDir?: string | null;
  cursorAppDir?: string | null;
  grokDir?: string | null;
  antigravityDir?: string | null;
  piDir?: string | null;
}

function resolveCursorDirsArg(
  extra?: ExtraWorkspaceDirs
): CursorDirs | null {
  if (!extra) return null;
  const cursorDir = extra.cursorDir?.trim() ?? "";
  const cursorAppDir = extra.cursorAppDir?.trim() ?? "";
  const grokDir = extra.grokDir?.trim() ?? "";
  if (!cursorDir && !cursorAppDir && !grokDir) return null;
  return { cursorDir, cursorAppDir, grokDir };
}

function emptySourceRecord(): Record<StorageSource, string[]> {
  return {
    "json-v1": [],
    "sqlite-v1": [],
    "sqlite-v2": [],
    "claude-jsonl": [],
    "codex-sqlite": [],
    "codex-jsonl": [],
    "dsh-jsonl": [],
    "cursor-grok": [],
    "cursor-vscdb": [],
    "cursor-cli": [],
    "antigravity-db": [],
    "pi-jsonl": [],
  };
}

function emptySourceCountRecord(): Record<StorageSource, number> {
  return {
    "json-v1": 0,
    "sqlite-v1": 0,
    "sqlite-v2": 0,
    "claude-jsonl": 0,
    "codex-sqlite": 0,
    "codex-jsonl": 0,
    "dsh-jsonl": 0,
    "cursor-grok": 0,
    "cursor-vscdb": 0,
    "cursor-cli": 0,
    "antigravity-db": 0,
    "pi-jsonl": 0,
  };
}

function emptyClaudeOverview(claudeDir?: string | null): ClaudeOverview {
  return {
    dataDir: claudeDir ? path.resolve(claudeDir) : "",
    exists: false,
    projectsDirBytes: 0,
    mainJsonlBytes: 0,
    subagentsBytes: 0,
    toolResultsBytes: 0,
    workflowsBytes: 0,
    memoryBytes: 0,
    fileHistoryBytes: 0,
    sessionCount: 0,
    archivedCount: 0,
    subagentFileCount: 0,
    toolResultFileCount: 0,
    orphanedSessionEnv: { count: 0, bytes: 0 },
    orphanedFileHistory: { count: 0, bytes: 0 },
    orphanedHistoryLines: { count: 0, totalLines: 0, fileBytes: 0 },
    auxCacheBytes: { pasteCache: 0, shellSnapshots: 0, debug: 0, total: 0 },
    activeSessionIds: [],
    runningProcesses: [],
    backups: [],
  };
}

function enrichRelationshipsAndDuplicates(sessions: SessionSummary[]): void {
  const byKey = new Map<string, SessionSummary>();
  const byAgentAndId = new Map<string, SessionSummary[]>();

  for (const s of sessions) {
    byKey.set(s.key, s);
    const groupKey = `${s.agent}:${s.id}`;
    const list = byAgentAndId.get(groupKey) ?? [];
    list.push(s);
    byAgentAndId.set(groupKey, list);
  }

  // Link direct children within the same storage source
  for (const s of sessions) {
    if (s.parentKey) {
      const parent = byKey.get(s.parentKey);
      if (parent && !parent.childKeys.includes(s.key)) {
        parent.childKeys.push(s.key);
      }
    }
  }

  // Flag duplicates across OpenCode 1.x JSON, 1.x SQLite, and 2.x SQLite
  // (Cursor's cross-source duplicates & Grok migration flags are computed in scanCursor)
  for (const group of byAgentAndId.values()) {
    if (group.length <= 1) continue;
    for (const s of group) {
      s.duplicateInSources = group
        .filter((other) => other.source !== s.source)
        .map((other) => other.source);
      if (s.agent === "opencode") {
        s.isMigratedLegacy =
          s.source !== "sqlite-v2" &&
          s.duplicateInSources.includes("sqlite-v2");
      }
    }
  }
}

export async function scanWorkspace(
  dataDir: string,
  claudeDir?: string | null,
  codexDir?: string | null,
  extra?: ExtraWorkspaceDirs
): Promise<ScanResponse> {
  const resolvedDir = path.resolve(dataDir);
  const candidateDbPaths = resolveOpenCodeDbPaths(resolvedDir);
  const existingDbPaths = candidateDbPaths.filter((p) => fs.existsSync(p));
  const jsonStoragePath = path.join(resolvedDir, "storage");

  const jsonResult = scanJsonV1(resolvedDir);
  const v1SessionsByKey = new Map<string, SessionSummary>();
  const v2SessionsByKey = new Map<string, SessionSummary>();
  let v1Available = false;
  let v2Available = false;
  const orphanedEvents = { count: 0, bytes: 0, aggregateCount: 0 };
  const tablesPresentSet = new Set<string>();
  let totalDbFileBytes = 0;
  let totalDbWalBytes = 0;
  let totalDbFreelistBytes = 0;

  for (const curDbPath of existingDbPaths) {
    const stats = await getDbFileStats(curDbPath);
    totalDbFileBytes += stats.fileBytes;
    totalDbWalBytes += stats.walBytes;
    totalDbFreelistBytes += stats.freelistBytes;

    try {
      const db = await openSqlite(curDbPath, { readonly: true });
      try {
        const tables = listTables(db);
        for (const t of tables) tablesPresentSet.add(t);
        const curV1 = scanSqliteV1(db, tables);
        if (curV1.available) v1Available = true;
        for (const s of curV1.sessions) {
          if (!v1SessionsByKey.has(s.key)) v1SessionsByKey.set(s.key, s);
        }
        const curV2 = scanSqliteV2(db, tables);
        if (curV2.available) v2Available = true;
        for (const s of curV2.sessions) {
          if (!v2SessionsByKey.has(s.key)) v2SessionsByKey.set(s.key, s);
        }
        const curOrphans = getOrphanedEventStats(db, tables);
        orphanedEvents.count += curOrphans.count;
        orphanedEvents.bytes += curOrphans.bytes;
        orphanedEvents.aggregateCount += curOrphans.aggregateCount;
      } finally {
        db.close();
      }
    } catch {
      // ignore corrupted/unreadable channel DB
    }
  }

  const v1Result = {
    available: v1Available,
    sessions: Array.from(v1SessionsByKey.values()),
  };
  const v2Result = {
    available: v2Available,
    sessions: Array.from(v2SessionsByKey.values()),
  };
  const tablesPresent = Array.from(tablesPresentSet).sort();

  const claudeResult =
    claudeDir && claudeDir.trim().length > 0
      ? scanClaudeCode(claudeDir)
      : {
          overview: emptyClaudeOverview(claudeDir),
          sessions: [] as SessionSummary[],
        };

  const codexResult =
    codexDir && codexDir.trim().length > 0
      ? await scanCodex(codexDir)
      : {
          overview: emptyCodexOverview(codexDir),
          sessions: [] as SessionSummary[],
        };

  const dshDir = extra?.dshDir;
  const dshResult =
    dshDir && dshDir.trim().length > 0
      ? scanDeepSeekHarness(dshDir)
      : {
          overview: emptyDeepSeekOverview(dshDir),
          sessions: [] as SessionSummary[],
        };

  const cursorDirs = resolveCursorDirsArg(extra);
  const cursorResult = cursorDirs
    ? await scanCursor(cursorDirs)
    : {
        overview: emptyCursorOverview({
          cursorDir: extra?.cursorDir ?? "",
          cursorAppDir: extra?.cursorAppDir ?? "",
          grokDir: extra?.grokDir ?? "",
        }),
        sessions: [] as SessionSummary[],
      };

  const agyDir = extra?.antigravityDir;
  const agyResult =
    agyDir && agyDir.trim().length > 0
      ? await scanAntigravity(agyDir)
      : {
          overview: emptyAntigravityOverview(agyDir),
          sessions: [] as SessionSummary[],
        };

  const piDir = extra?.piDir;
  const piResult =
    piDir && piDir.trim().length > 0
      ? scanPi(piDir)
      : {
          overview: emptyPiOverview(piDir),
          sessions: [] as SessionSummary[],
        };

  const opencodeSessions = [
    ...v2Result.sessions,
    ...v1Result.sessions,
    ...jsonResult.sessions,
  ];
  const sessions = [
    ...opencodeSessions,
    ...claudeResult.sessions,
    ...codexResult.sessions,
    ...dshResult.sessions,
    ...cursorResult.sessions,
    ...agyResult.sessions,
    ...piResult.sessions,
  ];
  enrichRelationshipsAndDuplicates(sessions);

  // Default order: newest updated first
  sessions.sort((a, b) => b.timeUpdated - a.timeUpdated);

  const dbStats = {
    exists: existingDbPaths.length > 0,
    fileBytes: totalDbFileBytes,
    walBytes: totalDbWalBytes,
    freelistBytes: totalDbFreelistBytes,
  };
  const primaryDbPath = existingDbPaths[0] ?? null;
  const jsonStorageExists = fs.existsSync(jsonStoragePath);
  const jsonStorageBytes = jsonStorageExists
    ? getDirectoryBytes(jsonStoragePath)
    : 0;
  const logDirBytes = getDirectoryBytes(path.join(resolvedDir, "log"));
  const snapshotDirBytes = getDirectoryBytesCached(
    path.join(resolvedDir, "snapshot"),
    60_000
  );
  const toolOutputDirBytes = getDirectoryBytesCached(
    path.join(resolvedDir, "tool-output"),
    60_000
  );
  const opencodeRunning = detectRunningOpencode();

  const summarize = (
    available: boolean,
    list: SessionSummary[]
  ): SourceStats => ({
    available,
    sessionCount: list.length,
    estimatedBytes: list.reduce((sum, s) => sum + s.bytes.total, 0),
    eventBytes: list.reduce(
      (sum, s) => sum + s.bytes.events + (s.bloatBytes ?? 0),
      0
    ),
  });

  const projectSet = new Set<string>();
  for (const s of sessions) {
    const dir = normalizeProjectPath(s.directory);
    const pid = normalizeProjectPath(s.projectId);
    if (dir) projectSet.add(dir);
    else if (pid) projectSet.add(pid);
  }
  const projectDirectoryExists: Record<string, boolean> = {};
  for (const proj of projectSet) {
    if (isAbsoluteProjectPath(proj)) {
      projectDirectoryExists[proj] = fs.existsSync(proj);
    }
  }

  const migratedLegacyCount = opencodeSessions.filter(
    (s) => s.isMigratedLegacy
  ).length;

  const claudeOv = claudeResult.overview;
  const claudeTotalDiskBytes =
    claudeOv.projectsDirBytes +
    claudeOv.fileHistoryBytes +
    claudeOv.orphanedSessionEnv.bytes +
    claudeOv.orphanedHistoryLines.fileBytes +
    claudeOv.auxCacheBytes.total;

  const codexOv = codexResult.overview;
  const codexSqliteSessions = codexResult.sessions.filter(
    (s) => s.source === "codex-sqlite"
  );
  const codexJsonlSessions = codexResult.sessions.filter(
    (s) => s.source === "codex-jsonl"
  );
  const codexTotalDiskBytes =
    codexOv.sessionsDirBytes +
    codexOv.archivedSessionsDirBytes +
    codexOv.stateDbBytes +
    codexOv.threadHistoryDbBytes +
    codexOv.logsDbBytes +
    codexOv.queueDbBytes +
    codexOv.turnMetadataDbBytes +
    codexOv.visualizationsBytes +
    codexOv.generatedImagesBytes +
    codexOv.auxCacheBytes.total;

  const opencodeTotalDiskBytes =
    dbStats.fileBytes + dbStats.walBytes + jsonStorageBytes + logDirBytes;

  const dshOv = dshResult.overview;
  const dshTotalDiskBytes = dshOv.sessionsDirBytes + dshOv.projcacheBytes;

  const cursorOv = cursorResult.overview;
  const cursorGrokSessions = cursorResult.sessions.filter(
    (s) => s.source === "cursor-grok"
  );
  const cursorVscdbSessions = cursorResult.sessions.filter(
    (s) => s.source === "cursor-vscdb"
  );
  const cursorCliSessions = cursorResult.sessions.filter(
    (s) => s.source === "cursor-cli"
  );
  const cursorTotalDiskBytes =
    cursorOv.grokSessionsBytes +
    cursorOv.vscdbBytes +
    cursorOv.cliChatsBytes +
    cursorOv.transcriptsBytes +
    cursorOv.agentStoresBytes +
    cursorOv.auxCacheBytes.total;

  const agyOv = agyResult.overview;
  const agyTotalDiskBytes =
    agyOv.conversationsDirBytes +
    agyOv.brainDirBytes +
    agyOv.summariesDbBytes +
    agyOv.auxCacheBytes.total;

  const piOv = piResult.overview;
  const piTotalDiskBytes = piOv.sessionsDirBytes + piOv.debugLogBytes;

  const agents: Record<AgentId, AgentSummaryInfo> = {
    opencode: {
      id: "opencode",
      label: "OpenCode",
      dataDir: resolvedDir,
      available: dbStats.exists || jsonStorageExists,
      sessionCount: opencodeSessions.length,
      totalBytes: opencodeTotalDiskBytes,
      runningCount: opencodeRunning.length,
    },
    "claude-code": {
      id: "claude-code",
      label: "Claude Code",
      dataDir: claudeOv.dataDir,
      available: claudeOv.exists,
      sessionCount: claudeOv.sessionCount,
      totalBytes: claudeTotalDiskBytes,
      runningCount: claudeOv.runningProcesses.length,
    },
    codex: {
      id: "codex",
      label: "Codex",
      dataDir: codexOv.dataDir,
      available: codexOv.exists,
      sessionCount: codexOv.sessionCount,
      totalBytes: codexTotalDiskBytes,
      runningCount: codexOv.runningProcesses.length,
    },
    "deepseek-harness": {
      id: "deepseek-harness",
      label: "DeepSeek Harness",
      dataDir: dshOv.dataDir,
      available: dshOv.exists,
      sessionCount: dshOv.sessionCount,
      totalBytes: dshTotalDiskBytes,
      runningCount: dshOv.runningProcesses.length,
    },
    cursor: {
      id: "cursor",
      label: "Cursor / Grok",
      dataDir: cursorOv.grokExists
        ? cursorOv.grokDir
        : cursorOv.vscdbExists
        ? cursorOv.cursorAppDir
        : cursorOv.cursorDir,
      available: cursorOv.exists,
      sessionCount: cursorOv.sessionCount,
      totalBytes: cursorTotalDiskBytes,
      runningCount: cursorOv.runningProcesses.length,
    },
    antigravity: {
      id: "antigravity",
      label: "Antigravity",
      dataDir: agyOv.dataDir,
      available: agyOv.exists,
      sessionCount: agyOv.sessionCount,
      totalBytes: agyTotalDiskBytes,
      runningCount: agyOv.runningProcesses.length,
    },
    pi: {
      id: "pi",
      label: "Pi",
      dataDir: piOv.dataDir,
      available: piOv.exists,
      sessionCount: piOv.sessionCount,
      totalBytes: piTotalDiskBytes,
      runningCount: piOv.runningProcesses.length,
    },
  };

  return {
    overview: {
      dataDir: resolvedDir,
      dbPath: primaryDbPath,
      dbExists: dbStats.exists,
      dbFileBytes: dbStats.fileBytes,
      dbWalBytes: dbStats.walBytes,
      dbFreelistBytes: dbStats.freelistBytes,
      jsonStoragePath,
      jsonStorageExists,
      jsonStorageBytes,
      logDirBytes,
      snapshotDirBytes,
      toolOutputDirBytes,
      sources: {
        "json-v1": summarize(jsonResult.available, jsonResult.sessions),
        "sqlite-v1": summarize(v1Result.available, v1Result.sessions),
        "sqlite-v2": summarize(v2Result.available, v2Result.sessions),
        "claude-jsonl": summarize(claudeOv.exists, claudeResult.sessions),
        "codex-sqlite": summarize(
          Boolean(codexOv.stateDbPath),
          codexSqliteSessions
        ),
        "codex-jsonl": summarize(
          codexJsonlSessions.length > 0,
          codexJsonlSessions
        ),
        "dsh-jsonl": summarize(dshOv.exists, dshResult.sessions),
        "cursor-grok": summarize(cursorOv.grokExists, cursorGrokSessions),
        "cursor-vscdb": summarize(cursorOv.vscdbExists, cursorVscdbSessions),
        "cursor-cli": summarize(cursorOv.cliExists, cursorCliSessions),
        "antigravity-db": summarize(agyOv.exists, agyResult.sessions),
        "pi-jsonl": summarize(piOv.exists, piResult.sessions),
      },
      orphanedEvents,
      migratedLegacyCount,
      tablesPresent,
      runningProcesses: opencodeRunning,
      backups: listBackups(resolvedDir, "opencode"),
      scannedAt: Date.now(),
    },
    claudeOverview: claudeOv,
    codexOverview: codexOv,
    deepseekOverview: dshOv,
    cursorOverview: cursorOv,
    antigravityOverview: agyOv,
    piOverview: piOv,
    agents,
    sessions,
    projects: Array.from(projectSet).sort((a, b) => a.localeCompare(b)),
    projectDirectoryExists,
  };
}

export async function peekSession(
  dataDir: string,
  key: string,
  claudeDir?: string | null,
  codexDir?: string | null,
  extra?: ExtraWorkspaceDirs
): Promise<SessionDetail | null> {
  const parsed = parseSessionKey(key);
  if (!parsed) return null;

  if (parsed.source === "claude-jsonl") {
    if (!claudeDir || claudeDir.trim().length === 0) return null;
    return peekClaudeSession(claudeDir, parsed.id);
  }

  if (parsed.source === "codex-sqlite" || parsed.source === "codex-jsonl") {
    if (!codexDir || codexDir.trim().length === 0) return null;
    return peekCodexSession(codexDir, parsed.id);
  }

  if (parsed.source === "dsh-jsonl") {
    if (!extra?.dshDir || extra.dshDir.trim().length === 0) return null;
    return peekDeepSeekSession(extra.dshDir, parsed.id);
  }

  if (
    parsed.source === "cursor-grok" ||
    parsed.source === "cursor-vscdb" ||
    parsed.source === "cursor-cli"
  ) {
    const cursorDirs = resolveCursorDirsArg(extra);
    if (!cursorDirs) return null;
    return peekCursorSession(cursorDirs, parsed.source, parsed.id);
  }

  if (parsed.source === "antigravity-db") {
    if (!extra?.antigravityDir || extra.antigravityDir.trim().length === 0) {
      return null;
    }
    return peekAntigravitySession(extra.antigravityDir, parsed.id);
  }

  if (parsed.source === "pi-jsonl") {
    if (!extra?.piDir || extra.piDir.trim().length === 0) {
      return null;
    }
    return peekPiSession(extra.piDir, parsed.id);
  }

  const resolvedDir = path.resolve(dataDir);
  const existingDbPaths = resolveOpenCodeDbPaths(resolvedDir).filter((p) =>
    fs.existsSync(p)
  );
  const dbExists = existingDbPaths.length > 0;

  if (parsed.source === "json-v1") {
    const summary = getJsonV1Summary(resolvedDir, parsed.id);
    if (!summary) return null;

    const dupeSet = new Set<StorageSource>();
    for (const curDbPath of existingDbPaths) {
      try {
        const db = await openSqlite(curDbPath, { readonly: true });
        try {
          const tables = listTables(db);
          if (
            tables.has("session") &&
            db.get(`SELECT 1 FROM session WHERE id = ?`, parsed.id)
          ) {
            dupeSet.add("sqlite-v1");
          }
          if (
            tables.has("session_v2") &&
            db.get(`SELECT 1 FROM session_v2 WHERE id = ?`, parsed.id)
          ) {
            dupeSet.add("sqlite-v2");
          }
        } finally {
          db.close();
        }
      } catch {
        // ignore unreadable DB
      }
    }
    const dupes = Array.from(dupeSet);
    summary.duplicateInSources = dupes;
    summary.isMigratedLegacy = dupes.includes("sqlite-v2");

    return peekJsonV1Session(resolvedDir, summary);
  }

  if (!dbExists) return null;

  for (const curDbPath of existingDbPaths) {
    try {
      const db = await openSqlite(curDbPath, { readonly: true });
      try {
        const tables = listTables(db);
        const summary =
          parsed.source === "sqlite-v1"
            ? getSqliteV1Summary(db, tables, parsed.id)
            : getSqliteV2Summary(db, tables, parsed.id);
        if (!summary) continue;

        const dupeSet = new Set<StorageSource>();
        if (hasJsonV1Session(resolvedDir, parsed.id)) {
          dupeSet.add("json-v1");
        }
        if (
          parsed.source !== "sqlite-v1" &&
          tables.has("session") &&
          db.get(`SELECT 1 FROM session WHERE id = ?`, parsed.id)
        ) {
          dupeSet.add("sqlite-v1");
        }
        if (
          parsed.source !== "sqlite-v2" &&
          tables.has("session_v2") &&
          db.get(`SELECT 1 FROM session_v2 WHERE id = ?`, parsed.id)
        ) {
          dupeSet.add("sqlite-v2");
        }
        const dupes = Array.from(dupeSet);
        summary.duplicateInSources = dupes;
        summary.isMigratedLegacy =
          summary.source !== "sqlite-v2" && dupes.includes("sqlite-v2");

        if (parsed.source === "sqlite-v1") {
          return peekSqliteV1Session(db, curDbPath, tables, summary);
        }
        return peekSqliteV2Session(db, curDbPath, tables, summary);
      } finally {
        db.close();
      }
    } catch {
      continue;
    }
  }
  return null;
}

async function expandWithDescendantsFast(
  resolvedDir: string,
  dbPaths: string[],
  initialKeys: string[]
): Promise<string[]> {
  const result = new Set<string>(initialKeys);
  const bySource = emptySourceRecord();

  for (const key of initialKeys) {
    const parsed = parseSessionKey(key);
    if (parsed) bySource[parsed.source].push(parsed.id);
  }

  // Expand SQLite descendants via indexed parent_id queries across all OpenCode DBs
  if (bySource["sqlite-v1"].length > 0 || bySource["sqlite-v2"].length > 0) {
    for (const curDbPath of dbPaths) {
      if (!fs.existsSync(curDbPath)) continue;
      try {
        const db = await openSqlite(curDbPath, { readonly: true });
        try {
          const tables = listTables(db);
          const expandTable = (
            source: "sqlite-v1" | "sqlite-v2",
            table: "session" | "session_v2",
            seedIds: string[]
          ) => {
            if (seedIds.length === 0 || !tables.has(table)) return;
            const cols = getTableColumns(db, table);
            if (!cols.has("parent_id")) return;
            const visited = new Set<string>(seedIds);
            const queue = [...seedIds];
            while (queue.length > 0) {
              const batch = queue.splice(0, 400);
              const ph = batch.map(() => "?").join(", ");
              const children = db.all<{ id: string }>(
                `SELECT id FROM ${table} WHERE parent_id IN (${ph})`,
                ...batch
              );
              for (const c of children) {
                if (!visited.has(c.id)) {
                  visited.add(c.id);
                  result.add(`${source}:${c.id}`);
                  queue.push(c.id);
                }
              }
            }
          };
          expandTable("sqlite-v1", "session", bySource["sqlite-v1"]);
          expandTable("sqlite-v2", "session_v2", bySource["sqlite-v2"]);
        } finally {
          db.close();
        }
      } catch {
        // ignore unreadable DB
      }
    }
  }

  // Expand JSON v1 descendants only if json-v1 keys were selected
  if (bySource["json-v1"].length > 0) {
    const jsonScan = scanJsonV1(resolvedDir);
    const childrenByParent = new Map<string, string[]>();
    for (const s of jsonScan.sessions) {
      if (s.parentKey) {
        const list = childrenByParent.get(s.parentKey) ?? [];
        list.push(s.key);
        childrenByParent.set(s.parentKey, list);
      }
    }
    const queue = bySource["json-v1"].map((id) => `json-v1:${id}`);
    while (queue.length > 0) {
      const cur = queue.pop()!;
      for (const ck of childrenByParent.get(cur) ?? []) {
        if (!result.has(ck)) {
          result.add(ck);
          queue.push(ck);
        }
      }
    }
  }

  return Array.from(result);
}

export async function deleteSessions(
  dataDir: string,
  req: DeleteRequest,
  claudeDir?: string | null,
  codexDir?: string | null,
  extra?: ExtraWorkspaceDirs
): Promise<DeleteResult> {
  const resolvedDir = path.resolve(dataDir);
  const existingDbPaths = resolveOpenCodeDbPaths(resolvedDir).filter((p) =>
    fs.existsSync(p)
  );
  const totalOpenCodeDbBytes = () =>
    existingDbPaths.reduce(
      (sum, p) =>
        sum +
        getFileSizeSafe(p) +
        getFileSizeSafe(`${p}-wal`) +
        getFileSizeSafe(`${p}-shm`),
      0
    );
  const mode: DeleteMode = req.mode ?? "delete";
  const warnings: string[] = [];

  const keysToDelete =
    req.includeChildren && mode === "delete"
      ? await expandWithDescendantsFast(resolvedDir, existingDbPaths, req.keys)
      : Array.from(new Set(req.keys));

  const bySource = emptySourceRecord();

  for (const key of keysToDelete) {
    const parsed = parseSessionKey(key);
    if (!parsed) {
      warnings.push(`Skipped invalid session key: ${key}`);
      continue;
    }
    bySource[parsed.source].push(parsed.id);
  }

  let hasSqliteWork =
    bySource["sqlite-v1"].length > 0 || bySource["sqlite-v2"].length > 0;
  let hasJsonWork = bySource["json-v1"].length > 0;
  const hasClaudeWork = bySource["claude-jsonl"].length > 0;
  let hasCodexWork =
    bySource["codex-sqlite"].length > 0 || bySource["codex-jsonl"].length > 0;
  let hasDshWork = bySource["dsh-jsonl"].length > 0;
  let hasCursorWork =
    bySource["cursor-grok"].length > 0 ||
    bySource["cursor-vscdb"].length > 0 ||
    bySource["cursor-cli"].length > 0;
  let hasAgyWork = bySource["antigravity-db"].length > 0;
  let hasPiWork = bySource["pi-jsonl"].length > 0;

  if (
    mode === "prune_bloat" &&
    (hasSqliteWork ||
      hasJsonWork ||
      hasCodexWork ||
      hasDshWork ||
      hasCursorWork ||
      hasAgyWork ||
      hasPiWork)
  ) {
    warnings.push(
      "Subagent/tool-result bloat pruning applies only to Claude Code sessions; other agent sessions were skipped."
    );
    bySource["json-v1"] = [];
    bySource["sqlite-v1"] = [];
    bySource["sqlite-v2"] = [];
    bySource["codex-sqlite"] = [];
    bySource["codex-jsonl"] = [];
    bySource["dsh-jsonl"] = [];
    bySource["cursor-grok"] = [];
    bySource["cursor-vscdb"] = [];
    bySource["cursor-cli"] = [];
    bySource["antigravity-db"] = [];
    bySource["pi-jsonl"] = [];
    hasSqliteWork = false;
    hasJsonWork = false;
    hasCodexWork = false;
    hasDshWork = false;
    hasCursorWork = false;
    hasAgyWork = false;
    hasPiWork = false;
  }

  // Only enforce the OpenCode running-process guard when actually mutating OpenCode data
  if (hasSqliteWork || hasJsonWork) {
    const running = detectRunningOpencode();
    if (running.length > 0 && !req.forceWhileRunning) {
      throw new Error(
        `OpenCode appears to be running (PID ${running
          .map((p) => p.pid)
          .join(", ")}). Close OpenCode before deleting sessions, or enable force override.`
      );
    }
  }

  if (
    !hasSqliteWork &&
    !hasJsonWork &&
    !hasClaudeWork &&
    !hasCodexWork &&
    !hasDshWork &&
    !hasCursorWork &&
    !hasAgyWork &&
    !hasPiWork
  ) {
    return {
      mode,
      deletedKeys: [],
      deletedBySource: emptySourceCountRecord(),
      filesRemoved: 0,
      rowsRemoved: 0,
      eventsRemoved: 0,
      backupPath: null,
      claudeBackupPath: null,
      codexBackupPath: null,
      deepseekBackupPath: null,
      cursorBackupPath: null,
      antigravityBackupPath: null,
      piBackupPath: null,
      dbBytesBefore: totalOpenCodeDbBytes(),
      dbBytesAfter: totalOpenCodeDbBytes(),
      jsonBytesFreed: 0,
      claudeBytesFreed: 0,
      codexBytesFreed: 0,
      deepseekBytesFreed: 0,
      cursorBytesFreed: 0,
      antigravityBytesFreed: 0,
      piBytesFreed: 0,
      vacuumRan: false,
      warnings,
    };
  }

  const dbBytesBefore = totalOpenCodeDbBytes();

  // Determine which OpenCode SQLite DBs actually hold targeted sessions before backing up
  const dbTargets: Array<{ dbPath: string; v1Ids: string[]; v2Ids: string[] }> = [];
  if (hasSqliteWork && existingDbPaths.length > 0) {
    for (const curDbPath of existingDbPaths) {
      const db = await openSqlite(curDbPath, { readonly: true });
      try {
        const tables = listTables(db);
        const matchIds = (table: "session" | "session_v2", ids: string[]) => {
          if (ids.length === 0 || !tables.has(table)) return [];
          const found: string[] = [];
          for (let i = 0; i < ids.length; i += 400) {
            const batch = ids.slice(i, i + 400);
            const ph = batch.map(() => "?").join(", ");
            const rows = db.all<{ id: string }>(
              `SELECT id FROM ${table} WHERE id IN (${ph})`,
              ...batch
            );
            for (const r of rows) found.push(r.id);
          }
          return found;
        };
        const v1Ids = matchIds("session", bySource["sqlite-v1"]);
        const v2Ids = matchIds("session_v2", bySource["sqlite-v2"]);
        if (v1Ids.length > 0 || v2Ids.length > 0) {
          dbTargets.push({ dbPath: curDbPath, v1Ids, v2Ids });
        }
      } finally {
        db.close();
      }
    }
  }

  let backupPath: string | null = null;
  if ((dbTargets.length > 0 || hasJsonWork) && req.createBackup !== false) {
    backupPath = createBackupDir(resolvedDir, "delete");
    for (const target of dbTargets) {
      await backupSqliteDb(target.dbPath, backupPath);
    }
  }

  const deletedKeys: string[] = [];
  const deletedBySource = emptySourceCountRecord();
  let filesRemoved = 0;
  let jsonBytesFreed = 0;
  let claudeBytesFreed = 0;
  let codexBytesFreed = 0;
  let deepseekBytesFreed = 0;
  let cursorBytesFreed = 0;
  let antigravityBytesFreed = 0;
  let piBytesFreed = 0;
  let claudeBackupPath: string | null = null;
  let codexBackupPath: string | null = null;
  let deepseekBackupPath: string | null = null;
  let cursorBackupPath: string | null = null;
  let antigravityBackupPath: string | null = null;
  let piBackupPath: string | null = null;
  let rowsRemoved = 0;
  let eventsRemoved = 0;
  let vacuumRan = false;

  if (hasJsonWork) {
    const res = deleteJsonV1Sessions(
      resolvedDir,
      bySource["json-v1"],
      backupPath
    );
    filesRemoved += res.filesRemoved;
    jsonBytesFreed += res.bytesFreed;
    deletedBySource["json-v1"] = res.deletedIds.length;
    for (const id of res.deletedIds) deletedKeys.push(`json-v1:${id}`);
  }

  const deletedV1Set = new Set<string>();
  const deletedV2Set = new Set<string>();
  for (const target of dbTargets) {
    const db = await openSqlite(target.dbPath, { readonly: false });
    try {
      if (target.v1Ids.length > 0) {
        const res = deleteSqliteV1Sessions(db, target.v1Ids);
        rowsRemoved += res.rowsRemoved;
        for (const id of res.deletedIds) {
          if (!deletedV1Set.has(id)) {
            deletedV1Set.add(id);
            deletedKeys.push(`sqlite-v1:${id}`);
          }
        }
      }
      if (target.v2Ids.length > 0) {
        const res = deleteSqliteV2Sessions(db, target.v2Ids);
        rowsRemoved += res.rowsRemoved;
        eventsRemoved += res.eventsRemoved;
        for (const id of res.deletedIds) {
          if (!deletedV2Set.has(id)) {
            deletedV2Set.add(id);
            deletedKeys.push(`sqlite-v2:${id}`);
          }
        }
      }
    } finally {
      db.close();
    }
  }
  deletedBySource["sqlite-v1"] = deletedV1Set.size;
  deletedBySource["sqlite-v2"] = deletedV2Set.size;

  if (hasClaudeWork) {
    if (!claudeDir || claudeDir.trim().length === 0) {
      throw new Error("Claude Code directory is not configured.");
    }
    const res = deleteClaudeSessions(claudeDir, bySource["claude-jsonl"], {
      mode,
      createBackup: req.createBackup,
      cleanHistoryJsonl: req.cleanHistoryJsonl,
      forceWhileRunning: req.forceWhileRunning,
    });
    filesRemoved += res.filesRemoved;
    claudeBytesFreed += res.bytesFreed;
    claudeBackupPath = res.backupPath;
    deletedBySource["claude-jsonl"] = res.deletedIds.length;
    for (const id of res.deletedIds) deletedKeys.push(`claude-jsonl:${id}`);
    warnings.push(...res.warnings);
  }

  if (hasCodexWork) {
    if (!codexDir || codexDir.trim().length === 0) {
      throw new Error("Codex directory is not configured.");
    }
    const codexSqliteSet = new Set(bySource["codex-sqlite"]);
    const codexJsonlSet = new Set(bySource["codex-jsonl"]);
    const allCodexIds = Array.from(
      new Set([...bySource["codex-sqlite"], ...bySource["codex-jsonl"]])
    );
    const res = await deleteCodexSessions(codexDir, allCodexIds, {
      includeChildren: req.includeChildren,
      createBackup: req.createBackup,
      vacuumAfter: req.vacuumAfter,
      cleanVisualizations: req.cleanVisualizations,
      cleanHistoryJsonl: req.cleanHistoryJsonl,
      forceWhileRunning: req.forceWhileRunning,
    });
    filesRemoved += res.filesRemoved;
    rowsRemoved += res.rowsRemoved;
    codexBytesFreed += res.bytesFreed;
    codexBackupPath = res.backupPath;
    if (res.vacuumRan) vacuumRan = true;
    for (const id of res.deletedIds) {
      if (codexJsonlSet.has(id) && !codexSqliteSet.has(id)) {
        deletedBySource["codex-jsonl"] += 1;
        deletedKeys.push(`codex-jsonl:${id}`);
      } else {
        deletedBySource["codex-sqlite"] += 1;
        deletedKeys.push(`codex-sqlite:${id}`);
      }
    }
    warnings.push(...res.warnings);
  }

  if (hasDshWork) {
    if (!extra?.dshDir || extra.dshDir.trim().length === 0) {
      throw new Error("DeepSeek Harness directory is not configured.");
    }
    const res = deleteDeepSeekSessions(extra.dshDir, bySource["dsh-jsonl"], {
      includeChildren: req.includeChildren,
      createBackup: req.createBackup,
      forceWhileRunning: req.forceWhileRunning,
    });
    filesRemoved += res.filesRemoved;
    deepseekBytesFreed += res.bytesFreed;
    deepseekBackupPath = res.backupPath;
    deletedBySource["dsh-jsonl"] = res.deletedIds.length;
    for (const id of res.deletedIds) deletedKeys.push(`dsh-jsonl:${id}`);
    warnings.push(...res.warnings);
  }

  if (hasCursorWork) {
    const cursorDirs = resolveCursorDirsArg(extra);
    if (!cursorDirs) {
      throw new Error("Cursor / Grok Build directories are not configured.");
    }
    const res = await deleteCursorSessions(
      cursorDirs,
      {
        grokIds: bySource["cursor-grok"],
        vscdbIds: bySource["cursor-vscdb"],
        cliIds: bySource["cursor-cli"],
      },
      {
        includeChildren: req.includeChildren,
        createBackup: req.createBackup,
        vacuumAfter: req.vacuumAfter,
        forceWhileRunning: req.forceWhileRunning,
      }
    );
    filesRemoved += res.filesRemoved;
    rowsRemoved += res.rowsRemoved;
    cursorBytesFreed += res.bytesFreed;
    cursorBackupPath = res.backupPath;
    if (res.vacuumRan) vacuumRan = true;
    deletedBySource["cursor-grok"] += res.deletedBySource["cursor-grok"];
    deletedBySource["cursor-vscdb"] += res.deletedBySource["cursor-vscdb"];
    deletedBySource["cursor-cli"] += res.deletedBySource["cursor-cli"];
    deletedKeys.push(...res.deletedKeys);
    warnings.push(...res.warnings);
  }

  if (hasAgyWork) {
    if (!extra?.antigravityDir || extra.antigravityDir.trim().length === 0) {
      throw new Error("Antigravity directory is not configured.");
    }
    const res = await deleteAntigravitySessions(
      extra.antigravityDir,
      bySource["antigravity-db"],
      {
        includeChildren: req.includeChildren,
        createBackup: req.createBackup,
        vacuumAfter: req.vacuumAfter,
        forceWhileRunning: req.forceWhileRunning,
      }
    );
    filesRemoved += res.filesRemoved;
    rowsRemoved += res.rowsRemoved;
    antigravityBytesFreed += res.bytesFreed;
    antigravityBackupPath = res.backupPath;
    if (res.vacuumRan) vacuumRan = true;
    deletedBySource["antigravity-db"] = res.deletedIds.length;
    for (const id of res.deletedIds) deletedKeys.push(`antigravity-db:${id}`);
    warnings.push(...res.warnings);
  }

  if (hasPiWork) {
    if (!extra?.piDir || extra.piDir.trim().length === 0) {
      throw new Error("Pi agent directory is not configured.");
    }
    const res = deletePiSessions(extra.piDir, bySource["pi-jsonl"], {
      createBackup: req.createBackup,
      forceWhileRunning: req.forceWhileRunning,
    });
    filesRemoved += res.filesRemoved;
    piBytesFreed += res.bytesFreed;
    piBackupPath = res.backupPath;
    deletedBySource["pi-jsonl"] = res.deletedIds.length;
    for (const id of res.deletedIds) deletedKeys.push(`pi-jsonl:${id}`);
    warnings.push(...res.warnings);
  }

  if (req.vacuumAfter && dbTargets.length > 0) {
    for (const target of dbTargets) {
      await vacuumDatabase(target.dbPath);
    }
    vacuumRan = true;
  }
  const dbBytesAfter = totalOpenCodeDbBytes();

  // Clean up empty OpenCode backup dir if no OpenCode sessions were actually deleted
  const opencodeDeletedCount =
    deletedBySource["json-v1"] +
    deletedBySource["sqlite-v1"] +
    deletedBySource["sqlite-v2"];
  if (backupPath && opencodeDeletedCount === 0) {
    try {
      const parentDir = path.dirname(backupPath);
      fs.rmSync(backupPath, { recursive: true, force: true });
      if (fs.existsSync(parentDir) && fs.readdirSync(parentDir).length === 0) {
        fs.rmdirSync(parentDir);
      }
      backupPath = null;
    } catch {
      // ignore
    }
  }

  return {
    mode,
    deletedKeys,
    deletedBySource,
    filesRemoved,
    rowsRemoved,
    eventsRemoved,
    backupPath:
      backupPath ??
      claudeBackupPath ??
      codexBackupPath ??
      deepseekBackupPath ??
      cursorBackupPath ??
      antigravityBackupPath ??
      piBackupPath,
    claudeBackupPath,
    codexBackupPath,
    deepseekBackupPath,
    cursorBackupPath,
    antigravityBackupPath,
    piBackupPath,
    dbBytesBefore,
    dbBytesAfter,
    jsonBytesFreed,
    claudeBytesFreed,
    codexBytesFreed,
    deepseekBytesFreed,
    cursorBytesFreed,
    antigravityBytesFreed,
    piBytesFreed,
    vacuumRan,
    warnings,
  };
}

export async function runMaintenance(
  dataDir: string,
  req: MaintenanceRequest,
  claudeDir?: string | null,
  codexDir?: string | null,
  extra?: ExtraWorkspaceDirs
): Promise<MaintenanceResult> {
  if (req.action.startsWith("claude_")) {
    if (!claudeDir || claudeDir.trim().length === 0) {
      throw new Error("Claude Code directory is not configured.");
    }
    return runClaudeMaintenance(claudeDir, req);
  }

  if (req.action.startsWith("codex_")) {
    if (!codexDir || codexDir.trim().length === 0) {
      throw new Error("Codex directory is not configured.");
    }
    return runCodexMaintenance(codexDir, req);
  }

  if (req.action.startsWith("dsh_")) {
    if (!extra?.dshDir || extra.dshDir.trim().length === 0) {
      throw new Error("DeepSeek Harness directory is not configured.");
    }
    return runDeepSeekMaintenance(extra.dshDir, req);
  }

  if (req.action.startsWith("cursor_")) {
    const cursorDirs = resolveCursorDirsArg(extra);
    if (!cursorDirs) {
      throw new Error("Cursor / Grok Build directories are not configured.");
    }
    return runCursorMaintenance(cursorDirs, req);
  }

  if (req.action.startsWith("agy_")) {
    if (!extra?.antigravityDir || extra.antigravityDir.trim().length === 0) {
      throw new Error("Antigravity directory is not configured.");
    }
    return runAntigravityMaintenance(extra.antigravityDir, req);
  }

  if (req.action.startsWith("pi_")) {
    if (!extra?.piDir || extra.piDir.trim().length === 0) {
      throw new Error("Pi agent directory is not configured.");
    }
    return runPiMaintenance(extra.piDir, req);
  }

  const resolvedDir = path.resolve(dataDir);
  const dbPath = resolveDbPath(resolvedDir);
  const existingDbPaths = resolveOpenCodeDbPaths(resolvedDir).filter((p) =>
    fs.existsSync(p)
  );
  const running = detectRunningOpencode();

  if (
    running.length > 0 &&
    !req.forceWhileRunning &&
    (req.action === "vacuum" || req.action === "purge_orphaned_events")
  ) {
    throw new Error(
      `OpenCode appears to be running (PID ${running
        .map((p) => p.pid)
        .join(", ")}). Close OpenCode before running SQLite maintenance, or enable force override.`
    );
  }

  if (req.action === "vacuum") {
    if (existingDbPaths.length === 0) {
      throw new Error(`No opencode.db found at ${dbPath}`);
    }
    const backupPath =
      req.createBackup === true
        ? createBackupDir(resolvedDir, "vacuum")
        : null;
    let bytesBefore = 0;
    let bytesAfter = 0;
    for (const curDbPath of existingDbPaths) {
      if (backupPath) {
        await backupSqliteDb(curDbPath, backupPath);
      }
      const vac = await vacuumDatabase(curDbPath);
      bytesBefore += vac.bytesBefore;
      bytesAfter += vac.bytesAfter;
    }
    return {
      action: "vacuum",
      message:
        existingDbPaths.length === 1
          ? "Completed WAL checkpoint and SQLite VACUUM."
          : `Completed WAL checkpoint and SQLite VACUUM across ${existingDbPaths.length} OpenCode databases.`,
      bytesBefore,
      bytesAfter,
      bytesFreed: Math.max(0, bytesBefore - bytesAfter),
      itemsRemoved: 0,
      backupPath,
    };
  }

  if (req.action === "purge_orphaned_events") {
    if (existingDbPaths.length === 0) {
      throw new Error(`No opencode.db found at ${dbPath}`);
    }
    let backupPath: string | null = null;
    if (req.createBackup !== false) {
      backupPath = createBackupDir(resolvedDir, "orphan-events");
      for (const curDbPath of existingDbPaths) {
        await backupSqliteDb(curDbPath, backupPath);
      }
    }
    let before = 0;
    let after = 0;
    let removed = 0;

    for (const curDbPath of existingDbPaths) {
      before +=
        getFileSizeSafe(curDbPath) +
        getFileSizeSafe(`${curDbPath}-wal`) +
        getFileSizeSafe(`${curDbPath}-shm`);
      const db = await openSqlite(curDbPath, { readonly: false });
      try {
        const res = purgeOrphanedEvents(db);
        removed += res.eventsRemoved;
      } finally {
        db.close();
      }
      const vac = await vacuumDatabase(curDbPath);
      after += vac.bytesAfter;
    }

    return {
      action: "purge_orphaned_events",
      message: `Purged ${removed} orphaned event rows and compacted OpenCode SQLite database${
        existingDbPaths.length === 1 ? "" : "s"
      }.`,
      bytesBefore: before,
      bytesAfter: after,
      bytesFreed: Math.max(0, before - after),
      itemsRemoved: removed,
      backupPath,
    };
  }

  if (req.action === "purge_legacy_json_dir") {
    const storageDir = path.join(resolvedDir, "storage");
    if (!fs.existsSync(storageDir)) {
      return {
        action: "purge_legacy_json_dir",
        message: "Legacy storage/ directory does not exist.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }
    const before = getDirectoryBytes(storageDir);
    let backupPath: string | null = null;
    if (req.createBackup !== false) {
      backupPath = createBackupDir(resolvedDir, "legacy-storage");
      fs.cpSync(storageDir, path.join(backupPath, "storage"), {
        recursive: true,
      });
    }
    fs.rmSync(storageDir, { recursive: true, force: true });
    return {
      action: "purge_legacy_json_dir",
      message: "Removed legacy 1.x storage/ directory.",
      bytesBefore: before,
      bytesAfter: 0,
      bytesFreed: before,
      itemsRemoved: 1,
      backupPath,
    };
  }

  if (req.action === "purge_logs") {
    const logDir = path.join(resolvedDir, "log");
    if (!fs.existsSync(logDir)) {
      return {
        action: "purge_logs",
        message: "No log/ directory found.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }
    const before = getDirectoryBytes(logDir);
    let removed = 0;
    for (const entry of fs.readdirSync(logDir, { withFileTypes: true })) {
      fs.rmSync(path.join(logDir, entry.name), {
        recursive: true,
        force: true,
      });
      removed += 1;
    }
    const after = getDirectoryBytes(logDir);
    return {
      action: "purge_logs",
      message: `Cleared ${removed} log entries from log/.`,
      bytesBefore: before,
      bytesAfter: after,
      bytesFreed: Math.max(0, before - after),
      itemsRemoved: removed,
      backupPath: null,
    };
  }

  throw new Error(`Unsupported maintenance action: ${String(req.action)}`);
}

function isSafeBackupName(name: string): boolean {
  if (
    !name ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    path.basename(name) !== name
  ) {
    return false;
  }
  return true;
}

function findBackupPathInRoot(rootDir: string, name: string): string | null {
  const roots = [
    path.resolve(rootDir, BACKUPS_DIR_NAME),
    ...LEGACY_BACKUPS_DIR_NAMES.map((dir) => path.resolve(rootDir, dir)),
  ];
  for (const backupsRoot of roots) {
    if (!fs.existsSync(backupsRoot)) continue;
    const candidate = path.resolve(backupsRoot, name);
    if (!candidate.startsWith(backupsRoot + path.sep)) continue;
    try {
      const lst = fs.lstatSync(candidate);
      if (!lst.isSymbolicLink() && lst.isDirectory()) {
        return candidate;
      }
    } catch {
      continue;
    }
  }
  return null;
}

function copyTreeMerge(
  srcDir: string,
  destRoot: string
): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  const resolvedDestRoot = path.resolve(destRoot);

  const walk = (curSrc: string) => {
    for (const entry of fs.readdirSync(curSrc, { withFileTypes: true })) {
      const srcPath = path.join(curSrc, entry.name);
      const rel = path.relative(srcDir, srcPath);
      const destPath = path.resolve(resolvedDestRoot, rel);
      if (
        destPath !== resolvedDestRoot &&
        !destPath.startsWith(resolvedDestRoot + path.sep)
      ) {
        continue;
      }
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        fs.mkdirSync(destPath, { recursive: true });
        walk(srcPath);
      } else if (entry.isFile()) {
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        if (
          destPath.endsWith(".db") ||
          destPath.endsWith(".sqlite") ||
          destPath.endsWith(".vscdb")
        ) {
          fs.rmSync(`${destPath}-wal`, { force: true });
          fs.rmSync(`${destPath}-shm`, { force: true });
        }
        fs.copyFileSync(srcPath, destPath);
        files += 1;
        bytes += getFileSizeSafe(destPath);
      }
    }
  };

  if (fs.existsSync(srcDir)) walk(srcDir);
  return { files, bytes };
}

function restoreSqliteFile(
  srcFile: string,
  destFile: string
): { files: number; bytes: number } {
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  // Remove stale WAL/SHM files so the self-contained VACUUM INTO backup opens cleanly
  fs.rmSync(`${destFile}-wal`, { force: true });
  fs.rmSync(`${destFile}-shm`, { force: true });
  fs.copyFileSync(srcFile, destFile);
  return { files: 1, bytes: getFileSizeSafe(destFile) };
}

export async function restoreAgentBackup(
  dataDir: string,
  req: RestoreBackupRequest,
  claudeDir?: string | null,
  codexDir?: string | null,
  extra?: ExtraWorkspaceDirs
): Promise<RestoreBackupResult> {
  const name = typeof req.name === "string" ? req.name.trim() : "";
  if (!isSafeBackupName(name)) {
    throw new Error(`Invalid backup name: ${String(req.name)}`);
  }

  const agent = req.agent;
  const force = Boolean(req.forceWhileRunning);
  const warnings: string[] = [];

  // Enforce running-process guard before restoring live agent files or SQLite DBs
  if (!force) {
    if (agent === "opencode") {
      const running = detectRunningOpencode();
      if (running.length > 0) {
        throw new Error(
          `OpenCode is currently running (PID ${running
            .map((p) => p.pid)
            .join(", ")}). Close OpenCode before restoring a backup, or enable force override.`
        );
      }
    } else if (agent === "codex") {
      const running = detectRunningCodex();
      if (running.length > 0) {
        throw new Error(
          `Codex is currently running (PID ${running
            .map((p) => p.pid)
            .join(", ")}). Close Codex before restoring a backup, or enable force override.`
        );
      }
    } else if (agent === "deepseek-harness") {
      const running = detectRunningDeepSeek();
      if (running.length > 0) {
        throw new Error(
          `DeepSeek Harness is currently running (PID ${running
            .map((p) => p.pid)
            .join(", ")}). Close DeepSeek Harness before restoring a backup, or enable force override.`
        );
      }
    } else if (agent === "cursor") {
      const running = detectRunningCursor(extra?.grokDir);
      if (running.length > 0) {
        throw new Error(
          `Cursor / Grok Build is currently running (PID ${running
            .map((p) => p.pid)
            .join(", ")}). Close Cursor / Grok Build before restoring a backup, or enable force override.`
        );
      }
    } else if (agent === "antigravity") {
      const running = detectRunningAntigravity();
      if (running.length > 0) {
        throw new Error(
          `Antigravity is currently running (PID ${running
            .map((p) => p.pid)
            .join(", ")}). Close Antigravity before restoring a backup, or enable force override.`
        );
      }
    } else if (agent === "pi") {
      const running = detectRunningPi();
      if (running.length > 0) {
        throw new Error(
          `Pi agent is currently running (PID ${running
            .map((p) => p.pid)
            .join(", ")}). Close Pi before restoring a backup, or enable force override.`
        );
      }
    }
  }

  let filesRestored = 0;
  let bytesRestored = 0;

  if (agent === "opencode") {
    const root = path.resolve(dataDir);
    const backupDir = findBackupPathInRoot(root, name);
    if (!backupDir) throw new Error(`OpenCode backup not found: ${name}`);

    const primaryDest = resolveDbPath(root);
    const primaryBase = path.basename(primaryDest);
    for (const entry of fs.readdirSync(backupDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (entry.name === primaryBase) {
        const r = restoreSqliteFile(path.join(backupDir, entry.name), primaryDest);
        filesRestored += r.files;
        bytesRestored += r.bytes;
      } else if (isOpenCodeDbFilename(entry.name)) {
        const r = restoreSqliteFile(
          path.join(backupDir, entry.name),
          path.join(root, entry.name)
        );
        filesRestored += r.files;
        bytesRestored += r.bytes;
      }
    }
    for (const sub of ["json-v1-storage", "storage"]) {
      const subDir = path.join(backupDir, sub);
      if (fs.existsSync(subDir)) {
        const r = copyTreeMerge(subDir, path.join(root, "storage"));
        filesRestored += r.files;
        bytesRestored += r.bytes;
      }
    }
  } else if (agent === "claude-code") {
    if (!claudeDir || !claudeDir.trim()) {
      throw new Error("Claude Code directory is not configured.");
    }
    const root = path.resolve(claudeDir);
    const backupDir = findBackupPathInRoot(root, name);
    if (!backupDir) throw new Error(`Claude Code backup not found: ${name}`);
    const payload = path.join(backupDir, "claude-code");
    const desktopPayload = path.join(backupDir, "claude-desktop");
    if (fs.existsSync(payload) || fs.existsSync(desktopPayload)) {
      if (fs.existsSync(payload)) {
        const r = copyTreeMerge(payload, root);
        filesRestored += r.files;
        bytesRestored += r.bytes;
      }
      if (fs.existsSync(desktopPayload)) {
        const appBase = resolveClaudeAppSupportBaseDir();
        for (const entry of fs.readdirSync(desktopPayload, {
          withFileTypes: true,
        })) {
          if (!entry.isDirectory() || !isSafeBackupName(entry.name)) continue;
          const r = copyTreeMerge(
            path.join(desktopPayload, entry.name),
            path.join(appBase, entry.name)
          );
          filesRestored += r.files;
          bytesRestored += r.bytes;
        }
      }
    } else {
      const r = copyTreeMerge(backupDir, root);
      filesRestored += r.files;
      bytesRestored += r.bytes;
    }
  } else if (agent === "codex") {
    if (!codexDir || !codexDir.trim()) {
      throw new Error("Codex directory is not configured.");
    }
    const root = path.resolve(codexDir);
    const backupDir = findBackupPathInRoot(root, name);
    if (!backupDir) throw new Error(`Codex backup not found: ${name}`);
    const sub = path.join(backupDir, "codex");
    if (fs.existsSync(sub)) {
      const r = copyTreeMerge(sub, root);
      filesRestored += r.files;
      bytesRestored += r.bytes;
    }
    for (const entry of fs.readdirSync(backupDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".sqlite")) {
        const r = restoreSqliteFile(
          path.join(backupDir, entry.name),
          path.join(root, entry.name)
        );
        filesRestored += r.files;
        bytesRestored += r.bytes;
      }
    }
  } else if (agent === "deepseek-harness") {
    if (!extra?.dshDir || !extra.dshDir.trim()) {
      throw new Error("DeepSeek Harness directory is not configured.");
    }
    const root = path.resolve(extra.dshDir);
    const backupDir = findBackupPathInRoot(root, name);
    if (!backupDir) throw new Error(`DeepSeek backup not found: ${name}`);
    const sub = path.join(backupDir, "dsh");
    const r = copyTreeMerge(fs.existsSync(sub) ? sub : backupDir, root);
    filesRestored += r.files;
    bytesRestored += r.bytes;
  } else if (agent === "antigravity") {
    if (!extra?.antigravityDir || !extra.antigravityDir.trim()) {
      throw new Error("Antigravity directory is not configured.");
    }
    const root = path.resolve(extra.antigravityDir);
    const backupDir = findBackupPathInRoot(root, name);
    if (!backupDir) throw new Error(`Antigravity backup not found: ${name}`);
    const sub = path.join(backupDir, "antigravity");
    if (fs.existsSync(sub)) {
      const r = copyTreeMerge(sub, root);
      filesRestored += r.files;
      bytesRestored += r.bytes;
    }
    const sumDb = path.join(backupDir, "conversation_summaries.db");
    if (fs.existsSync(sumDb)) {
      const r = restoreSqliteFile(
        sumDb,
        path.join(root, "conversation_summaries.db")
      );
      filesRestored += r.files;
      bytesRestored += r.bytes;
    }
  } else if (agent === "pi") {
    if (!extra?.piDir || !extra.piDir.trim()) {
      throw new Error("Pi agent directory is not configured.");
    }
    const root = normalizePiAgentDir(extra.piDir);
    const backupDir = findBackupPathInRoot(root, name);
    if (!backupDir) throw new Error(`Pi backup not found: ${name}`);
    const sessSub = path.join(backupDir, "sessions");
    if (fs.existsSync(sessSub)) {
      const r = copyTreeMerge(sessSub, path.join(root, "sessions"));
      filesRestored += r.files;
      bytesRestored += r.bytes;
    } else {
      const r = copyTreeMerge(backupDir, root);
      filesRestored += r.files;
      bytesRestored += r.bytes;
    }
  } else if (agent === "cursor") {
    const cursorDir = extra?.cursorDir?.trim()
      ? path.resolve(extra.cursorDir)
      : "";
    const cursorAppDir = extra?.cursorAppDir?.trim()
      ? path.resolve(extra.cursorAppDir)
      : "";
    const grokDir = extra?.grokDir?.trim() ? path.resolve(extra.grokDir) : "";
    const candidateRoots = Array.from(
      new Set([cursorDir, grokDir, cursorAppDir].filter(Boolean))
    );
    let backupDir: string | null = null;
    for (const root of candidateRoots) {
      backupDir = findBackupPathInRoot(root, name);
      if (backupDir) break;
    }
    if (!backupDir) throw new Error(`Cursor / Grok backup not found: ${name}`);

    const restoreSub = (subName: string, dest: string) => {
      if (!dest) return;
      const src = path.join(backupDir!, subName);
      if (fs.existsSync(src)) {
        const r = copyTreeMerge(src, dest);
        filesRestored += r.files;
        bytesRestored += r.bytes;
      }
    };
    restoreSub("grok", grokDir);
    restoreSub("grok-transcripts", grokDir);
    restoreSub("grok-stores", grokDir);
    restoreSub("grok-orphans", grokDir);
    restoreSub("cursor-cli", cursorDir);
    restoreSub("cursor-transcripts", cursorDir);
    restoreSub("cursor-stores", cursorAppDir || cursorDir);
    restoreSub("cursor-app-orphans", cursorAppDir);
    restoreSub("cursor-orphans", cursorDir || cursorAppDir);

    const dataDb = path.join(backupDir, "data.sqlite");
    if (fs.existsSync(dataDb) && grokDir) {
      const r = restoreSqliteFile(
        dataDb,
        path.join(grokDir, "agent-host-daemon", "data.sqlite")
      );
      filesRestored += r.files;
      bytesRestored += r.bytes;
    }
    const vscdb = path.join(backupDir, "state.vscdb");
    if (fs.existsSync(vscdb) && cursorAppDir) {
      const r = restoreSqliteFile(
        vscdb,
        path.join(cursorAppDir, "User", "globalStorage", "state.vscdb")
      );
      filesRestored += r.files;
      bytesRestored += r.bytes;
    }
    const searchDb = path.join(backupDir, "conversation-search.db");
    if (fs.existsSync(searchDb) && cursorAppDir) {
      const r = restoreSqliteFile(
        searchDb,
        path.join(
          cursorAppDir,
          "User",
          "globalStorage",
          "conversation-search.db"
        )
      );
      filesRestored += r.files;
      bytesRestored += r.bytes;
    }
  }

  if (filesRestored === 0) {
    warnings.push("Backup folder contained no restorable files.");
  }

  return {
    restoredName: name,
    agent,
    filesRestored,
    bytesRestored,
    warnings,
  };
}
