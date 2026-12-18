import fs from "node:fs";
import path from "node:path";
import {
  parseSessionKey,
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
  deleteJsonV1Sessions,
  peekJsonV1Session,
  scanJsonV1,
} from "./adapters/json-v1.js";
import {
  deleteSqliteV1Sessions,
  peekSqliteV1Session,
  scanSqliteV1,
} from "./adapters/sqlite-v1.js";
import {
  deleteSqliteV2Sessions,
  getOrphanedEventStats,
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
  getFileSizeSafe,
  listBackups,
  resolveDbPath,
  vacuumDatabase,
} from "./safety.js";
import { listTables, openSqlite } from "./sqlite-driver.js";

function enrichRelationshipsAndDuplicates(sessions: SessionSummary[]): void {
  const byKey = new Map<string, SessionSummary>();
  const byId = new Map<string, SessionSummary[]>();

  for (const s of sessions) {
    byKey.set(s.key, s);
    const list = byId.get(s.id) ?? [];
    list.push(s);
    byId.set(s.id, list);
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

  // Flag duplicates across 1.x JSON, 1.x SQLite, and 2.x SQLite
  for (const group of byId.values()) {
    if (group.length <= 1) continue;
    for (const s of group) {
      s.duplicateInSources = group
        .filter((other) => other.source !== s.source)
        .map((other) => other.source);
      s.isMigratedLegacy =
        s.source !== "sqlite-v2" && s.duplicateInSources.includes("sqlite-v2");
    }
  }
}

export async function scanWorkspace(dataDir: string): Promise<ScanResponse> {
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

  const sessions = [
    ...v2Result.sessions,
    ...v1Result.sessions,
    ...jsonResult.sessions,
  ];
  enrichRelationshipsAndDuplicates(sessions);

  // Default order: newest updated first
  sessions.sort((a, b) => b.timeUpdated - a.timeUpdated);

  const dbStats = await getDbFileStats(dbPath);
  const jsonStorageExists = fs.existsSync(jsonStoragePath);

  const summarize = (
    available: boolean,
    list: SessionSummary[]
  ): SourceStats => ({
    available,
    sessionCount: list.length,
    estimatedBytes: list.reduce((sum, s) => sum + s.bytes.total, 0),
    eventBytes: list.reduce((sum, s) => sum + s.bytes.events, 0),
  });

  const projectSet = new Set<string>();
  for (const s of sessions) {
    if (s.directory) projectSet.add(s.directory);
    else if (s.projectId) projectSet.add(s.projectId);
  }

  const migratedLegacyCount = sessions.filter((s) => s.isMigratedLegacy).length;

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
      jsonStorageBytes: jsonStorageExists
        ? getDirectoryBytes(jsonStoragePath)
        : 0,
      logDirBytes: getDirectoryBytes(path.join(resolvedDir, "log")),
      snapshotDirBytes: getDirectoryBytes(path.join(resolvedDir, "snapshot")),
      toolOutputDirBytes: getDirectoryBytes(
        path.join(resolvedDir, "tool-output")
      ),
      sources: {
        "json-v1": summarize(jsonResult.available, jsonResult.sessions),
        "sqlite-v1": summarize(v1Result.available, v1Result.sessions),
        "sqlite-v2": summarize(v2Result.available, v2Result.sessions),
      },
      orphanedEvents,
      migratedLegacyCount,
      tablesPresent,
      runningProcesses: detectRunningOpencode(),
      backups: listBackups(resolvedDir),
      scannedAt: Date.now(),
    },
    sessions,
    projects: Array.from(projectSet).sort((a, b) => a.localeCompare(b)),
  };
}

export async function peekSession(
  dataDir: string,
  key: string
): Promise<SessionDetail | null> {
  const parsed = parseSessionKey(key);
  if (!parsed) return null;

  const scan = await scanWorkspace(dataDir);
  const summary = scan.sessions.find((s) => s.key === key);
  if (!summary) return null;

  if (parsed.source === "json-v1") {
    return peekJsonV1Session(scan.overview.dataDir, summary);
  }

  const dbPath = resolveDbPath(scan.overview.dataDir);
  if (!fs.existsSync(dbPath)) return null;

  const db = await openSqlite(dbPath, { readonly: true });
  try {
    const tables = listTables(db);
    if (parsed.source === "sqlite-v1") {
      return peekSqliteV1Session(db, dbPath, tables, summary);
    }
    return peekSqliteV2Session(db, dbPath, tables, summary);
  } finally {
    db.close();
  }
}

function expandWithDescendants(
  initialKeys: string[],
  sessions: SessionSummary[]
): string[] {
  const byKey = new Map(sessions.map((s) => [s.key, s]));
  const result = new Set<string>();
  const queue = [...initialKeys];

  while (queue.length > 0) {
    const key = queue.pop()!;
    if (result.has(key)) continue;
    result.add(key);
    const node = byKey.get(key);
    if (node) {
      for (const childKey of node.childKeys) {
        if (!result.has(childKey)) queue.push(childKey);
      }
    }
  }
  return Array.from(result);
}

export async function deleteSessions(
  dataDir: string,
  req: DeleteRequest
): Promise<DeleteResult> {
  const resolvedDir = path.resolve(dataDir);
  const dbPath = resolveDbPath(resolvedDir);
  const warnings: string[] = [];

  const running = detectRunningOpencode();
  if (running.length > 0 && !req.forceWhileRunning) {
    throw new Error(
      `OpenCode appears to be running (PID ${running.map((p) => p.pid).join(", ")}). Close OpenCode before deleting sessions, or enable force override.`
    );
  }

  const scan = await scanWorkspace(resolvedDir);
  const keysToDelete = req.includeChildren
    ? expandWithDescendants(req.keys, scan.sessions)
    : Array.from(new Set(req.keys));

  const bySource: Record<StorageSource, string[]> = {
    "json-v1": [],
    "sqlite-v1": [],
    "sqlite-v2": [],
  };

  for (const key of keysToDelete) {
    const parsed = parseSessionKey(key);
    if (!parsed) {
      warnings.push(`Skipped invalid session key: ${key}`);
      continue;
    }
    bySource[parsed.source].push(parsed.id);
  }

  const hasSqliteWork =
    bySource["sqlite-v1"].length > 0 || bySource["sqlite-v2"].length > 0;
  const hasJsonWork = bySource["json-v1"].length > 0;

  if (!hasSqliteWork && !hasJsonWork) {
    return {
      deletedKeys: [],
      deletedBySource: { "json-v1": 0, "sqlite-v1": 0, "sqlite-v2": 0 },
      filesRemoved: 0,
      rowsRemoved: 0,
      eventsRemoved: 0,
      backupPath: null,
      dbBytesBefore: getFileSizeSafe(dbPath),
      dbBytesAfter: getFileSizeSafe(dbPath),
      jsonBytesFreed: 0,
      vacuumRan: false,
      warnings,
    };
  }

  const dbBytesBefore =
    getFileSizeSafe(dbPath) +
    getFileSizeSafe(`${dbPath}-wal`) +
    getFileSizeSafe(`${dbPath}-shm`);

  let backupPath: string | null = null;
  if (req.createBackup !== false) {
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
  };
  let filesRemoved = 0;
  let jsonBytesFreed = 0;
  let rowsRemoved = 0;
  let eventsRemoved = 0;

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

  let vacuumRan = false;
  let dbBytesAfter =
    getFileSizeSafe(dbPath) +
    getFileSizeSafe(`${dbPath}-wal`) +
    getFileSizeSafe(`${dbPath}-shm`);

  if (req.vacuumAfter && hasSqliteWork && fs.existsSync(dbPath)) {
    const vac = await vacuumDatabase(dbPath);
    dbBytesAfter = vac.bytesAfter;
    vacuumRan = true;
  }

  return {
    deletedKeys,
    deletedBySource,
    filesRemoved,
    rowsRemoved,
    eventsRemoved,
    backupPath,
    dbBytesBefore,
    dbBytesAfter,
    jsonBytesFreed,
    vacuumRan,
    warnings,
  };
}

export async function runMaintenance(
  dataDir: string,
  req: MaintenanceRequest
): Promise<MaintenanceResult> {
  const resolvedDir = path.resolve(dataDir);
  const dbPath = resolveDbPath(resolvedDir);
  const running = detectRunningOpencode();

  if (
    running.length > 0 &&
    !req.forceWhileRunning &&
    (req.action === "vacuum" || req.action === "purge_orphaned_events")
  ) {
    throw new Error(
      `OpenCode appears to be running (PID ${running.map((p) => p.pid).join(", ")}). Close OpenCode before running SQLite maintenance, or enable force override.`
    );
  }

  if (req.action === "vacuum") {
    if (!fs.existsSync(dbPath)) {
      throw new Error(`No opencode.db found at ${dbPath}`);
    }
    const backupPath =
      req.createBackup === true
        ? (() => {
            const dir = createBackupDir(resolvedDir, "vacuum");
            return dir;
          })()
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
