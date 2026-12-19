import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import zlib from "node:zlib";
import {
  isSafeSessionId,
  makeSessionKey,
  type CodexOverview,
  type EventTypeBreakdown,
  type MaintenanceRequest,
  type MaintenanceResult,
  type PeekDiffEntry,
  type PeekMessage,
  type PeekPart,
  type RunningProcessInfo,
  type SampleEventEntry,
  type SessionDetail,
  type SessionSummary,
} from "../../shared/types.js";
import {
  backupSqliteDb,
  createBackupDir,
  getDbFileStats,
  getDirectoryBytes,
  getDirectoryBytesCached,
  getFileSizeSafe,
  listBackups,
  vacuumDatabase,
} from "../safety.js";
import {
  getTableColumns,
  listTables,
  normalizeEpochMs,
  openSqlite,
  safeJsonParse,
} from "../sqlite-driver.js";

const HEAD_READ_BYTES = 24 * 1024;
const MAX_PEEK_MESSAGES = 250;
const UUID_RE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

interface DiscoveredRollout {
  id: string;
  filePath: string;
  size: number;
  mtimeMs: number;
  birthtimeMs: number;
  archived: boolean;
  compressed: boolean;
}

interface SessionIndexEntry {
  id: string;
  thread_name?: string;
  updated_at?: string;
}

interface ParsedSourceMeta {
  threadKind: string;
  parentThreadId: string | null;
  agentNickname: string | null;
  agentRole: string | null;
}

function safeReadDir(dirPath: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
}

function safeStat(filePath: string): fs.Stats | null {
  try {
    return fs.statSync(filePath);
  } catch {
    return null;
  }
}

function cleanupEmptyBackupDir(backupPath: string | null): void {
  if (!backupPath || !fs.existsSync(backupPath)) return;
  try {
    if (safeReadDir(backupPath).length === 0) {
      fs.rmdirSync(backupPath);
    }
  } catch {
    // ignore
  }
}

/**
 * Finds the highest versioned SQLite database matching `<prefix>_<N>.sqlite`
 * (e.g. `state_5.sqlite` > `state_4.sqlite`, `logs_2.sqlite` > `logs_1.sqlite`).
 */
export function findVersionedSqlite(
  codexDir: string,
  prefix: string
): string | null {
  const re = new RegExp(`^${prefix}_(\\d+)\\.sqlite$`);
  let bestPath: string | null = null;
  let bestVersion = -1;

  for (const entry of safeReadDir(codexDir)) {
    if (!entry.isFile()) continue;
    const m = re.exec(entry.name);
    if (!m) continue;
    const ver = Number(m[1]);
    if (ver > bestVersion) {
      bestVersion = ver;
      bestPath = path.join(codexDir, entry.name);
    }
  }
  return bestPath;
}

export function detectRunningCodex(): RunningProcessInfo[] {
  if (process.platform === "win32") return [];
  try {
    const out = execFileSync("ps", ["-eo", "pid=,args="], {
      encoding: "utf8",
      timeout: 2000,
    });
    const ownPid = process.pid;
    const parentPid = process.ppid;
    const matches: RunningProcessInfo[] = [];

    for (const rawLine of out.split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      const sp = line.indexOf(" ");
      if (sp <= 0) continue;
      const pid = Number(line.slice(0, sp));
      const cmd = line.slice(sp + 1).trim();
      if (!Number.isFinite(pid) || pid === ownPid || pid === parentPid) continue;

      const lower = cmd.toLowerCase();
      if (
        lower.includes("trajprune") ||
        lower.includes("agent-cleaner") ||
        lower.includes("opencode-cleaner") ||
        lower.includes("vitest") ||
        lower.includes("esbuild") ||
        lower.includes("crashpad_handler") ||
        lower.includes("aperitif renderer") ||
        lower.includes("--type=gpu-process") ||
        lower.includes("--type=utility")
      ) {
        continue;
      }

      const firstToken = cmd.split(/\s+/)[0] ?? "";
      const base = path.basename(firstToken).toLowerCase();
      const isCodexWriter =
        base === "codex" ||
        base === "codex.exe" ||
        base === "codex-cli" ||
        lower.includes("/codexcli.app/contents/macos/codex") ||
        /(^|\s)(\S*\/)?codex\s+(app-server|exec-server|exec|resume)(\s|$)/.test(
          lower
        );

      if (isCodexWriter) {
        matches.push({ pid, command: cmd.slice(0, 180), agent: "codex" });
      }
    }
    return matches;
  } catch {
    return [];
  }
}

function isWithinDir(targetPath: string, rootDir: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  return (
    resolvedTarget === resolvedRoot ||
    resolvedTarget.startsWith(resolvedRoot + path.sep)
  );
}

function extractThreadIdFromRolloutFilename(filename: string): string | null {
  const matches = filename.match(UUID_RE);
  if (!matches || matches.length === 0) return null;
  // For segmented/rotated rollouts `rollout-<ts>-<threadId>_<segmentId>.jsonl[.zst]`,
  // the FIRST UUID is always the owning thread ID!
  return matches[0];
}

function parseSourceMetadata(
  rawSource: unknown,
  rawThreadSource?: string | null
): ParsedSourceMeta {
  let threadKind = rawThreadSource?.trim() || "user";
  let parentThreadId: string | null = null;
  let agentNickname: string | null = null;
  let agentRole: string | null = null;

  const obj =
    typeof rawSource === "string"
      ? safeJsonParse<Record<string, unknown>>(rawSource)
      : rawSource && typeof rawSource === "object"
      ? (rawSource as Record<string, unknown>)
      : null;

  if (obj && obj.subagent && typeof obj.subagent === "object") {
    const sub = obj.subagent as Record<string, unknown>;
    if (sub.other === "guardian" || sub.other === "guardian_review") {
      if (!rawThreadSource) threadKind = "guardian_review";
    } else if (sub.thread_spawn && typeof sub.thread_spawn === "object") {
      if (!rawThreadSource) threadKind = "subagent";
      const sp = sub.thread_spawn as Record<string, unknown>;
      if (typeof sp.parent_thread_id === "string" && sp.parent_thread_id) {
        parentThreadId = sp.parent_thread_id;
      }
      if (typeof sp.agent_nickname === "string" && sp.agent_nickname) {
        agentNickname = sp.agent_nickname;
      }
      if (typeof sp.agent_role === "string" && sp.agent_role) {
        agentRole = sp.agent_role;
      }
    } else if (!rawThreadSource) {
      threadKind = "subagent";
    }
  }

  return { threadKind, parentThreadId, agentNickname, agentRole };
}

function discoverRolloutFiles(codexDir: string): {
  byId: Map<string, DiscoveredRollout[]>;
  byPath: Map<string, DiscoveredRollout>;
  sessionsDirBytes: number;
  archivedSessionsDirBytes: number;
} {
  const byId = new Map<string, DiscoveredRollout[]>();
  const byPath = new Map<string, DiscoveredRollout>();
  let sessionsDirBytes = 0;
  let archivedSessionsDirBytes = 0;

  const walk = (rootDir: string, archived: boolean) => {
    if (!fs.existsSync(rootDir)) return;
    const stack = [rootDir];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      for (const e of safeReadDir(cur)) {
        const full = path.join(cur, e.name);
        if (e.isDirectory()) {
          stack.push(full);
          continue;
        }
        if (!e.isFile()) continue;
        const isJsonl = e.name.endsWith(".jsonl");
        const isZst = e.name.endsWith(".jsonl.zst");
        if (!isJsonl && !isZst) continue;

        const st = safeStat(full);
        if (!st) continue;
        if (archived) archivedSessionsDirBytes += st.size;
        else sessionsDirBytes += st.size;

        const id = extractThreadIdFromRolloutFilename(e.name);
        if (!id) continue;

        const item: DiscoveredRollout = {
          id,
          filePath: full,
          size: st.size,
          mtimeMs: Math.round(st.mtimeMs),
          birthtimeMs: Math.round(st.birthtimeMs || st.mtimeMs),
          archived,
          compressed: isZst,
        };
        byPath.set(path.resolve(full), item);
        const list = byId.get(id) ?? [];
        list.push(item);
        byId.set(id, list);
      }
    }
  };

  walk(path.join(codexDir, "sessions"), false);
  walk(path.join(codexDir, "archived_sessions"), true);

  return { byId, byPath, sessionsDirBytes, archivedSessionsDirBytes };
}

/**
 * Indexes per-thread visualization folders (`visualizations/YYYY/MM/DD/<threadId>/`)
 * and `generated_images/<threadId>/` using cached directory byte counts.
 */
function indexPerThreadMedia(codexDir: string): {
  vizByThread: Map<string, { paths: string[]; bytes: number }>;
  genImgByThread: Map<string, { path: string; bytes: number }>;
  totalVizBytes: number;
  totalGenImgBytes: number;
} {
  const vizByThread = new Map<string, { paths: string[]; bytes: number }>();
  const genImgByThread = new Map<string, { path: string; bytes: number }>();
  let totalVizBytes = 0;
  let totalGenImgBytes = 0;

  const vizRoot = path.join(codexDir, "visualizations");
  if (fs.existsSync(vizRoot)) {
    // Structure: visualizations/YYYY/MM/DD/<threadId>/
    for (const yearEntry of safeReadDir(vizRoot)) {
      if (!yearEntry.isDirectory()) continue;
      const yearPath = path.join(vizRoot, yearEntry.name);
      for (const monthEntry of safeReadDir(yearPath)) {
        if (!monthEntry.isDirectory()) continue;
        const monthPath = path.join(yearPath, monthEntry.name);
        for (const dayEntry of safeReadDir(monthPath)) {
          if (!dayEntry.isDirectory()) continue;
          const dayPath = path.join(monthPath, dayEntry.name);
          for (const threadEntry of safeReadDir(dayPath)) {
            if (!threadEntry.isDirectory()) continue;
            const full = path.join(dayPath, threadEntry.name);
            const bytes = getDirectoryBytesCached(full, 60_000);
            totalVizBytes += bytes;
            const cur = vizByThread.get(threadEntry.name) ?? {
              paths: [],
              bytes: 0,
            };
            cur.paths.push(full);
            cur.bytes += bytes;
            vizByThread.set(threadEntry.name, cur);
          }
        }
      }
    }
  }

  const genRoot = path.join(codexDir, "generated_images");
  if (fs.existsSync(genRoot)) {
    for (const entry of safeReadDir(genRoot)) {
      if (!entry.isDirectory()) continue;
      const full = path.join(genRoot, entry.name);
      const bytes = getDirectoryBytesCached(full, 60_000);
      totalGenImgBytes += bytes;
      genImgByThread.set(entry.name, { path: full, bytes });
    }
  }

  return { vizByThread, genImgByThread, totalVizBytes, totalGenImgBytes };
}

function loadSessionIndex(codexDir: string): {
  map: Map<string, SessionIndexEntry>;
  totalLines: number;
  fileBytes: number;
} {
  const map = new Map<string, SessionIndexEntry>();
  const idxPath = path.join(codexDir, "session_index.jsonl");
  const st = safeStat(idxPath);
  if (!st || !st.isFile()) {
    return { map, totalLines: 0, fileBytes: 0 };
  }
  let totalLines = 0;
  try {
    const content = fs.readFileSync(idxPath, "utf8");
    for (const line of content.split("\n")) {
      if (!line.trim()) continue;
      totalLines += 1;
      const parsed = safeJsonParse<SessionIndexEntry>(line);
      if (parsed?.id) {
        map.set(parsed.id, parsed);
      }
    }
  } catch {
    // non-fatal
  }
  return { map, totalLines, fileBytes: st.size };
}

function inspectJsonlHeadMeta(filePath: string): {
  id: string | null;
  cwd: string | null;
  timestampMs: number;
  cliVersion: string | null;
  originator: string | null;
  gitBranch: string | null;
  model: string | null;
  firstUserText: string | null;
  sourceMeta: ParsedSourceMeta;
} {
  const result = {
    id: null as string | null,
    cwd: null as string | null,
    timestampMs: 0,
    cliVersion: null as string | null,
    originator: null as string | null,
    gitBranch: null as string | null,
    model: null as string | null,
    firstUserText: null as string | null,
    sourceMeta: {
      threadKind: "user",
      parentThreadId: null,
      agentNickname: null,
      agentRole: null,
    } as ParsedSourceMeta,
  };

  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, "r");
    const buf = Buffer.allocUnsafe(HEAD_READ_BYTES);
    const bytesRead = fs.readSync(fd, buf, 0, HEAD_READ_BYTES, 0);
    const text = buf.subarray(0, bytesRead).toString("utf8");
    const lines = text.split("\n");

    for (const line of lines) {
      if (!line || line[0] !== "{") continue;
      const obj = safeJsonParse<Record<string, unknown>>(line);
      if (!obj) continue;
      const payload =
        obj.payload && typeof obj.payload === "object"
          ? (obj.payload as Record<string, unknown>)
          : null;

      if (obj.type === "session_meta" && payload) {
        if (typeof payload.id === "string") result.id = payload.id;
        if (typeof payload.cwd === "string") result.cwd = payload.cwd;
        if (typeof payload.cli_version === "string") {
          result.cliVersion = payload.cli_version;
        }
        if (typeof payload.originator === "string") {
          result.originator = payload.originator;
        }
        result.timestampMs =
          normalizeEpochMs(payload.timestamp ?? obj.timestamp, 0) || 0;
        if (payload.git && typeof payload.git === "object") {
          const g = payload.git as Record<string, unknown>;
          if (typeof g.branch === "string") result.gitBranch = g.branch;
        }
        result.sourceMeta = parseSourceMetadata(payload.source);
        if (
          typeof payload.parent_thread_id === "string" &&
          payload.parent_thread_id &&
          !result.sourceMeta.parentThreadId
        ) {
          result.sourceMeta.parentThreadId = payload.parent_thread_id;
        }
      } else if (
        obj.type === "turn_context" &&
        payload &&
        typeof payload.model === "string" &&
        !result.model
      ) {
        result.model = payload.model;
      } else if (
        obj.type === "event_msg" &&
        payload?.type === "user_message" &&
        typeof payload.message === "string" &&
        !result.firstUserText
      ) {
        result.firstUserText = payload.message.trim().slice(0, 140);
      } else if (
        obj.type === "response_item" &&
        payload?.type === "message" &&
        payload.role === "user" &&
        !result.firstUserText
      ) {
        const content = payload.content;
        if (Array.isArray(content)) {
          for (const c of content) {
            if (
              c &&
              typeof c === "object" &&
              typeof (c as Record<string, unknown>).text === "string"
            ) {
              const t = String((c as Record<string, unknown>).text).trim();
              if (t && !t.startsWith("# AGENTS.md") && !t.startsWith("<environment_context>")) {
                result.firstUserText = t.slice(0, 140);
                break;
              }
            }
          }
        }
      }
    }
  } catch {
    // ignore read error
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
  return result;
}

function cleanTitle(raw: string | null | undefined, fallback: string): string {
  const s = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!s) return fallback;
  return s.length > 140 ? `${s.slice(0, 137)}…` : s;
}

function scanAuxCaches(codexDir: string): CodexOverview["auxCacheBytes"] {
  const tmp = getDirectoryBytesCached(path.join(codexDir, ".tmp"), 30_000);
  const cache = getDirectoryBytesCached(path.join(codexDir, "cache"), 30_000);
  const shellSnapshots = getDirectoryBytes(
    path.join(codexDir, "shell_snapshots")
  );
  let staleGlobalStateTmp = 0;
  for (const e of safeReadDir(codexDir)) {
    if (e.isFile() && e.name.startsWith("..codex-global-state.json.tmp-")) {
      staleGlobalStateTmp += getFileSizeSafe(path.join(codexDir, e.name));
    }
  }
  return {
    tmp,
    cache,
    shellSnapshots,
    staleGlobalStateTmp,
    total: tmp + cache + shellSnapshots + staleGlobalStateTmp,
  };
}

export function emptyCodexOverview(codexDir?: string | null): CodexOverview {
  return {
    dataDir: codexDir ? path.resolve(codexDir) : "",
    exists: false,
    stateDbPath: null,
    stateDbBytes: 0,
    stateDbFreelistBytes: 0,
    threadHistoryDbPath: null,
    threadHistoryDbBytes: 0,
    threadHistoryFreelistBytes: 0,
    logsDbPath: null,
    logsDbBytes: 0,
    queueDbBytes: 0,
    queueDbFreelistBytes: 0,
    turnMetadataDbBytes: 0,
    totalSqliteFreelistBytes: 0,
    sessionsDirBytes: 0,
    archivedSessionsDirBytes: 0,
    visualizationsBytes: 0,
    generatedImagesBytes: 0,
    memoriesBytes: 0,
    worktreesExists: false,
    worktreesCount: 0,
    sessionCount: 0,
    userThreadCount: 0,
    subagentThreadCount: 0,
    guardianReviewCount: 0,
    archivedThreadCount: 0,
    compressedRolloutCount: 0,
    orphanedHistoryThreads: 0,
    orphanedIndexLines: { count: 0, totalLines: 0, fileBytes: 0 },
    auxCacheBytes: {
      tmp: 0,
      cache: 0,
      shellSnapshots: 0,
      staleGlobalStateTmp: 0,
      total: 0,
    },
    runningProcesses: [],
    backups: [],
  };
}

export async function scanCodex(codexDir: string): Promise<{
  overview: CodexOverview;
  sessions: SessionSummary[];
}> {
  const resolvedDir = path.resolve(codexDir);
  if (!fs.existsSync(resolvedDir)) {
    return { overview: emptyCodexOverview(resolvedDir), sessions: [] };
  }

  const runningProcesses = detectRunningCodex();
  const stateDbPath = findVersionedSqlite(resolvedDir, "state");
  const threadHistoryDbPath = findVersionedSqlite(resolvedDir, "thread_history");
  const logsDbPath = findVersionedSqlite(resolvedDir, "logs");
  const queueDbPath = findVersionedSqlite(resolvedDir, "queue");
  const turnMetadataDbPath = findVersionedSqlite(resolvedDir, "turn_metadata");
  const memoriesDbPath = findVersionedSqlite(resolvedDir, "memories");

  const { byId: rolloutsById, byPath: rolloutsByPath, sessionsDirBytes, archivedSessionsDirBytes } =
    discoverRolloutFiles(resolvedDir);
  const { vizByThread, genImgByThread, totalVizBytes, totalGenImgBytes } =
    indexPerThreadMedia(resolvedDir);
  const sessionIdx = loadSessionIndex(resolvedDir);

  // Fast DB file + freelist stats
  const [stateStats, histStats, logsStats, queueStats, turnMetaStats] =
    await Promise.all([
      stateDbPath
        ? getDbFileStats(stateDbPath)
        : Promise.resolve({ exists: false, fileBytes: 0, walBytes: 0, freelistBytes: 0 }),
      threadHistoryDbPath
        ? getDbFileStats(threadHistoryDbPath)
        : Promise.resolve({ exists: false, fileBytes: 0, walBytes: 0, freelistBytes: 0 }),
      logsDbPath
        ? getDbFileStats(logsDbPath)
        : Promise.resolve({ exists: false, fileBytes: 0, walBytes: 0, freelistBytes: 0 }),
      queueDbPath
        ? getDbFileStats(queueDbPath)
        : Promise.resolve({ exists: false, fileBytes: 0, walBytes: 0, freelistBytes: 0 }),
      turnMetadataDbPath
        ? getDbFileStats(turnMetadataDbPath)
        : Promise.resolve({ exists: false, fileBytes: 0, walBytes: 0, freelistBytes: 0 }),
    ]);

  // Turn counts & projection state from thread_history_*.sqlite (indexed, fast!)
  const turnCountByThread = new Map<string, number>();
  const projectionIds = new Set<string>();
  if (threadHistoryDbPath && fs.existsSync(threadHistoryDbPath)) {
    try {
      const hdb = await openSqlite(threadHistoryDbPath, { readonly: true });
      try {
        const hTables = listTables(hdb);
        if (hTables.has("thread_turns")) {
          for (const row of hdb.all<{ thread_id: string; c: number }>(
            `SELECT thread_id, COUNT(*) AS c FROM thread_turns GROUP BY thread_id`
          )) {
            turnCountByThread.set(row.thread_id, Number(row.c ?? 0));
          }
        }
        if (hTables.has("thread_history_projection_state")) {
          for (const row of hdb.all<{ thread_id: string }>(
            `SELECT thread_id FROM thread_history_projection_state`
          )) {
            projectionIds.add(row.thread_id);
          }
        }
      } finally {
        hdb.close();
      }
    } catch {
      // non-fatal
    }
  }

  const sessions: SessionSummary[] = [];
  const seenThreadIds = new Set<string>();
  const seenRolloutPaths = new Set<string>();

  // 1. Read indexed threads from state_*.sqlite (modern Codex)
  if (stateDbPath && fs.existsSync(stateDbPath)) {
    try {
      const db = await openSqlite(stateDbPath, { readonly: true });
      try {
        const tables = listTables(db);
        if (tables.has("threads")) {
          const cols = getTableColumns(db, "threads");
          const parentByChild = new Map<string, string>();
          if (tables.has("thread_spawn_edges")) {
            for (const edge of db.all<{
              parent_thread_id: string;
              child_thread_id: string;
            }>(`SELECT parent_thread_id, child_thread_id FROM thread_spawn_edges`)) {
              parentByChild.set(edge.child_thread_id, edge.parent_thread_id);
            }
          }

          const optCol = (c: string, fallback = "NULL") =>
            cols.has(c) ? c : `${fallback} AS ${c}`;

          const rows = db.all<Record<string, unknown>>(`
            SELECT
              id,
              ${optCol("rollout_path", "''")},
              ${optCol("created_at", "0")},
              ${optCol("updated_at", "0")},
              ${optCol("created_at_ms")},
              ${optCol("updated_at_ms")},
              ${optCol("source", "''")},
              ${optCol("thread_source")},
              ${optCol("model_provider")},
              ${optCol("model")},
              ${optCol("cwd", "''")},
              ${optCol("title", "''")},
              ${optCol("name")},
              ${optCol("preview")},
              ${optCol("first_user_message")},
              ${optCol("tokens_used", "0")},
              ${optCol("archived", "0")},
              ${optCol("archived_at")},
              ${optCol("git_branch")},
              ${optCol("cli_version")},
              ${optCol("agent_nickname")},
              ${optCol("agent_role")},
              ${optCol("originator")},
              ${optCol("attached_thread_parent_id")}
            FROM threads
          `);

          for (const row of rows) {
            const id = String(row.id ?? "");
            if (!id) continue;
            seenThreadIds.add(id);

            // Collect ALL rollout segments for this thread (initial + rotated `<threadId>_<segmentId>` files)
            const rawRolloutPath = String(row.rollout_path ?? "");
            const threadRollouts = new Map<string, DiscoveredRollout>();
            for (const item of rolloutsById.get(id) ?? []) {
              threadRollouts.set(path.resolve(item.filePath), item);
            }
            if (rawRolloutPath) {
              const resolvedRollout = path.resolve(rawRolloutPath);
              const exact =
                rolloutsByPath.get(resolvedRollout) ??
                rolloutsByPath.get(`${resolvedRollout}.zst`);
              if (exact) {
                threadRollouts.set(path.resolve(exact.filePath), exact);
              }
            }

            let rolloutBytes = 0;
            let earliestBirth = 0;
            let latestMtime = 0;
            let anyArchivedRollout = false;
            let anyCompressedRollout = false;
            for (const [rp, item] of threadRollouts.entries()) {
              seenRolloutPaths.add(rp);
              rolloutBytes += item.size;
              if (!earliestBirth || item.birthtimeMs < earliestBirth) {
                earliestBirth = item.birthtimeMs;
              }
              if (item.mtimeMs > latestMtime) {
                latestMtime = item.mtimeMs;
              }
              if (item.archived) anyArchivedRollout = true;
              if (item.compressed) anyCompressedRollout = true;
            }

            const vizBytes = vizByThread.get(id)?.bytes ?? 0;
            const genImgBytes = genImgByThread.get(id)?.bytes ?? 0;
            const mediaBytes = vizBytes + genImgBytes;
            const totalBytes = rolloutBytes + mediaBytes;

            const srcMeta = parseSourceMetadata(
              row.source,
              typeof row.thread_source === "string" ? row.thread_source : null
            );
            const parentId =
              parentByChild.get(id) ??
              (typeof row.attached_thread_parent_id === "string" &&
              row.attached_thread_parent_id
                ? row.attached_thread_parent_id
                : srcMeta.parentThreadId);

            const isSubagent =
              srcMeta.threadKind === "subagent" ||
              srcMeta.threadKind === "guardian_review" ||
              Boolean(parentId);

            const timeCreated = normalizeEpochMs(
              row.created_at_ms ?? row.created_at,
              earliestBirth
            );
            const timeUpdated = normalizeEpochMs(
              row.updated_at_ms ?? row.updated_at,
              latestMtime || timeCreated
            );
            const isArchived =
              Number(row.archived ?? 0) === 1 || anyArchivedRollout;
            const timeArchived = isArchived
              ? normalizeEpochMs(row.archived_at, timeUpdated) || timeUpdated
              : null;

            const idxEntry = sessionIdx.map.get(id);
            const title = cleanTitle(
              (typeof row.name === "string" && row.name) ||
                idxEntry?.thread_name ||
                (typeof row.title === "string" && row.title) ||
                (typeof row.first_user_message === "string" &&
                  row.first_user_message) ||
                (typeof row.preview === "string" && row.preview) ||
                null,
              srcMeta.threadKind === "guardian_review"
                ? `Guardian review (${id.slice(0, 8)})`
                : `Codex thread ${id.slice(0, 8)}`
            );

            const provider =
              typeof row.model_provider === "string" && row.model_provider
                ? row.model_provider
                : null;
            const modelName =
              typeof row.model === "string" && row.model ? row.model : null;
            const fullModel =
              modelName && provider && !modelName.includes("/")
                ? `${provider}/${modelName}`
                : modelName;

            const nickname =
              (typeof row.agent_nickname === "string" && row.agent_nickname) ||
              srcMeta.agentNickname;
            const cwd =
              typeof row.cwd === "string" && row.cwd.trim() ? row.cwd : null;

            sessions.push({
              key: makeSessionKey("codex-sqlite", id),
              id,
              agent: "codex",
              source: "codex-sqlite",
              title,
              slug: null,
              projectId: cwd,
              directory: cwd,
              gitBranch:
                typeof row.git_branch === "string" && row.git_branch
                  ? row.git_branch
                  : null,
              parentId,
              parentKey: parentId
                ? makeSessionKey("codex-sqlite", parentId)
                : null,
              childKeys: [],
              isSubagent,
              threadKind: srcMeta.threadKind,
              agentNickname: nickname,
              originator:
                typeof row.originator === "string" && row.originator
                  ? row.originator
                  : null,
              isCompressed: anyCompressedRollout,
              version:
                typeof row.cli_version === "string" && row.cli_version
                  ? row.cli_version
                  : null,
              model: fullModel,
              timeCreated,
              timeUpdated,
              timeArchived,
              messageCount: turnCountByThread.get(id) ?? 0,
              partCount: 0,
              eventCount: 0,
              hasDiff: false,
              bytes: {
                session: 0,
                messages: rolloutBytes,
                parts: 0,
                events: 0,
                diffs: 0,
                visualizations: mediaBytes,
                total: totalBytes,
              },
              cost: null,
              tokensInput:
                Number(row.tokens_used ?? 0) > 0
                  ? Number(row.tokens_used)
                  : null,
              tokensOutput: null,
              tokensReasoning: null,
              duplicateInSources: [],
              isMigratedLegacy: false,
            });
          }
        }
      } finally {
        db.close();
      }
    } catch {
      // Fall back to rollout-only discovery below
    }
  }

  // 2. Discover any unindexed/legacy rollout files on disk (CLI-only Codex or orphaned rollouts)
  // Group unindexed segments by thread ID so multi-segment legacy threads appear once with full size!
  const unindexedByThread = new Map<string, DiscoveredRollout[]>();
  for (const [resolvedFilePath, item] of rolloutsByPath.entries()) {
    if (seenRolloutPaths.has(resolvedFilePath) || seenThreadIds.has(item.id)) {
      continue;
    }
    const list = unindexedByThread.get(item.id) ?? [];
    list.push(item);
    unindexedByThread.set(item.id, list);
  }

  for (const [threadId, segs] of unindexedByThread.entries()) {
    seenThreadIds.add(threadId);
    segs.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const primary = segs[0];
    const uncompressedSeg = segs.find((s) => !s.compressed);
    const meta = uncompressedSeg
      ? inspectJsonlHeadMeta(uncompressedSeg.filePath)
      : {
          id: threadId,
          cwd: null,
          timestampMs: primary.birthtimeMs,
          cliVersion: null,
          originator: null,
          gitBranch: null,
          model: null,
          firstUserText: null,
          sourceMeta: {
            threadKind: "user",
            parentThreadId: null,
            agentNickname: null,
            agentRole: null,
          },
        };

    const id = meta.id && isSafeSessionId(meta.id) ? meta.id : threadId;
    const idxEntry = sessionIdx.map.get(id);
    const totalRolloutBytes = segs.reduce((acc, s) => acc + s.size, 0);
    const earliestBirth = Math.min(...segs.map((s) => s.birthtimeMs));
    const latestMtime = Math.max(...segs.map((s) => s.mtimeMs));
    const vizBytes = vizByThread.get(id)?.bytes ?? 0;
    const genImgBytes = genImgByThread.get(id)?.bytes ?? 0;
    const mediaBytes = vizBytes + genImgBytes;
    const parentId = meta.sourceMeta.parentThreadId;
    const isSubagent =
      meta.sourceMeta.threadKind === "subagent" ||
      meta.sourceMeta.threadKind === "guardian_review" ||
      Boolean(parentId);

    sessions.push({
      key: makeSessionKey("codex-jsonl", id),
      id,
      agent: "codex",
      source: "codex-jsonl",
      title: cleanTitle(
        idxEntry?.thread_name || meta.firstUserText,
        `Codex rollout ${id.slice(0, 8)}`
      ),
      slug: null,
      projectId: meta.cwd,
      directory: meta.cwd,
      gitBranch: meta.gitBranch,
      parentId,
      parentKey: parentId ? makeSessionKey("codex-jsonl", parentId) : null,
      childKeys: [],
      isSubagent,
      threadKind: meta.sourceMeta.threadKind,
      agentNickname: meta.sourceMeta.agentNickname,
      originator: meta.originator,
      isCompressed: segs.some((s) => s.compressed),
      version: meta.cliVersion,
      model: meta.model,
      timeCreated: meta.timestampMs || earliestBirth,
      timeUpdated: latestMtime,
      timeArchived: segs.some((s) => s.archived) ? latestMtime : null,
      messageCount: turnCountByThread.get(id) ?? 0,
      partCount: 0,
      eventCount: 0,
      hasDiff: false,
      bytes: {
        session: 0,
        messages: totalRolloutBytes,
        parts: 0,
        events: 0,
        diffs: 0,
        visualizations: mediaBytes,
        total: totalRolloutBytes + mediaBytes,
      },
      cost: null,
      tokensInput: null,
      tokensOutput: null,
      tokensReasoning: null,
      duplicateInSources: [],
      isMigratedLegacy: false,
    });
  }

  // Count orphan rows in thread_history_1.sqlite and session_index.jsonl
  let orphanedHistoryThreads = 0;
  for (const tid of projectionIds) {
    if (!seenThreadIds.has(tid)) orphanedHistoryThreads += 1;
  }

  let orphanedIndexLinesCount = 0;
  for (const tid of sessionIdx.map.keys()) {
    if (!seenThreadIds.has(tid)) orphanedIndexLinesCount += 1;
  }

  let userThreadCount = 0;
  let subagentThreadCount = 0;
  let guardianReviewCount = 0;
  let archivedThreadCount = 0;
  let compressedRolloutCount = 0;

  for (const s of sessions) {
    if (s.threadKind === "guardian_review") guardianReviewCount += 1;
    else if (s.isSubagent) subagentThreadCount += 1;
    else userThreadCount += 1;
    if (s.timeArchived !== null) archivedThreadCount += 1;
    if (s.isCompressed) compressedRolloutCount += 1;
  }

  const memoriesBytes =
    getDirectoryBytes(path.join(resolvedDir, "memories")) +
    (memoriesDbPath
      ? getFileSizeSafe(memoriesDbPath) +
        getFileSizeSafe(`${memoriesDbPath}-wal`)
      : 0);

  const worktreesDir = path.join(resolvedDir, "worktrees");
  const worktreesExists = fs.existsSync(worktreesDir);
  const worktreesCount = worktreesExists
    ? safeReadDir(worktreesDir).filter((e) => e.isDirectory()).length
    : 0;

  const auxCacheBytes = scanAuxCaches(resolvedDir);
  const totalSqliteFreelistBytes =
    stateStats.freelistBytes +
    histStats.freelistBytes +
    logsStats.freelistBytes +
    queueStats.freelistBytes +
    turnMetaStats.freelistBytes;

  return {
    overview: {
      dataDir: resolvedDir,
      exists: true,
      stateDbPath,
      stateDbBytes: stateStats.fileBytes + stateStats.walBytes,
      stateDbFreelistBytes: stateStats.freelistBytes,
      threadHistoryDbPath,
      threadHistoryDbBytes: histStats.fileBytes + histStats.walBytes,
      threadHistoryFreelistBytes: histStats.freelistBytes,
      logsDbPath,
      logsDbBytes: logsStats.fileBytes + logsStats.walBytes,
      queueDbBytes: queueStats.fileBytes + queueStats.walBytes,
      queueDbFreelistBytes: queueStats.freelistBytes,
      turnMetadataDbBytes: turnMetaStats.fileBytes + turnMetaStats.walBytes,
      totalSqliteFreelistBytes,
      sessionsDirBytes,
      archivedSessionsDirBytes,
      visualizationsBytes: totalVizBytes,
      generatedImagesBytes: totalGenImgBytes,
      memoriesBytes,
      worktreesExists,
      worktreesCount,
      sessionCount: sessions.length,
      userThreadCount,
      subagentThreadCount,
      guardianReviewCount,
      archivedThreadCount,
      compressedRolloutCount,
      orphanedHistoryThreads,
      orphanedIndexLines: {
        count: orphanedIndexLinesCount,
        totalLines: sessionIdx.totalLines,
        fileBytes: sessionIdx.fileBytes,
      },
      auxCacheBytes,
      runningProcesses,
      backups: listBackups(resolvedDir, "codex"),
    },
    sessions,
  };
}

function normalizeHistoryDbItem(
  row: {
    item_id: string;
    item_type: string;
    rollout_ordinal: number;
    created_at_ms: number;
    item_json: string;
  },
  diffsOut: PeekDiffEntry[]
): PeekMessage | null {
  const parsed = safeJsonParse<Record<string, unknown>>(row.item_json);
  if (!parsed) return null;
  const itemType = String(parsed.type ?? row.item_type ?? "");
  const parts: PeekPart[] = [];
  let role = "assistant";

  if (itemType === "userMessage") {
    role = "user";
    const content = parsed.content;
    if (Array.isArray(content)) {
      content.forEach((c, idx) => {
        if (!c || typeof c !== "object") return;
        const rec = c as Record<string, unknown>;
        if (typeof rec.text === "string") {
          parts.push({
            id: `${row.item_id}:${idx}`,
            type: "text",
            text: rec.text,
            raw: rec,
          });
        } else {
          parts.push({
            id: `${row.item_id}:${idx}`,
            type: String(rec.type ?? "attachment"),
            text:
              typeof rec.path === "string"
                ? rec.path
                : typeof rec.url === "string"
                ? rec.url
                : undefined,
            raw: rec,
          });
        }
      });
    } else if (typeof parsed.text === "string") {
      parts.push({ id: row.item_id, type: "text", text: parsed.text, raw: parsed });
    }
  } else if (itemType === "agentMessage") {
    const text =
      typeof parsed.text === "string"
        ? parsed.text
        : Array.isArray(parsed.content)
        ? parsed.content
            .map((c) =>
              c && typeof c === "object" && typeof (c as Record<string, unknown>).text === "string"
                ? String((c as Record<string, unknown>).text)
                : ""
            )
            .filter(Boolean)
            .join("\n")
        : "";
    if (text) {
      parts.push({ id: row.item_id, type: "text", text, raw: parsed });
    }
  } else if (itemType === "reasoning") {
    const summaryArr = Array.isArray(parsed.summary) ? parsed.summary : [];
    const contentArr = Array.isArray(parsed.content) ? parsed.content : [];
    const pieces = [...summaryArr, ...contentArr]
      .map((x) =>
        typeof x === "string"
          ? x
          : x && typeof x === "object" && typeof (x as Record<string, unknown>).text === "string"
          ? String((x as Record<string, unknown>).text)
          : ""
      )
      .filter(Boolean);
    if (pieces.length === 0) return null;
    parts.push({
      id: row.item_id,
      type: "reasoning",
      text: pieces.join("\n"),
      raw: parsed,
    });
  } else if (itemType === "commandExecution") {
    const cmd = typeof parsed.command === "string" ? parsed.command : "";
    const out =
      typeof parsed.aggregatedOutput === "string"
        ? parsed.aggregatedOutput
        : typeof parsed.output === "string"
        ? parsed.output
        : undefined;
    parts.push({
      id: row.item_id,
      type: "tool",
      toolName: "shell",
      toolStatus:
        typeof parsed.status === "string"
          ? parsed.status
          : parsed.exitCode === 0
          ? "completed"
          : parsed.exitCode !== undefined
          ? `exit ${String(parsed.exitCode)}`
          : "completed",
      toolInput: cmd || { cwd: parsed.cwd },
      toolOutput: out?.slice(0, 12000),
      raw: parsed,
    });
  } else if (itemType === "fileChange") {
    const changes = Array.isArray(parsed.changes) ? parsed.changes : [];
    const filePaths: string[] = [];
    for (const ch of changes) {
      if (!ch || typeof ch !== "object") continue;
      const rec = ch as Record<string, unknown>;
      const fp = typeof rec.path === "string" ? rec.path : "file";
      filePaths.push(fp);
      const diffText = typeof rec.diff === "string" ? rec.diff : null;
      diffsOut.push({
        file: fp,
        after: diffText,
        raw: rec,
      });
    }
    parts.push({
      id: row.item_id,
      type: "tool",
      toolName: "fileChange",
      toolStatus:
        typeof parsed.status === "string" ? parsed.status : "applied",
      toolInput: filePaths.length > 0 ? filePaths : parsed.changes,
      toolOutput:
        changes.length > 0 &&
        typeof (changes[0] as Record<string, unknown>)?.diff === "string"
          ? String((changes[0] as Record<string, unknown>).diff).slice(0, 6000)
          : undefined,
      raw: parsed,
    });
  } else if (
    itemType === "mcpToolCall" ||
    itemType === "dynamicToolCall" ||
    itemType === "collabAgentToolCall" ||
    itemType === "webSearch"
  ) {
    const toolName =
      typeof parsed.tool === "string"
        ? parsed.tool
        : typeof parsed.name === "string"
        ? parsed.name
        : itemType;
    parts.push({
      id: row.item_id,
      type: "tool",
      toolName,
      toolStatus:
        typeof parsed.status === "string" ? parsed.status : "completed",
      toolInput: parsed.arguments ?? parsed.query ?? parsed.input,
      toolOutput:
        parsed.result !== undefined
          ? typeof parsed.result === "string"
            ? parsed.result.slice(0, 12000)
            : JSON.stringify(parsed.result, null, 2).slice(0, 12000)
          : undefined,
      raw: parsed,
    });
  } else if (itemType === "contextCompaction") {
    role = "system";
    parts.push({
      id: row.item_id,
      type: "compaction",
      text: "Context compacted",
      raw: parsed,
    });
  } else if (itemType === "subAgentActivity") {
    role = "assistant";
    const summary =
      typeof parsed.summary === "string"
        ? parsed.summary
        : typeof parsed.action === "string"
        ? parsed.action
        : typeof parsed.status === "string"
        ? `Subagent ${parsed.status}`
        : "Subagent activity";
    parts.push({
      id: row.item_id,
      type: "subagent",
      text: summary,
      raw: parsed,
    });
  } else if (itemType === "imageGeneration" || itemType === "imageView") {
    role = "assistant";
    parts.push({
      id: row.item_id,
      type: itemType,
      text:
        typeof parsed.prompt === "string"
          ? parsed.prompt
          : typeof parsed.path === "string"
          ? parsed.path
          : itemType,
      raw: parsed,
    });
  } else {
    return null;
  }

  if (parts.length === 0) return null;

  return {
    id: row.item_id,
    role,
    seq: Number(row.rollout_ordinal ?? 0),
    timeCreated: normalizeEpochMs(row.created_at_ms, 0) || null,
    model: null,
    parts,
    raw: parsed,
  };
}

async function streamPeekRolloutFile(
  filePath: string,
  compressed: boolean
): Promise<{
  messages: PeekMessage[];
  messagesTruncated: boolean;
  eventBreakdown: EventTypeBreakdown[];
}> {
  const messages: PeekMessage[] = [];
  const typeStats = new Map<string, { count: number; bytes: number }>();
  const toolByCallId = new Map<string, PeekPart>();
  let totalMessages = 0;

  let inputStream: NodeJS.ReadableStream = fs.createReadStream(filePath);
  if (compressed) {
    const createZstd = (
      zlib as unknown as {
        createZstdDecompress?: () => NodeJS.ReadWriteStream;
      }
    ).createZstdDecompress;
    if (!createZstd) {
      return {
        messages: [
          {
            id: "zst-unsupported",
            role: "system",
            seq: 1,
            timeCreated: null,
            model: null,
            parts: [
              {
                id: "zst-note",
                type: "text",
                text: "This rollout is Zstandard-compressed (.jsonl.zst) and cannot be decompressed on this runtime without thread_history_*.sqlite.",
                raw: null,
              },
            ],
            raw: null,
          },
        ],
        messagesTruncated: false,
        eventBreakdown: [],
      };
    }
    inputStream = inputStream.pipe(createZstd());
  }

  const rl = readline.createInterface({
    input: inputStream,
    crlfDelay: Infinity,
  });

  let seq = 0;
  // Cap raw line processing on colossal unindexed rollouts (> 200k lines) so UI stays instant
  let linesRead = 0;
  const MAX_LINES = 150_000;
  let hitLineCap = false;

  try {
    for await (const line of rl) {
      linesRead += 1;
      if (linesRead > MAX_LINES) {
        hitLineCap = true;
        break;
      }
      if (!line || line[0] !== "{") continue;
      const rec = safeJsonParse<Record<string, unknown>>(line);
      if (!rec) continue;
      const topType = typeof rec.type === "string" ? rec.type : "unknown";
      const payload =
        rec.payload && typeof rec.payload === "object"
          ? (rec.payload as Record<string, unknown>)
          : null;
      const subType =
        typeof payload?.type === "string" ? `${topType}:${payload.type}` : topType;
      const stat = typeStats.get(subType) ?? { count: 0, bytes: 0 };
      stat.count += 1;
      stat.bytes += Buffer.byteLength(line, "utf8");
      typeStats.set(subType, stat);

      const ts = normalizeEpochMs(rec.timestamp, 0) || null;

      if (topType === "response_item" && payload) {
        const pType = String(payload.type ?? "");
        if (pType === "message") {
          const role =
            typeof payload.role === "string" ? payload.role : "assistant";
          const content = payload.content;
          const parts: PeekPart[] = [];
          if (typeof content === "string" && content.trim()) {
            parts.push({ id: `r-${seq}:0`, type: "text", text: content, raw: content });
          } else if (Array.isArray(content)) {
            content.forEach((c, idx) => {
              if (!c || typeof c !== "object") return;
              const cr = c as Record<string, unknown>;
              if (typeof cr.text === "string" && cr.text.trim()) {
                parts.push({
                  id: `r-${seq}:${idx}`,
                  type: "text",
                  text: cr.text,
                  raw: cr,
                });
              }
            });
          }
          if (parts.length > 0) {
            seq += 1;
            totalMessages += 1;
            messages.push({
              id: `r-${seq}`,
              role,
              seq,
              timeCreated: ts,
              model: null,
              parts,
              raw: rec,
            });
          }
        } else if (pType === "reasoning") {
          const summary = Array.isArray(payload.summary)
            ? payload.summary
                .map((s) =>
                  s && typeof s === "object" && typeof (s as Record<string, unknown>).text === "string"
                    ? String((s as Record<string, unknown>).text)
                    : ""
                )
                .filter(Boolean)
                .join("\n")
            : "";
          if (summary) {
            seq += 1;
            totalMessages += 1;
            messages.push({
              id: `rs-${seq}`,
              role: "assistant",
              seq,
              timeCreated: ts,
              model: null,
              parts: [
                {
                  id: `rs-${seq}:0`,
                  type: "reasoning",
                  text: summary,
                  raw: payload,
                },
              ],
              raw: rec,
            });
          }
        } else if (pType === "function_call" || pType === "custom_tool_call") {
          seq += 1;
          totalMessages += 1;
          const part: PeekPart = {
            id: `tc-${seq}`,
            type: "tool",
            toolName: typeof payload.name === "string" ? payload.name : pType,
            toolStatus: "invoked",
            toolInput:
              typeof payload.arguments === "string"
                ? safeJsonParse(payload.arguments) ?? payload.arguments
                : payload.input,
            raw: payload,
          };
          if (typeof payload.call_id === "string" && payload.call_id) {
            toolByCallId.set(payload.call_id, part);
          }
          messages.push({
            id: `tc-${seq}`,
            role: "assistant",
            seq,
            timeCreated: ts,
            model: null,
            parts: [part],
            raw: rec,
          });
        } else if (
          pType === "function_call_output" ||
          pType === "custom_tool_call_output"
        ) {
          const callId =
            typeof payload.call_id === "string" ? payload.call_id : "";
          const outText =
            typeof payload.output === "string"
              ? payload.output
              : JSON.stringify(payload.output ?? "");
          const target = callId ? toolByCallId.get(callId) : undefined;
          if (target) {
            target.toolOutput = outText.slice(0, 12000);
            target.toolStatus = "completed";
          }
        } else if (pType === "compaction") {
          seq += 1;
          totalMessages += 1;
          const encLen =
            typeof payload.encrypted_content === "string"
              ? payload.encrypted_content.length
              : 0;
          messages.push({
            id: `cmp-${seq}`,
            role: "system",
            seq,
            timeCreated: ts,
            model: null,
            parts: [
              {
                id: `cmp-${seq}:0`,
                type: "compaction",
                text:
                  encLen > 0
                    ? `Encrypted context compaction snapshot (${(
                        encLen / 1024
                      ).toFixed(1)} KB)`
                    : "Context compaction checkpoint",
                raw: { type: "compaction", id: payload.id, bytes: encLen },
              },
            ],
            raw: { type: "compaction", id: payload.id, bytes: encLen },
          });
        }
      } else if (topType === "event_msg" && payload) {
        if (
          payload.type === "user_message" &&
          typeof payload.message === "string" &&
          payload.message.trim()
        ) {
          seq += 1;
          totalMessages += 1;
          messages.push({
            id: `ev-${seq}`,
            role: "user",
            seq,
            timeCreated: ts,
            model: null,
            parts: [
              {
                id: `ev-${seq}:0`,
                type: "text",
                text: payload.message,
                raw: payload,
              },
            ],
            raw: rec,
          });
        } else if (
          payload.type === "agent_message" &&
          typeof payload.message === "string" &&
          payload.message.trim()
        ) {
          seq += 1;
          totalMessages += 1;
          messages.push({
            id: `ev-${seq}`,
            role: "assistant",
            seq,
            timeCreated: ts,
            model: null,
            parts: [
              {
                id: `ev-${seq}:0`,
                type: "text",
                text: payload.message,
                raw: payload,
              },
            ],
            raw: rec,
          });
        } else if (payload.type === "thread_settings_applied") {
          const settings =
            payload.thread_settings &&
            typeof payload.thread_settings === "object"
              ? (payload.thread_settings as Record<string, unknown>)
              : null;
          const model =
            typeof settings?.model === "string"
              ? settings.model
              : typeof payload.model === "string"
              ? payload.model
              : null;
          const reviewer =
            typeof settings?.approvals_reviewer === "string"
              ? settings.approvals_reviewer
              : typeof payload.approvals_reviewer === "string"
              ? payload.approvals_reviewer
              : null;
          seq += 1;
          totalMessages += 1;
          messages.push({
            id: `ev-${seq}`,
            role: "system",
            seq,
            timeCreated: ts,
            model,
            parts: [
              {
                id: `ev-${seq}:0`,
                type: "settings",
                text: [
                  "Thread settings applied",
                  model ? `model=${model}` : null,
                  reviewer ? `reviewer=${reviewer}` : null,
                ]
                  .filter(Boolean)
                  .join(" · "),
                raw: payload,
              },
            ],
            raw: rec,
          });
        }
      }

      if (messages.length > MAX_PEEK_MESSAGES) {
        messages.shift();
      }
    }
  } catch {
    // non-fatal on partial/corrupt zst tail
  } finally {
    rl.close();
  }

  const eventBreakdown: EventTypeBreakdown[] = Array.from(typeStats.entries())
    .map(([type, st]) => ({ type, count: st.count, bytes: st.bytes }))
    .sort((a, b) => b.bytes - a.bytes);

  return {
    messages,
    messagesTruncated: hitLineCap || totalMessages > MAX_PEEK_MESSAGES,
    eventBreakdown,
  };
}

export async function peekCodexSession(
  codexDir: string,
  threadId: string
): Promise<SessionDetail | null> {
  if (!isSafeSessionId(threadId)) return null;
  const resolvedDir = path.resolve(codexDir);
  if (!fs.existsSync(resolvedDir)) return null;

  const storagePaths: string[] = [];
  const stateDbPath = findVersionedSqlite(resolvedDir, "state");
  const threadHistoryDbPath = findVersionedSqlite(resolvedDir, "thread_history");

  let summary: SessionSummary | null = null;
  let rolloutFilePath: string | null = null;
  let rolloutCompressed = false;

  // Fast O(1) indexed lookup in state_*.sqlite first
  if (stateDbPath && fs.existsSync(stateDbPath)) {
    try {
      const db = await openSqlite(stateDbPath, { readonly: true });
      try {
        const tables = listTables(db);
        if (tables.has("threads")) {
          const cols = getTableColumns(db, "threads");
          const optCol = (c: string, fallback = "NULL") =>
            cols.has(c) ? c : `${fallback} AS ${c}`;
          const row = db.get<Record<string, unknown>>(
            `SELECT
              id,
              ${optCol("rollout_path", "''")},
              ${optCol("created_at", "0")},
              ${optCol("updated_at", "0")},
              ${optCol("created_at_ms")},
              ${optCol("updated_at_ms")},
              ${optCol("source", "''")},
              ${optCol("thread_source")},
              ${optCol("model_provider")},
              ${optCol("model")},
              ${optCol("cwd", "''")},
              ${optCol("title", "''")},
              ${optCol("name")},
              ${optCol("preview")},
              ${optCol("first_user_message")},
              ${optCol("tokens_used", "0")},
              ${optCol("archived", "0")},
              ${optCol("archived_at")},
              ${optCol("git_branch")},
              ${optCol("cli_version")},
              ${optCol("agent_nickname")},
              ${optCol("agent_role")},
              ${optCol("originator")},
              ${optCol("attached_thread_parent_id")}
            FROM threads WHERE id = ?`,
            threadId
          );

          if (row) {
            storagePaths.push(stateDbPath);
            const rawRolloutPath = String(row.rollout_path ?? "");
            if (rawRolloutPath && isWithinDir(rawRolloutPath, resolvedDir)) {
              if (fs.existsSync(rawRolloutPath)) {
                rolloutFilePath = rawRolloutPath;
                rolloutCompressed = rawRolloutPath.endsWith(".zst");
              } else if (fs.existsSync(`${rawRolloutPath}.zst`)) {
                rolloutFilePath = `${rawRolloutPath}.zst`;
                rolloutCompressed = true;
              }
            }

            let parentId: string | null = null;
            const childKeys: string[] = [];
            if (tables.has("thread_spawn_edges")) {
              const pEdge = db.get<{ parent_thread_id: string }>(
                `SELECT parent_thread_id FROM thread_spawn_edges WHERE child_thread_id = ?`,
                threadId
              );
              if (pEdge?.parent_thread_id) parentId = pEdge.parent_thread_id;
              for (const cEdge of db.all<{ child_thread_id: string }>(
                `SELECT child_thread_id FROM thread_spawn_edges WHERE parent_thread_id = ?`,
                threadId
              )) {
                childKeys.push(makeSessionKey("codex-sqlite", cEdge.child_thread_id));
              }
            }

            const srcMeta = parseSourceMetadata(
              row.source,
              typeof row.thread_source === "string" ? row.thread_source : null
            );
            parentId =
              parentId ??
              (typeof row.attached_thread_parent_id === "string" &&
              row.attached_thread_parent_id
                ? row.attached_thread_parent_id
                : srcMeta.parentThreadId);

            const rolloutSize = rolloutFilePath
              ? getFileSizeSafe(rolloutFilePath)
              : 0;
            const timeCreated = normalizeEpochMs(
              row.created_at_ms ?? row.created_at,
              0
            );
            const timeUpdated = normalizeEpochMs(
              row.updated_at_ms ?? row.updated_at,
              timeCreated
            );
            const isArchived = Number(row.archived ?? 0) === 1;
            const timeArchived = isArchived
              ? normalizeEpochMs(row.archived_at, timeUpdated) || timeUpdated
              : null;

            const idxEntry = loadSessionIndex(resolvedDir).map.get(threadId);
            const title = cleanTitle(
              (typeof row.name === "string" && row.name) ||
                idxEntry?.thread_name ||
                (typeof row.title === "string" && row.title) ||
                (typeof row.first_user_message === "string" &&
                  row.first_user_message) ||
                (typeof row.preview === "string" && row.preview) ||
                null,
              srcMeta.threadKind === "guardian_review"
                ? `Guardian review (${threadId.slice(0, 8)})`
                : `Codex thread ${threadId.slice(0, 8)}`
            );

            const provider =
              typeof row.model_provider === "string" && row.model_provider
                ? row.model_provider
                : null;
            const modelName =
              typeof row.model === "string" && row.model ? row.model : null;
            const fullModel =
              modelName && provider && !modelName.includes("/")
                ? `${provider}/${modelName}`
                : modelName;
            const cwd =
              typeof row.cwd === "string" && row.cwd.trim() ? row.cwd : null;

            summary = {
              key: makeSessionKey("codex-sqlite", threadId),
              id: threadId,
              agent: "codex",
              source: "codex-sqlite",
              title,
              slug: null,
              projectId: cwd,
              directory: cwd,
              gitBranch:
                typeof row.git_branch === "string" && row.git_branch
                  ? row.git_branch
                  : null,
              parentId,
              parentKey: parentId
                ? makeSessionKey("codex-sqlite", parentId)
                : null,
              childKeys,
              isSubagent:
                srcMeta.threadKind === "subagent" ||
                srcMeta.threadKind === "guardian_review" ||
                Boolean(parentId),
              threadKind: srcMeta.threadKind,
              agentNickname:
                (typeof row.agent_nickname === "string" && row.agent_nickname) ||
                srcMeta.agentNickname,
              originator:
                typeof row.originator === "string" && row.originator
                  ? row.originator
                  : null,
              isCompressed: rolloutCompressed,
              version:
                typeof row.cli_version === "string" && row.cli_version
                  ? row.cli_version
                  : null,
              model: fullModel,
              timeCreated,
              timeUpdated,
              timeArchived,
              messageCount: 0,
              partCount: 0,
              eventCount: 0,
              hasDiff: false,
              bytes: {
                session: 0,
                messages: rolloutSize,
                parts: 0,
                events: 0,
                diffs: 0,
                visualizations: 0,
                total: rolloutSize,
              },
              cost: null,
              tokensInput:
                Number(row.tokens_used ?? 0) > 0
                  ? Number(row.tokens_used)
                  : null,
              tokensOutput: null,
              tokensReasoning: null,
              duplicateInSources: [],
              isMigratedLegacy: false,
            };
          }
        }
      } finally {
        db.close();
      }
    } catch {
      // fall through
    }
  }

  // Fallback for unindexed/legacy rollout-only sessions
  if (!summary) {
    const discovered = discoverRolloutFiles(resolvedDir).byId.get(threadId);
    if (!discovered || discovered.length === 0) return null;
    const item = discovered[0];
    rolloutFilePath = item.filePath;
    rolloutCompressed = item.compressed;
    const meta = item.compressed
      ? {
          id: threadId,
          cwd: null,
          timestampMs: item.birthtimeMs,
          cliVersion: null,
          originator: null,
          gitBranch: null,
          model: null,
          firstUserText: null,
          sourceMeta: {
            threadKind: "user",
            parentThreadId: null,
            agentNickname: null,
            agentRole: null,
          },
        }
      : inspectJsonlHeadMeta(item.filePath);
    const idxEntry = loadSessionIndex(resolvedDir).map.get(threadId);
    summary = {
      key: makeSessionKey("codex-jsonl", threadId),
      id: threadId,
      agent: "codex",
      source: "codex-jsonl",
      title: cleanTitle(
        idxEntry?.thread_name || meta.firstUserText,
        `Codex rollout ${threadId.slice(0, 8)}`
      ),
      slug: null,
      projectId: meta.cwd,
      directory: meta.cwd,
      gitBranch: meta.gitBranch,
      parentId: meta.sourceMeta.parentThreadId,
      parentKey: meta.sourceMeta.parentThreadId
        ? makeSessionKey("codex-jsonl", meta.sourceMeta.parentThreadId)
        : null,
      childKeys: [],
      isSubagent:
        meta.sourceMeta.threadKind === "subagent" ||
        meta.sourceMeta.threadKind === "guardian_review" ||
        Boolean(meta.sourceMeta.parentThreadId),
      threadKind: meta.sourceMeta.threadKind,
      agentNickname: meta.sourceMeta.agentNickname,
      originator: meta.originator,
      isCompressed: item.compressed,
      version: meta.cliVersion,
      model: meta.model,
      timeCreated: meta.timestampMs || item.birthtimeMs,
      timeUpdated: item.mtimeMs,
      timeArchived: item.archived ? item.mtimeMs : null,
      messageCount: 0,
      partCount: 0,
      eventCount: 0,
      hasDiff: false,
      bytes: {
        session: 0,
        messages: item.size,
        parts: 0,
        events: 0,
        diffs: 0,
        visualizations: 0,
        total: item.size,
      },
      cost: null,
      tokensInput: null,
      tokensOutput: null,
      tokensReasoning: null,
      duplicateInSources: [],
      isMigratedLegacy: false,
    };
  }

  // Collect ALL rollout segments belonging to this thread for accurate size & storagePaths
  const allSegments = new Map<string, { filePath: string; size: number; compressed: boolean }>();
  if (rolloutFilePath && fs.existsSync(rolloutFilePath)) {
    allSegments.set(path.resolve(rolloutFilePath), {
      filePath: rolloutFilePath,
      size: getFileSizeSafe(rolloutFilePath),
      compressed: rolloutCompressed,
    });
  }
  for (const seg of discoverRolloutFiles(resolvedDir).byId.get(threadId) ?? []) {
    allSegments.set(path.resolve(seg.filePath), {
      filePath: seg.filePath,
      size: seg.size,
      compressed: seg.compressed,
    });
  }
  const sortedSegments = Array.from(allSegments.values()).sort(
    (a, b) => b.size - a.size
  );
  if (!rolloutFilePath && sortedSegments.length > 0) {
    rolloutFilePath = sortedSegments[0].filePath;
    rolloutCompressed = sortedSegments[0].compressed;
  }
  for (const seg of sortedSegments) {
    storagePaths.push(seg.filePath);
  }
  const totalRolloutBytes = sortedSegments.reduce((acc, s) => acc + s.size, 0);
  if (totalRolloutBytes > 0) {
    summary.bytes.messages = totalRolloutBytes;
    summary.isCompressed = sortedSegments.some((s) => s.compressed);
  }

  const { vizByThread, genImgByThread } = indexPerThreadMedia(resolvedDir);
  const vizInfo = vizByThread.get(threadId);
  if (vizInfo) storagePaths.push(...vizInfo.paths);
  const genInfo = genImgByThread.get(threadId);
  if (genInfo) storagePaths.push(genInfo.path);
  const mediaBytes = (vizInfo?.bytes ?? 0) + (genInfo?.bytes ?? 0);
  summary.bytes.visualizations = mediaBytes;
  summary.bytes.total = summary.bytes.messages + mediaBytes;

  let messages: PeekMessage[] = [];
  let messagesTruncated = false;
  const diffs: PeekDiffEntry[] = [];
  let eventBreakdown: EventTypeBreakdown[] = [];
  const sampleEvents: SampleEventEntry[] = [];

  // Path 1: Instant indexed peek from thread_history_*.sqlite!
  let loadedFromHistoryDb = false;
  if (threadHistoryDbPath && fs.existsSync(threadHistoryDbPath)) {
    try {
      const hdb = await openSqlite(threadHistoryDbPath, { readonly: true });
      try {
        const hTables = listTables(hdb);
        if (hTables.has("thread_items")) {
          const cntRow = hdb.get<{ c: number }>(
            `SELECT COUNT(*) AS c FROM thread_items WHERE thread_id = ?`,
            threadId
          );
          const totalItems = Number(cntRow?.c ?? 0);
          if (totalItems > 0) {
            loadedFromHistoryDb = true;
            storagePaths.push(threadHistoryDbPath);
            messagesTruncated = totalItems > MAX_PEEK_MESSAGES;

            const rawRows = hdb.all<{
              item_id: string;
              item_type: string;
              rollout_ordinal: number;
              created_at_ms: number;
              item_json: string;
            }>(
              `SELECT item_id, item_type, rollout_ordinal, created_at_ms, item_json
               FROM thread_items
               WHERE thread_id = ?
               ORDER BY rollout_ordinal DESC
               LIMIT ?`,
              threadId,
              MAX_PEEK_MESSAGES
            );
            rawRows.reverse();
            for (const r of rawRows) {
              const msg = normalizeHistoryDbItem(r, diffs);
              if (msg) messages.push(msg);
            }

            const bdRows = hdb.all<{
              item_type: string;
              c: number;
              b: number;
            }>(
              `SELECT item_type, COUNT(*) AS c, COALESCE(SUM(LENGTH(item_json)), 0) AS b
               FROM thread_items
               WHERE thread_id = ?
               GROUP BY item_type
               ORDER BY b DESC`,
              threadId
            );
            eventBreakdown = bdRows.map((r) => ({
              type: r.item_type || "unknown",
              count: Number(r.c ?? 0),
              bytes: Number(r.b ?? 0),
            }));
          }
        }
      } finally {
        hdb.close();
      }
    } catch {
      loadedFromHistoryDb = false;
    }
  }

  // Path 2: Fallback streaming peek from rollout .jsonl / .jsonl.zst
  if (!loadedFromHistoryDb && rolloutFilePath && fs.existsSync(rolloutFilePath)) {
    const streamed = await streamPeekRolloutFile(
      rolloutFilePath,
      rolloutCompressed
    );
    messages = streamed.messages;
    messagesTruncated = streamed.messagesTruncated;
    eventBreakdown = streamed.eventBreakdown;
  }

  // Add all rollout segments & media summaries to sampleEvents for Items/Storage tab
  for (const seg of sortedSegments) {
    sampleEvents.push({
      seq: null,
      type: path.basename(seg.filePath),
      timeCreated: summary.timeUpdated,
      preview: `${(seg.size / 1024).toFixed(1)} KB ${
        seg.compressed ? "compressed zstd rollout" : "JSONL rollout"
      }`,
    });
  }
  if (vizInfo && vizInfo.bytes > 0) {
    sampleEvents.push({
      seq: null,
      type: "visualizations/",
      timeCreated: null,
      preview: `${(vizInfo.bytes / 1024 / 1024).toFixed(2)} MB generated artifacts`,
    });
  }
  if (genInfo && genInfo.bytes > 0) {
    sampleEvents.push({
      seq: null,
      type: "generated_images/",
      timeCreated: null,
      preview: `${(genInfo.bytes / 1024 / 1024).toFixed(2)} MB generated images`,
    });
  }

  if (messages.length > 0 && summary.messageCount === 0) {
    summary.messageCount = messages.length;
  }
  if (diffs.length > 0) {
    summary.hasDiff = true;
  }

  return {
    summary,
    messages,
    messagesTruncated,
    diffs,
    eventBreakdown,
    sampleEvents,
    storagePaths,
    rawSession: {
      id: summary.id,
      source: summary.source,
      threadKind: summary.threadKind,
      agentNickname: summary.agentNickname,
      originator: summary.originator,
      cwd: summary.directory,
      gitBranch: summary.gitBranch,
      model: summary.model,
      version: summary.version,
      archived: summary.timeArchived !== null,
      compressed: summary.isCompressed,
      bytes: summary.bytes,
      storagePaths,
    },
  };
}

function copyIntoBackup(
  src: string,
  codexDir: string,
  backupDir: string | null
): void {
  if (!backupDir || !fs.existsSync(src)) return;
  const rel = path.relative(codexDir, src);
  const dest = path.join(backupDir, "codex", rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
}

function pruneEmptyDateDirs(filePath: string, stopAtDir: string): void {
  const root = path.resolve(stopAtDir);
  let cur = path.dirname(path.resolve(filePath));
  while (cur.startsWith(root + path.sep)) {
    try {
      if (fs.readdirSync(cur).length === 0) {
        fs.rmdirSync(cur);
        cur = path.dirname(cur);
      } else {
        break;
      }
    } catch {
      break;
    }
  }
}

function filterJsonlByThreadIds(
  filePath: string,
  codexDir: string,
  shouldRemove: (obj: Record<string, unknown>) => boolean,
  backupDir: string | null
): { removedLines: number; bytesBefore: number; bytesAfter: number } {
  const before = getFileSizeSafe(filePath);
  if (!fs.existsSync(filePath)) {
    return { removedLines: 0, bytesBefore: 0, bytesAfter: 0 };
  }

  const lines = fs.readFileSync(filePath, "utf8").split("\n");
  const kept: string[] = [];
  let removedLines = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    const obj = safeJsonParse<Record<string, unknown>>(line);
    if (obj && shouldRemove(obj)) {
      removedLines += 1;
    } else {
      kept.push(line);
    }
  }

  if (removedLines === 0) {
    return { removedLines: 0, bytesBefore: before, bytesAfter: before };
  }

  copyIntoBackup(filePath, codexDir, backupDir);
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(
    tmpPath,
    kept.length > 0 ? `${kept.join("\n")}\n` : "",
    "utf8"
  );
  fs.renameSync(tmpPath, filePath);
  return {
    removedLines,
    bytesBefore: before,
    bytesAfter: getFileSizeSafe(filePath),
  };
}

export async function expandCodexDescendants(
  codexDir: string,
  seedIds: string[]
): Promise<string[]> {
  const visited = new Set<string>(seedIds);
  const stateDbPath = findVersionedSqlite(path.resolve(codexDir), "state");
  if (!stateDbPath || !fs.existsSync(stateDbPath) || seedIds.length === 0) {
    return Array.from(visited);
  }

  try {
    const db = await openSqlite(stateDbPath, { readonly: true });
    try {
      const tables = listTables(db);
      if (!tables.has("thread_spawn_edges")) return Array.from(visited);
      const queue = [...seedIds];
      while (queue.length > 0) {
        const batch = queue.splice(0, 400);
        const ph = batch.map(() => "?").join(", ");
        const children = db.all<{ child_thread_id: string }>(
          `SELECT child_thread_id FROM thread_spawn_edges WHERE parent_thread_id IN (${ph})`,
          ...batch
        );
        for (const c of children) {
          if (!visited.has(c.child_thread_id)) {
            visited.add(c.child_thread_id);
            queue.push(c.child_thread_id);
          }
        }
      }
    } finally {
      db.close();
    }
  } catch {
    // ignore
  }
  return Array.from(visited);
}

export async function deleteCodexSessions(
  codexDir: string,
  threadIds: string[],
  opts: {
    includeChildren?: boolean;
    createBackup?: boolean;
    vacuumAfter?: boolean;
    cleanVisualizations?: boolean;
    cleanHistoryJsonl?: boolean;
    forceWhileRunning?: boolean;
  } = {}
): Promise<{
  deletedIds: string[];
  filesRemoved: number;
  rowsRemoved: number;
  bytesFreed: number;
  backupPath: string | null;
  vacuumRan: boolean;
  warnings: string[];
}> {
  const resolvedDir = path.resolve(codexDir);
  const warnings: string[] = [];

  if (threadIds.length === 0 || !fs.existsSync(resolvedDir)) {
    return {
      deletedIds: [],
      filesRemoved: 0,
      rowsRemoved: 0,
      bytesFreed: 0,
      backupPath: null,
      vacuumRan: false,
      warnings,
    };
  }

  const stateDbPath = findVersionedSqlite(resolvedDir, "state");
  const threadHistoryDbPath = findVersionedSqlite(resolvedDir, "thread_history");
  const logsDbPath = findVersionedSqlite(resolvedDir, "logs");
  const queueDbPath = findVersionedSqlite(resolvedDir, "queue");
  const turnMetadataDbPath = findVersionedSqlite(resolvedDir, "turn_metadata");
  const goalsDbPath = findVersionedSqlite(resolvedDir, "goals");

  const hasSqlite = Boolean(
    (stateDbPath && fs.existsSync(stateDbPath)) ||
      (threadHistoryDbPath && fs.existsSync(threadHistoryDbPath))
  );

  if (hasSqlite) {
    const running = detectRunningCodex();
    if (running.length > 0 && !opts.forceWhileRunning) {
      throw new Error(
        `Codex appears to be running (PID ${running
          .map((p) => p.pid)
          .join(", ")}). Close Codex before modifying SQLite state databases, or enable force override.`
      );
    }
  }

  const safeSeedIds = threadIds.filter((id) => {
    if (isSafeSessionId(id)) return true;
    warnings.push(`Skipped invalid Codex thread ID: ${id}`);
    return false;
  });

  const targetIds = opts.includeChildren
    ? await expandCodexDescendants(resolvedDir, safeSeedIds)
    : Array.from(new Set(safeSeedIds));

  if (targetIds.length === 0) {
    return {
      deletedIds: [],
      filesRemoved: 0,
      rowsRemoved: 0,
      bytesFreed: 0,
      backupPath: null,
      vacuumRan: false,
      warnings,
    };
  }

  const backupPath =
    opts.createBackup !== false
      ? createBackupDir(resolvedDir, "codex-delete")
      : null;

  // Back up state_*.sqlite via VACUUM INTO (compact & self-contained; thread_history is a rebuildable projection of rollouts!)
  if (backupPath && stateDbPath && fs.existsSync(stateDbPath)) {
    await backupSqliteDb(stateDbPath, backupPath);
  }

  const rollouts = discoverRolloutFiles(resolvedDir);
  const { vizByThread, genImgByThread } = indexPerThreadMedia(resolvedDir);

  // Also fetch exact rollout_path from state_*.sqlite in case filename differs
  const dbRolloutPaths = new Map<string, string>();
  if (stateDbPath && fs.existsSync(stateDbPath)) {
    try {
      const db = await openSqlite(stateDbPath, { readonly: true });
      try {
        const tables = listTables(db);
        if (tables.has("threads")) {
          for (let i = 0; i < targetIds.length; i += 400) {
            const batch = targetIds.slice(i, i + 400);
            const ph = batch.map(() => "?").join(", ");
            const rows = db.all<{ id: string; rollout_path: string }>(
              `SELECT id, rollout_path FROM threads WHERE id IN (${ph})`,
              ...batch
            );
            for (const r of rows) {
              if (r.rollout_path) dbRolloutPaths.set(r.id, r.rollout_path);
            }
          }
        }
      } finally {
        db.close();
      }
    } catch {
      // ignore
    }
  }

  let filesRemoved = 0;
  let rowsRemoved = 0;
  let bytesFreed = 0;
  const deletedSet = new Set<string>();

  // 1. Delete rollout files & per-thread companion files (strictly bounded inside resolvedDir)
  const sessionsRoot = path.join(resolvedDir, "sessions");
  for (const id of targetIds) {
    if (!isSafeSessionId(id)) continue;
    const candidateFiles = new Set<string>();
    const fromDb = dbRolloutPaths.get(id);
    if (fromDb) {
      if (!isWithinDir(fromDb, resolvedDir)) {
        warnings.push(
          `Skipped out-of-directory rollout_path for ${id}: ${fromDb}`
        );
      } else {
        if (fs.existsSync(fromDb)) {
          candidateFiles.add(path.resolve(fromDb));
        }
        const zstFromDb = `${fromDb}.zst`;
        if (fs.existsSync(zstFromDb)) {
          candidateFiles.add(path.resolve(zstFromDb));
        }
      }
    }
    for (const item of rollouts.byId.get(id) ?? []) {
      if (isWithinDir(item.filePath, resolvedDir)) {
        candidateFiles.add(path.resolve(item.filePath));
      }
    }

    for (const fp of candidateFiles) {
      if (!fs.existsSync(fp)) continue;
      const sz = getFileSizeSafe(fp);
      copyIntoBackup(fp, resolvedDir, backupPath);
      fs.rmSync(fp, { force: true });
      filesRemoved += 1;
      bytesFreed += sz;
      deletedSet.add(id);
      if (fp.startsWith(sessionsRoot + path.sep)) {
        pruneEmptyDateDirs(fp, sessionsRoot);
      }
    }

    // Per-thread visualizations/YYYY/MM/DD/<id>/
    if (opts.cleanVisualizations !== false) {
      const vizInfo = vizByThread.get(id);
      if (vizInfo) {
        for (const vp of vizInfo.paths) {
          if (!fs.existsSync(vp)) continue;
          const sz = getDirectoryBytes(vp);
          copyIntoBackup(vp, resolvedDir, backupPath);
          fs.rmSync(vp, { recursive: true, force: true });
          filesRemoved += 1;
          bytesFreed += sz;
          deletedSet.add(id);
          pruneEmptyDateDirs(vp, path.join(resolvedDir, "visualizations"));
        }
      }
      const genInfo = genImgByThread.get(id);
      if (genInfo && fs.existsSync(genInfo.path)) {
        const sz = getDirectoryBytes(genInfo.path);
        copyIntoBackup(genInfo.path, resolvedDir, backupPath);
        fs.rmSync(genInfo.path, { recursive: true, force: true });
        filesRemoved += 1;
        bytesFreed += sz;
        deletedSet.add(id);
      }
    }

    // Per-thread lock file if stale/present
    const lockFile = path.join(resolvedDir, "thread-writer-locks", `${id}.lock`);
    if (fs.existsSync(lockFile)) {
      try {
        fs.rmSync(lockFile, { force: true });
        filesRemoved += 1;
      } catch {
        // ignore
      }
    }
  }

  // Helper for batched DELETE IN (...)
  const batchDelete = (
    db: Awaited<ReturnType<typeof openSqlite>>,
    table: string,
    column: string,
    ids: string[]
  ): number => {
    let total = 0;
    for (let i = 0; i < ids.length; i += 400) {
      const batch = ids.slice(i, i + 400);
      const ph = batch.map(() => "?").join(", ");
      const res = db.run(
        `DELETE FROM "${table}" WHERE "${column}" IN (${ph})`,
        ...batch
      );
      total += res.changes;
    }
    return total;
  };

  // 2. Clean state_*.sqlite
  if (stateDbPath && fs.existsSync(stateDbPath)) {
    const db = await openSqlite(stateDbPath, { readonly: false });
    try {
      const tables = listTables(db);
      db.exec("PRAGMA foreign_keys = ON;");
      db.exec("BEGIN IMMEDIATE;");
      try {
        if (tables.has("thread_spawn_edges")) {
          rowsRemoved += batchDelete(db, "thread_spawn_edges", "parent_thread_id", targetIds);
          rowsRemoved += batchDelete(db, "thread_spawn_edges", "child_thread_id", targetIds);
        }
        if (tables.has("thread_read_receipts")) {
          rowsRemoved += batchDelete(db, "thread_read_receipts", "thread_id", targetIds);
        }
        if (tables.has("session_model_ids")) {
          rowsRemoved += batchDelete(db, "session_model_ids", "session_id", targetIds);
        }
        if (tables.has("threads")) {
          // Track which thread IDs actually existed in DB
          for (let i = 0; i < targetIds.length; i += 400) {
            const batch = targetIds.slice(i, i + 400);
            const ph = batch.map(() => "?").join(", ");
            for (const r of db.all<{ id: string }>(
              `SELECT id FROM threads WHERE id IN (${ph})`,
              ...batch
            )) {
              deletedSet.add(r.id);
            }
          }
          rowsRemoved += batchDelete(db, "threads", "id", targetIds);
        }
        db.exec("COMMIT;");
      } catch (err) {
        db.exec("ROLLBACK;");
        throw err;
      }
    } finally {
      db.close();
    }
  }

  // 3. Clean thread_history_*.sqlite
  let touchedHistoryDb = false;
  if (threadHistoryDbPath && fs.existsSync(threadHistoryDbPath)) {
    const db = await openSqlite(threadHistoryDbPath, { readonly: false });
    try {
      const tables = listTables(db);
      db.exec("BEGIN IMMEDIATE;");
      try {
        let histChanges = 0;
        if (tables.has("thread_items")) {
          histChanges += batchDelete(db, "thread_items", "thread_id", targetIds);
        }
        if (tables.has("thread_turns")) {
          histChanges += batchDelete(db, "thread_turns", "thread_id", targetIds);
        }
        if (tables.has("thread_realtime_items")) {
          histChanges += batchDelete(db, "thread_realtime_items", "thread_id", targetIds);
        }
        if (tables.has("thread_history_projection_state")) {
          histChanges += batchDelete(
            db,
            "thread_history_projection_state",
            "thread_id",
            targetIds
          );
        }
        db.exec("COMMIT;");
        rowsRemoved += histChanges;
        touchedHistoryDb = histChanges > 0;
      } catch (err) {
        db.exec("ROLLBACK;");
        throw err;
      }
    } finally {
      db.close();
    }
  }

  // 4. Clean companion SQLite tables (logs, queue, turn_metadata, goals — NEVER memories!)
  const cleanCompanionDb = async (
    dbPath: string | null,
    targets: Array<{ table: string; column: string }>
  ) => {
    if (!dbPath || !fs.existsSync(dbPath)) return;
    try {
      const db = await openSqlite(dbPath, { readonly: false });
      try {
        const tables = listTables(db);
        db.exec("PRAGMA foreign_keys = ON;");
        db.exec("BEGIN IMMEDIATE;");
        try {
          for (const t of targets) {
            if (tables.has(t.table)) {
              rowsRemoved += batchDelete(db, t.table, t.column, targetIds);
            }
          }
          db.exec("COMMIT;");
        } catch {
          db.exec("ROLLBACK;");
        }
      } finally {
        db.close();
      }
    } catch {
      // non-fatal for auxiliary DBs
    }
  };

  await cleanCompanionDb(logsDbPath, [{ table: "logs", column: "thread_id" }]);
  await cleanCompanionDb(queueDbPath, [
    { table: "queued_items", column: "thread_id" },
    { table: "queued_thread_revisions", column: "thread_id" },
  ]);
  await cleanCompanionDb(turnMetadataDbPath, [
    { table: "turns", column: "rollout" },
  ]);
  await cleanCompanionDb(goalsDbPath, [
    { table: "thread_goals", column: "thread_id" },
  ]);

  // 5. Atomically filter session_index.jsonl (and history.jsonl if present)
  const targetSet = new Set(targetIds);
  const idxRes = filterJsonlByThreadIds(
    path.join(resolvedDir, "session_index.jsonl"),
    resolvedDir,
    (obj) => typeof obj.id === "string" && targetSet.has(obj.id),
    backupPath
  );
  bytesFreed += Math.max(0, idxRes.bytesBefore - idxRes.bytesAfter);

  if (opts.cleanHistoryJsonl !== false) {
    for (const histCandidate of [
      path.join(resolvedDir, "history.jsonl"),
      path.join(resolvedDir, "history", "history.jsonl"),
    ]) {
      if (!fs.existsSync(histCandidate)) continue;
      const hRes = filterJsonlByThreadIds(
        histCandidate,
        resolvedDir,
        (obj) =>
          (typeof obj.session_id === "string" && targetSet.has(obj.session_id)) ||
          (typeof obj.thread_id === "string" && targetSet.has(obj.thread_id)),
        backupPath
      );
      bytesFreed += Math.max(0, hRes.bytesBefore - hRes.bytesAfter);
    }
  }

  // 6. Optional SQLite VACUUM
  let vacuumRan = false;
  if (opts.vacuumAfter) {
    if (stateDbPath && fs.existsSync(stateDbPath)) {
      const v = await vacuumDatabase(stateDbPath);
      bytesFreed += Math.max(0, v.bytesBefore - v.bytesAfter);
      vacuumRan = true;
    }
    if (touchedHistoryDb && threadHistoryDbPath && fs.existsSync(threadHistoryDbPath)) {
      const v = await vacuumDatabase(threadHistoryDbPath);
      bytesFreed += Math.max(0, v.bytesBefore - v.bytesAfter);
      vacuumRan = true;
    }
  }

  const deletedIds = Array.from(deletedSet);
  if (deletedIds.length === 0) {
    cleanupEmptyBackupDir(backupPath);
  }

  return {
    deletedIds,
    filesRemoved,
    rowsRemoved,
    bytesFreed,
    backupPath: deletedIds.length > 0 ? backupPath : null,
    vacuumRan,
    warnings,
  };
}

export async function runCodexMaintenance(
  codexDir: string,
  req: MaintenanceRequest
): Promise<MaintenanceResult> {
  const resolvedDir = path.resolve(codexDir);
  if (!fs.existsSync(resolvedDir)) {
    throw new Error(`Codex directory not found at ${resolvedDir}`);
  }

  const running = detectRunningCodex();
  const needsSqliteLockGuard =
    req.action === "codex_vacuum_dbs" ||
    req.action === "codex_purge_logs" ||
    req.action === "codex_purge_orphaned_history_db";

  if (needsSqliteLockGuard && running.length > 0 && !req.forceWhileRunning) {
    throw new Error(
      `Codex appears to be running (PID ${running
        .map((p) => p.pid)
        .join(", ")}). Close Codex before running SQLite maintenance, or enable force override.`
    );
  }

  const stateDbPath = findVersionedSqlite(resolvedDir, "state");
  const threadHistoryDbPath = findVersionedSqlite(resolvedDir, "thread_history");
  const logsDbPath = findVersionedSqlite(resolvedDir, "logs");
  const queueDbPath = findVersionedSqlite(resolvedDir, "queue");
  const turnMetadataDbPath = findVersionedSqlite(resolvedDir, "turn_metadata");

  if (req.action === "codex_vacuum_dbs") {
    const dbPaths = [
      stateDbPath,
      threadHistoryDbPath,
      logsDbPath,
      queueDbPath,
      turnMetadataDbPath,
    ].filter((p): p is string => Boolean(p && fs.existsSync(p)));

    if (dbPaths.length === 0) {
      return {
        action: req.action,
        message: "No Codex SQLite databases found to compact.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }

    let backupPath: string | null = null;
    if (req.createBackup === true && stateDbPath && fs.existsSync(stateDbPath)) {
      backupPath = createBackupDir(resolvedDir, "codex-vacuum");
      await backupSqliteDb(stateDbPath, backupPath);
    }

    let bytesBefore = 0;
    let bytesAfter = 0;
    for (const dbp of dbPaths) {
      const vac = await vacuumDatabase(dbp);
      bytesBefore += vac.bytesBefore;
      bytesAfter += vac.bytesAfter;
    }

    return {
      action: req.action,
      message: `Compacted ${dbPaths.length} Codex SQLite database${
        dbPaths.length === 1 ? "" : "s"
      }.`,
      bytesBefore,
      bytesAfter,
      bytesFreed: Math.max(0, bytesBefore - bytesAfter),
      itemsRemoved: dbPaths.length,
      backupPath,
    };
  }

  if (req.action === "codex_purge_logs") {
    if (!logsDbPath || !fs.existsSync(logsDbPath)) {
      return {
        action: req.action,
        message: "No Codex logs_*.sqlite database found.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }
    const before =
      getFileSizeSafe(logsDbPath) +
      getFileSizeSafe(`${logsDbPath}-wal`) +
      getFileSizeSafe(`${logsDbPath}-shm`);
    let removed = 0;
    const db = await openSqlite(logsDbPath, { readonly: false });
    try {
      const tables = listTables(db);
      if (tables.has("logs")) {
        removed = db.run(`DELETE FROM logs`).changes;
      }
    } finally {
      db.close();
    }
    const vac = await vacuumDatabase(logsDbPath);
    return {
      action: req.action,
      message: `Cleared ${removed.toLocaleString()} diagnostic log rows from ${path.basename(
        logsDbPath
      )} and compacted DB.`,
      bytesBefore: before,
      bytesAfter: vac.bytesAfter,
      bytesFreed: Math.max(0, before - vac.bytesAfter),
      itemsRemoved: removed,
      backupPath: null,
    };
  }

  if (req.action === "codex_purge_orphaned_history_db") {
    if (
      !threadHistoryDbPath ||
      !fs.existsSync(threadHistoryDbPath) ||
      !stateDbPath ||
      !fs.existsSync(stateDbPath)
    ) {
      return {
        action: req.action,
        message: "Both state_*.sqlite and thread_history_*.sqlite are required.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }

    const liveIds = new Set<string>();
    const sdb = await openSqlite(stateDbPath, { readonly: true });
    try {
      if (listTables(sdb).has("threads")) {
        for (const r of sdb.all<{ id: string }>(`SELECT id FROM threads`)) {
          liveIds.add(r.id);
        }
      }
    } finally {
      sdb.close();
    }

    const before =
      getFileSizeSafe(threadHistoryDbPath) +
      getFileSizeSafe(`${threadHistoryDbPath}-wal`) +
      getFileSizeSafe(`${threadHistoryDbPath}-shm`);

    const orphanIds: string[] = [];
    const hdb = await openSqlite(threadHistoryDbPath, { readonly: false });
    let removedRows = 0;
    try {
      const hTables = listTables(hdb);
      const idSet = new Set<string>();
      for (const tbl of [
        "thread_history_projection_state",
        "thread_turns",
        "thread_items",
        "thread_realtime_items",
      ]) {
        if (!hTables.has(tbl)) continue;
        for (const r of hdb.all<{ thread_id: string }>(
          `SELECT DISTINCT thread_id FROM "${tbl}"`
        )) {
          if (!liveIds.has(r.thread_id)) idSet.add(r.thread_id);
        }
      }
      orphanIds.push(...idSet);

      if (orphanIds.length > 0) {
        hdb.exec("BEGIN IMMEDIATE;");
        try {
          for (let i = 0; i < orphanIds.length; i += 400) {
            const batch = orphanIds.slice(i, i + 400);
            const ph = batch.map(() => "?").join(", ");
            for (const tbl of [
              "thread_items",
              "thread_turns",
              "thread_realtime_items",
              "thread_history_projection_state",
            ]) {
              if (hTables.has(tbl)) {
                removedRows += hdb.run(
                  `DELETE FROM "${tbl}" WHERE thread_id IN (${ph})`,
                  ...batch
                ).changes;
              }
            }
          }
          hdb.exec("COMMIT;");
        } catch (err) {
          hdb.exec("ROLLBACK;");
          throw err;
        }
      }
    } finally {
      hdb.close();
    }

    if (orphanIds.length === 0) {
      return {
        action: req.action,
        message: "No orphaned threads found in thread_history_*.sqlite.",
        bytesBefore: before,
        bytesAfter: before,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }

    const vac = await vacuumDatabase(threadHistoryDbPath);
    return {
      action: req.action,
      message: `Purged ${removedRows.toLocaleString()} orphaned rows across ${orphanIds.length.toLocaleString()} deleted threads and compacted ${path.basename(
        threadHistoryDbPath
      )}.`,
      bytesBefore: before,
      bytesAfter: vac.bytesAfter,
      bytesFreed: Math.max(0, before - vac.bytesAfter),
      itemsRemoved: removedRows,
      backupPath: null,
    };
  }

  if (req.action === "codex_purge_orphaned_index") {
    const scan = await scanCodex(resolvedDir);
    const liveIds = new Set(scan.sessions.map((s) => s.id));
    const backupPath =
      req.createBackup !== false
        ? createBackupDir(resolvedDir, "codex-orphan-index")
        : null;

    const idxRes = filterJsonlByThreadIds(
      path.join(resolvedDir, "session_index.jsonl"),
      resolvedDir,
      (obj) => typeof obj.id === "string" && !liveIds.has(obj.id),
      backupPath
    );

    let totalRemoved = idxRes.removedLines;
    let totalBefore = idxRes.bytesBefore;
    let totalAfter = idxRes.bytesAfter;

    for (const histPath of [
      path.join(resolvedDir, "history.jsonl"),
      path.join(resolvedDir, "history", "history.jsonl"),
    ]) {
      if (!fs.existsSync(histPath)) continue;
      const hRes = filterJsonlByThreadIds(
        histPath,
        resolvedDir,
        (obj) => {
          const sid =
            typeof obj.session_id === "string"
              ? obj.session_id
              : typeof obj.thread_id === "string"
              ? obj.thread_id
              : null;
          return Boolean(sid && !liveIds.has(sid));
        },
        backupPath
      );
      totalRemoved += hRes.removedLines;
      totalBefore += hRes.bytesBefore;
      totalAfter += hRes.bytesAfter;
    }

    if (totalRemoved === 0) {
      cleanupEmptyBackupDir(backupPath);
    }

    return {
      action: req.action,
      message:
        totalRemoved > 0
          ? `Pruned ${totalRemoved.toLocaleString()} orphaned lines from session_index.jsonl / history.jsonl.`
          : "No orphaned lines found in session_index.jsonl.",
      bytesBefore: totalBefore,
      bytesAfter: totalAfter,
      bytesFreed: Math.max(0, totalBefore - totalAfter),
      itemsRemoved: totalRemoved,
      backupPath: totalRemoved > 0 ? backupPath : null,
    };
  }

  if (req.action === "codex_purge_aux_caches") {
    const beforeAux = scanAuxCaches(resolvedDir);
    let removed = 0;

    for (const dirName of [".tmp", "cache", "shell_snapshots"]) {
      const fullDir = path.join(resolvedDir, dirName);
      for (const e of safeReadDir(fullDir)) {
        fs.rmSync(path.join(fullDir, e.name), { recursive: true, force: true });
        removed += 1;
      }
    }

    for (const e of safeReadDir(resolvedDir)) {
      if (e.isFile() && e.name.startsWith("..codex-global-state.json.tmp-")) {
        fs.rmSync(path.join(resolvedDir, e.name), { force: true });
        removed += 1;
      }
    }

    const afterAux = scanAuxCaches(resolvedDir);
    return {
      action: req.action,
      message: `Cleared ${removed.toLocaleString()} cached items from .tmp/, cache/, shell_snapshots/, and stale temp files.`,
      bytesBefore: beforeAux.total,
      bytesAfter: afterAux.total,
      bytesFreed: Math.max(0, beforeAux.total - afterAux.total),
      itemsRemoved: removed,
      backupPath: null,
    };
  }

  throw new Error(`Unsupported Codex maintenance action: ${String(req.action)}`);
}
