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
  type ScanResponse,
  type SessionDetail,
  type SessionSummary,
  type SourceStats,
  type StorageSource,
} from "../shared/types.js";
import {
  deleteClaudeSessions,
  peekClaudeSession,
  runClaudeMaintenance,
  scanClaudeCode,
} from "./adapters/claude-code.js";
import {
  deleteCodexSessions,
  emptyCodexOverview,
  peekCodexSession,
  runCodexMaintenance,
  scanCodex,
} from "./adapters/codex.js";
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
  backupSqliteDb,
  createBackupDir,
  detectRunningOpencode,
  getDbFileStats,
  getDirectoryBytes,
  getDirectoryBytesCached,
  getFileSizeSafe,
  listBackups,
  resolveDbPath,
  vacuumDatabase,
} from "./safety.js";
import { getTableColumns, listTables, openSqlite } from "./sqlite-driver.js";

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
      if (parent) {
        parent.childKeys.push(s.key);
      }
    }
  }

  // Flag duplicates across OpenCode 1.x JSON, 1.x SQLite, and 2.x SQLite
  for (const group of byAgentAndId.values()) {
    if (group.length <= 1) continue;
    for (const s of group) {
      s.duplicateInSources = group
        .filter((other) => other.source !== s.source)
        .map((other) => other.source);
      s.isMigratedLegacy =
        s.agent === "opencode" &&
        s.source !== "sqlite-v2" &&
        s.duplicateInSources.includes("sqlite-v2");
    }
  }
}

export async function scanWorkspace(
  dataDir: string,
  claudeDir?: string | null,
  codexDir?: string | null
): Promise<ScanResponse> {
  const resolvedDir = path.resolve(dataDir);
  const dbPath = resolveDbPath(resolvedDir);
  const jsonStoragePath = path.join(resolvedDir, "storage");

  const jsonResult = scanJsonV1(resolvedDir);
  let v1Result: { available: boolean; sessions: SessionSummary[] } = {
    available: false,
    sessions: [],
  };
  let v2Result: { available: boolean; sessions: SessionSummary[] } = {
    available: false,
    sessions: [],
  };
  let orphanedEvents = { count: 0, bytes: 0, aggregateCount: 0 };
  let tablesPresent: string[] = [];

  if (fs.existsSync(dbPath)) {
    const db = await openSqlite(dbPath, { readonly: true });
    try {
      const tables = listTables(db);
      tablesPresent = Array.from(tables).sort();
      v1Result = scanSqliteV1(db, tables);
      v2Result = scanSqliteV2(db, tables);
      orphanedEvents = getOrphanedEventStats(db, tables);
    } finally {
      db.close();
    }
  }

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

  const opencodeSessions = [
    ...v2Result.sessions,
    ...v1Result.sessions,
    ...jsonResult.sessions,
  ];
  const sessions = [
    ...opencodeSessions,
    ...claudeResult.sessions,
    ...codexResult.sessions,
  ];
  enrichRelationshipsAndDuplicates(sessions);

  // Default order: newest updated first
  sessions.sort((a, b) => b.timeUpdated - a.timeUpdated);

  const dbStats = await getDbFileStats(dbPath);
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
  };

  return {
    overview: {
      dataDir: resolvedDir,
      dbPath: dbStats.exists ? dbPath : null,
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
  codexDir?: string | null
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

  const resolvedDir = path.resolve(dataDir);
  const dbPath = resolveDbPath(resolvedDir);
  const dbExists = fs.existsSync(dbPath);

  if (parsed.source === "json-v1") {
    const summary = getJsonV1Summary(resolvedDir, parsed.id);
    if (!summary) return null;

    if (dbExists) {
      const db = await openSqlite(dbPath, { readonly: true });
      try {
        const tables = listTables(db);
        const dupes: StorageSource[] = [];
        if (
          tables.has("session") &&
          db.get(`SELECT 1 FROM session WHERE id = ?`, parsed.id)
        ) {
          dupes.push("sqlite-v1");
        }
        if (
          tables.has("session_v2") &&
          db.get(`SELECT 1 FROM session_v2 WHERE id = ?`, parsed.id)
        ) {
          dupes.push("sqlite-v2");
        }
        summary.duplicateInSources = dupes;
        summary.isMigratedLegacy = dupes.includes("sqlite-v2");
      } finally {
        db.close();
      }
    }

    return peekJsonV1Session(resolvedDir, summary);
  }

  if (!dbExists) return null;

  const db = await openSqlite(dbPath, { readonly: true });
  try {
    const tables = listTables(db);
    const summary =
      parsed.source === "sqlite-v1"
        ? getSqliteV1Summary(db, tables, parsed.id)
        : getSqliteV2Summary(db, tables, parsed.id);
    if (!summary) return null;

    const dupes: StorageSource[] = [];
    if (hasJsonV1Session(resolvedDir, parsed.id)) {
      dupes.push("json-v1");
    }
    if (
      parsed.source !== "sqlite-v1" &&
      tables.has("session") &&
      db.get(`SELECT 1 FROM session WHERE id = ?`, parsed.id)
    ) {
      dupes.push("sqlite-v1");
    }
    if (
      parsed.source !== "sqlite-v2" &&
      tables.has("session_v2") &&
      db.get(`SELECT 1 FROM session_v2 WHERE id = ?`, parsed.id)
    ) {
      dupes.push("sqlite-v2");
    }
    summary.duplicateInSources = dupes;
    summary.isMigratedLegacy =
      summary.source !== "sqlite-v2" && dupes.includes("sqlite-v2");

    if (parsed.source === "sqlite-v1") {
      return peekSqliteV1Session(db, dbPath, tables, summary);
    }
    return peekSqliteV2Session(db, dbPath, tables, summary);
  } finally {
    db.close();
  }
}

async function expandWithDescendantsFast(
  resolvedDir: string,
  dbPath: string,
  initialKeys: string[]
): Promise<string[]> {
  const result = new Set<string>(initialKeys);
  const bySource: Record<StorageSource, string[]> = {
    "json-v1": [],
    "sqlite-v1": [],
    "sqlite-v2": [],
    "claude-jsonl": [],
    "codex-sqlite": [],
    "codex-jsonl": [],
  };

  for (const key of initialKeys) {
    const parsed = parseSessionKey(key);
    if (parsed) bySource[parsed.source].push(parsed.id);
  }

  // Expand SQLite descendants via indexed parent_id queries (no full table scan)
  if (
    (bySource["sqlite-v1"].length > 0 || bySource["sqlite-v2"].length > 0) &&
    fs.existsSync(dbPath)
  ) {
    const db = await openSqlite(dbPath, { readonly: true });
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
  codexDir?: string | null
): Promise<DeleteResult> {
  const resolvedDir = path.resolve(dataDir);
  const dbPath = resolveDbPath(resolvedDir);
  const mode: DeleteMode = req.mode ?? "delete";
  const warnings: string[] = [];

  const keysToDelete =
    req.includeChildren && mode === "delete"
      ? await expandWithDescendantsFast(resolvedDir, dbPath, req.keys)
      : Array.from(new Set(req.keys));

  const bySource: Record<StorageSource, string[]> = {
    "json-v1": [],
    "sqlite-v1": [],
    "sqlite-v2": [],
    "claude-jsonl": [],
    "codex-sqlite": [],
    "codex-jsonl": [],
  };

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

  if (mode === "prune_bloat" && (hasSqliteWork || hasJsonWork || hasCodexWork)) {
    warnings.push(
      "Subagent/tool-result bloat pruning applies only to Claude Code sessions; other agent sessions were skipped."
    );
    bySource["json-v1"] = [];
    bySource["sqlite-v1"] = [];
    bySource["sqlite-v2"] = [];
    bySource["codex-sqlite"] = [];
    bySource["codex-jsonl"] = [];
    hasSqliteWork = false;
    hasJsonWork = false;
    hasCodexWork = false;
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

  if (!hasSqliteWork && !hasJsonWork && !hasClaudeWork && !hasCodexWork) {
    return {
      mode,
      deletedKeys: [],
      deletedBySource: {
        "json-v1": 0,
        "sqlite-v1": 0,
        "sqlite-v2": 0,
        "claude-jsonl": 0,
        "codex-sqlite": 0,
        "codex-jsonl": 0,
      },
      filesRemoved: 0,
      rowsRemoved: 0,
      eventsRemoved: 0,
      backupPath: null,
      claudeBackupPath: null,
      codexBackupPath: null,
      dbBytesBefore: getFileSizeSafe(dbPath),
      dbBytesAfter: getFileSizeSafe(dbPath),
      jsonBytesFreed: 0,
      claudeBytesFreed: 0,
      codexBytesFreed: 0,
      vacuumRan: false,
      warnings,
    };
  }

  const dbBytesBefore =
    getFileSizeSafe(dbPath) +
    getFileSizeSafe(`${dbPath}-wal`) +
    getFileSizeSafe(`${dbPath}-shm`);

  let backupPath: string | null = null;
  if ((hasSqliteWork || hasJsonWork) && req.createBackup !== false) {
    backupPath = createBackupDir(resolvedDir, "delete");
    if (hasSqliteWork && fs.existsSync(dbPath)) {
      await backupSqliteDb(dbPath, backupPath);
    }
  }

  const deletedKeys: string[] = [];
  const deletedBySource: Record<StorageSource, number> = {
    "json-v1": 0,
    "sqlite-v1": 0,
    "sqlite-v2": 0,
    "claude-jsonl": 0,
    "codex-sqlite": 0,
    "codex-jsonl": 0,
  };
  let filesRemoved = 0;
  let jsonBytesFreed = 0;
  let claudeBytesFreed = 0;
  let codexBytesFreed = 0;
  let claudeBackupPath: string | null = null;
  let codexBackupPath: string | null = null;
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

  if (hasSqliteWork && fs.existsSync(dbPath)) {
    const db = await openSqlite(dbPath, { readonly: false });
    try {
      if (bySource["sqlite-v1"].length > 0) {
        const res = deleteSqliteV1Sessions(db, bySource["sqlite-v1"]);
        rowsRemoved += res.rowsRemoved;
        deletedBySource["sqlite-v1"] = res.deletedIds.length;
        for (const id of res.deletedIds) deletedKeys.push(`sqlite-v1:${id}`);
      }
      if (bySource["sqlite-v2"].length > 0) {
        const res = deleteSqliteV2Sessions(db, bySource["sqlite-v2"]);
        rowsRemoved += res.rowsRemoved;
        eventsRemoved += res.eventsRemoved;
        deletedBySource["sqlite-v2"] = res.deletedIds.length;
        for (const id of res.deletedIds) deletedKeys.push(`sqlite-v2:${id}`);
      }
    } finally {
      db.close();
    }
  }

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

  let dbBytesAfter =
    getFileSizeSafe(dbPath) +
    getFileSizeSafe(`${dbPath}-wal`) +
    getFileSizeSafe(`${dbPath}-shm`);

  if (req.vacuumAfter && hasSqliteWork && fs.existsSync(dbPath)) {
    const vac = await vacuumDatabase(dbPath);
    dbBytesAfter = vac.bytesAfter;
    vacuumRan = true;
  }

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
    backupPath: backupPath ?? claudeBackupPath ?? codexBackupPath,
    claudeBackupPath,
    codexBackupPath,
    dbBytesBefore,
    dbBytesAfter,
    jsonBytesFreed,
    claudeBytesFreed,
    codexBytesFreed,
    vacuumRan,
    warnings,
  };
}

export async function runMaintenance(
  dataDir: string,
  req: MaintenanceRequest,
  claudeDir?: string | null,
  codexDir?: string | null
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

  const resolvedDir = path.resolve(dataDir);
  const dbPath = resolveDbPath(resolvedDir);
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
    if (!fs.existsSync(dbPath)) {
      throw new Error(`No opencode.db found at ${dbPath}`);
    }
    const backupPath =
      req.createBackup === true
        ? createBackupDir(resolvedDir, "vacuum")
        : null;
    if (backupPath) {
      await backupSqliteDb(dbPath, backupPath);
    }
    const vac = await vacuumDatabase(dbPath);
    return {
      action: "vacuum",
      message: "Completed WAL checkpoint and SQLite VACUUM.",
      bytesBefore: vac.bytesBefore,
      bytesAfter: vac.bytesAfter,
      bytesFreed: Math.max(0, vac.bytesBefore - vac.bytesAfter),
      itemsRemoved: 0,
      backupPath,
    };
  }

  if (req.action === "purge_orphaned_events") {
    if (!fs.existsSync(dbPath)) {
      throw new Error(`No opencode.db found at ${dbPath}`);
    }
    let backupPath: string | null = null;
    if (req.createBackup !== false) {
      backupPath = createBackupDir(resolvedDir, "orphan-events");
      await backupSqliteDb(dbPath, backupPath);
    }
    const before =
      getFileSizeSafe(dbPath) +
      getFileSizeSafe(`${dbPath}-wal`) +
      getFileSizeSafe(`${dbPath}-shm`);

    let removed = 0;
    const db = await openSqlite(dbPath, { readonly: false });
    try {
      const res = purgeOrphanedEvents(db);
      removed = res.eventsRemoved;
    } finally {
      db.close();
    }

    const vac = await vacuumDatabase(dbPath);
    return {
      action: "purge_orphaned_events",
      message: `Purged ${removed} orphaned event rows and compacted opencode.db.`,
      bytesBefore: before,
      bytesAfter: vac.bytesAfter,
      bytesFreed: Math.max(0, before - vac.bytesAfter),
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
