import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  isSafeSessionId,
  makeSessionKey,
  type AntigravityOverview,
  type EventTypeBreakdown,
  type MaintenanceAction,
  type MaintenanceResult,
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
import { getTableColumns, listTables, openSqlite } from "../sqlite-driver.js";

const MAX_PEEK_MESSAGES = 250;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function safeJsonParse<T = unknown>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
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

function cleanTitle(raw: string | null | undefined, fallback: string): string {
  if (!raw) return fallback;
  const line = raw.replace(/\s+/g, " ").trim();
  if (!line) return fallback;
  return line.length > 140 ? `${line.slice(0, 140)}…` : line;
}

function uriToFsPath(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("file://")) {
    try {
      return fileURLToPath(trimmed);
    } catch {
      return decodeURIComponent(trimmed.replace(/^file:\/\//, ""));
    }
  }
  return trimmed;
}

function parseSqliteDateMs(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  if (typeof raw !== "string" || !raw.trim()) return 0;
  const s = raw.trim();
  // Go zero-time sentinel
  if (s.startsWith("0001-01-01")) return 0;
  // Normalize `YYYY-MM-DD HH:MM:SS.ffffff+00:00` -> ISO-8601
  const iso = s.includes("T") ? s : s.replace(" ", "T");
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function parsePbtxtAnnotation(filePath: string): {
  title: string | null;
  archived: boolean;
  lastViewedMs: number;
} {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const titleMatch = /(?:^|\s)title:\s*"((?:\\.|[^"\\])*)"/.exec(raw);
    const title = titleMatch
      ? titleMatch[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\")
      : null;
    const archived = /(?:^|\s)archived:\s*true\b/.test(raw);
    const viewMatch = /last_user_view_time:\s*\{\s*seconds:\s*(\d+)/.exec(raw);
    const lastViewedMs = viewMatch ? Number(viewMatch[1]) * 1000 : 0;
    return { title, archived, lastViewedMs };
  } catch {
    return { title: null, archived: false, lastViewedMs: 0 };
  }
}

export function emptyAntigravityOverview(
  dataDir?: string | null
): AntigravityOverview {
  return {
    dataDir: dataDir && dataDir.trim().length > 0 ? path.resolve(dataDir) : "",
    exists: false,
    sessionCount: 0,
    rootSessionCount: 0,
    subagentCount: 0,
    archivedCount: 0,
    activeSessionIds: [],
    conversationsDirBytes: 0,
    brainDirBytes: 0,
    stepLogsBytes: 0,
    summariesDbBytes: 0,
    summariesDbFreelistBytes: 0,
    orphanedBrainCount: 0,
    orphanedBrainBytes: 0,
    auxCacheBytes: {
      logs: 0,
      cache: 0,
      crashes: 0,
      tempMedia: 0,
      total: 0,
    },
    runningProcesses: [],
    backups: [],
  };
}

export function detectRunningAntigravity(): RunningProcessInfo[] {
  if (process.platform === "win32") return [];
  try {
    const out = execFileSync("ps", ["-eo", "pid=,args="], {
      encoding: "utf8",
      timeout: 2000,
    });
    const ownPid = process.pid;
    const matches: RunningProcessInfo[] = [];

    for (const rawLine of out.split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      const sp = line.indexOf(" ");
      if (sp <= 0) continue;
      const pid = Number(line.slice(0, sp));
      const cmd = line.slice(sp + 1).trim();
      // Do not skip process.ppid: TrajPrune is often launched from inside Antigravity itself.
      if (!Number.isFinite(pid) || pid === ownPid) continue;

      const lower = cmd.toLowerCase();
      if (
        lower.includes("trajprune") ||
        lower.includes("agent-cleaner") ||
        lower.includes("opencode-cleaner") ||
        lower.includes("vitest") ||
        lower.includes("esbuild") ||
        lower.includes("agy-watchdog") ||
        lower.includes("crashpad_handler") ||
        lower.includes("--type=gpu-process") ||
        lower.includes("--type=utility") ||
        lower.includes("--type=renderer")
      ) {
        continue;
      }

      const firstToken = cmd.split(/\s+/)[0] ?? "";
      const base = path.basename(firstToken).toLowerCase();
      const isAgy =
        base === "agy" ||
        base === "antigravity" ||
        lower.includes("--app_data_dir=antigravity") ||
        lower.includes("/antigravity.app/contents/macos/") ||
        (lower.includes("language_server") && lower.includes("antigravity"));

      if (isAgy) {
        matches.push({
          pid,
          command: cmd.slice(0, 180),
          agent: "antigravity",
        });
      }
    }

    return matches;
  } catch {
    return [];
  }
}

interface SummaryRow {
  conversation_id: string;
  title: string;
  preview: string;
  step_count: number;
  last_modified_time: string;
  workspace_uris: string;
  status: string;
  source: string;
  project_id: string;
  agent_name: string;
  parent_conversation_id: string;
  nesting_depth: number;
  not_fully_idle: number;
  killed: number;
  last_user_input_time: string;
}

interface ConvFileInfo {
  id: string;
  dbPath: string | null;
  pbPath: string | null;
  walPath: string | null;
  walMtimeMs: number;
  totalBytes: number;
  mtimeMs: number;
  birthtimeMs: number;
}

function discoverConversationFiles(agyDir: string): {
  byId: Map<string, ConvFileInfo>;
  totalDirBytes: number;
} {
  const byId = new Map<string, ConvFileInfo>();
  const convDir = path.join(agyDir, "conversations");
  if (!fs.existsSync(convDir)) return { byId, totalDirBytes: 0 };

  let totalDirBytes = 0;
  const walSizes = new Map<string, { bytes: number; path: string; mtimeMs: number }>();

  for (const e of safeReadDir(convDir)) {
    if (!e.isFile()) continue;
    const fp = path.join(convDir, e.name);
    const st = safeStat(fp);
    if (!st) continue;
    totalDirBytes += st.size;

    if (e.name.endsWith(".db-wal") || e.name.endsWith(".db-shm")) {
      const id = e.name.replace(/\.db-(wal|shm)$/, "");
      if (!isSafeSessionId(id)) continue;
      const cur = walSizes.get(id) ?? { bytes: 0, path: fp, mtimeMs: 0 };
      cur.bytes += st.size;
      if (e.name.endsWith(".db-wal")) {
        cur.path = fp;
        cur.mtimeMs = Math.max(cur.mtimeMs, st.mtimeMs);
      }
      walSizes.set(id, cur);
      continue;
    }

    if (e.name.endsWith(".db")) {
      const id = e.name.slice(0, -3);
      if (!isSafeSessionId(id)) continue;
      const existing = byId.get(id);
      if (existing) {
        existing.dbPath = fp;
        existing.totalBytes += st.size;
        existing.mtimeMs = Math.max(existing.mtimeMs, st.mtimeMs);
      } else {
        byId.set(id, {
          id,
          dbPath: fp,
          pbPath: null,
          walPath: null,
          walMtimeMs: 0,
          totalBytes: st.size,
          mtimeMs: st.mtimeMs,
          birthtimeMs: st.birthtimeMs || st.mtimeMs,
        });
      }
    } else if (e.name.endsWith(".pb")) {
      const id = e.name.slice(0, -3);
      if (!isSafeSessionId(id)) continue;
      const existing = byId.get(id);
      if (existing) {
        existing.pbPath = fp;
        existing.totalBytes += st.size;
        existing.mtimeMs = Math.max(existing.mtimeMs, st.mtimeMs);
      } else {
        byId.set(id, {
          id,
          dbPath: null,
          pbPath: fp,
          walPath: null,
          walMtimeMs: 0,
          totalBytes: st.size,
          mtimeMs: st.mtimeMs,
          birthtimeMs: st.birthtimeMs || st.mtimeMs,
        });
      }
    }
  }

  for (const [id, wal] of walSizes.entries()) {
    const rec = byId.get(id);
    if (rec) {
      rec.totalBytes += wal.bytes;
      rec.walPath = wal.path;
      rec.walMtimeMs = wal.mtimeMs;
      rec.mtimeMs = Math.max(rec.mtimeMs, wal.mtimeMs);
    }
  }

  return { byId, totalDirBytes };
}

interface BrainDirInfo {
  id: string;
  dirPath: string;
  totalBytes: number;
  logsBytes: number;
  stepLogsBytes: number;
  scratchBytes: number;
  transcriptPath: string | null;
}

function discoverBrainDirs(agyDir: string): {
  byId: Map<string, BrainDirInfo>;
  totalBrainBytes: number;
  tempMediaBytes: number;
} {
  const byId = new Map<string, BrainDirInfo>();
  const brainRoot = path.join(agyDir, "brain");
  if (!fs.existsSync(brainRoot)) {
    return { byId, totalBrainBytes: 0, tempMediaBytes: 0 };
  }

  let totalBrainBytes = 0;
  let tempMediaBytes = 0;

  for (const e of safeReadDir(brainRoot)) {
    if (!e.isDirectory()) continue;
    const full = path.join(brainRoot, e.name);
    if (e.name === "tempmediaStorage") {
      tempMediaBytes = getDirectoryBytesCached(full, 60_000);
      continue;
    }
    if (!isSafeSessionId(e.name)) continue;

    const totalBytes = getDirectoryBytesCached(full, 60_000);
    totalBrainBytes += totalBytes;

    const sysGen = path.join(full, ".system_generated");
    const logsDir = path.join(sysGen, "logs");
    const stepsDir = path.join(sysGen, "steps");
    const tasksDir = path.join(sysGen, "tasks");
    const scratchDir = path.join(full, "scratch");

    const logsBytes = fs.existsSync(logsDir)
      ? getDirectoryBytesCached(logsDir, 60_000)
      : 0;
    const stepLogsBytes =
      (fs.existsSync(stepsDir) ? getDirectoryBytesCached(stepsDir, 60_000) : 0) +
      (fs.existsSync(tasksDir) ? getDirectoryBytesCached(tasksDir, 60_000) : 0);
    const scratchBytes = fs.existsSync(scratchDir)
      ? getDirectoryBytesCached(scratchDir, 60_000)
      : 0;

    const compactTranscript = path.join(logsDir, "transcript.jsonl");
    const fullTranscript = path.join(logsDir, "transcript_full.jsonl");
    const transcriptPath = fs.existsSync(compactTranscript)
      ? compactTranscript
      : fs.existsSync(fullTranscript)
      ? fullTranscript
      : null;

    byId.set(e.name, {
      id: e.name,
      dirPath: full,
      totalBytes,
      logsBytes,
      stepLogsBytes,
      scratchBytes,
      transcriptPath,
    });
  }

  return { byId, totalBrainBytes, tempMediaBytes };
}

export async function scanAntigravity(agyDir: string): Promise<{
  overview: AntigravityOverview;
  sessions: SessionSummary[];
}> {
  const resolvedDir = path.resolve(agyDir);
  if (!fs.existsSync(resolvedDir)) {
    return { overview: emptyAntigravityOverview(resolvedDir), sessions: [] };
  }

  const summariesDbPath = path.join(resolvedDir, "conversation_summaries.db");
  const convFiles = discoverConversationFiles(resolvedDir);
  const brainDirs = discoverBrainDirs(resolvedDir);

  const hasSummariesDb = fs.existsSync(summariesDbPath);
  const hasAnyData =
    hasSummariesDb || convFiles.byId.size > 0 || brainDirs.byId.size > 0;
  if (!hasAnyData) {
    return { overview: emptyAntigravityOverview(resolvedDir), sessions: [] };
  }

  const runningProcesses = detectRunningAntigravity();
  const summariesById = new Map<string, SummaryRow>();
  const parentFromTable = new Map<string, string>();
  const archivedFromFts = new Set<string>();
  let summariesDbBytes = 0;
  let summariesDbFreelistBytes = 0;

  if (hasSummariesDb) {
    const dbStats = await getDbFileStats(summariesDbPath);
    summariesDbBytes = dbStats.fileBytes + dbStats.walBytes;
    summariesDbFreelistBytes = dbStats.freelistBytes;
    try {
      const db = await openSqlite(summariesDbPath, { readonly: true });
      try {
        const tables = listTables(db);
        if (tables.has("conversation_summaries")) {
          const rows = db.all<SummaryRow>(
            `SELECT conversation_id, title, preview, step_count, last_modified_time,
                    workspace_uris, status, source, project_id, agent_name,
                    parent_conversation_id, nesting_depth, not_fully_idle, killed,
                    last_user_input_time
             FROM conversation_summaries`
          );
          for (const r of rows) {
            if (r.conversation_id && isSafeSessionId(r.conversation_id)) {
              summariesById.set(r.conversation_id, r);
            }
          }
        }
        if (tables.has("conversation_parents")) {
          const pRows = db.all<{ conversation_id: string; parent_id: string }>(
            `SELECT conversation_id, parent_id FROM conversation_parents`
          );
          for (const p of pRows) {
            if (p.conversation_id && p.parent_id) {
              parentFromTable.set(p.conversation_id, p.parent_id);
            }
          }
        }
        if (tables.has("conversations_fts")) {
          try {
            const ftsCols = getTableColumns(db, "conversations_fts");
            if (ftsCols.has("conversation_id") && ftsCols.has("archived")) {
              const ftsRows = db.all<{ conversation_id: string }>(
                `SELECT DISTINCT conversation_id FROM conversations_fts WHERE archived = 1`
              );
              for (const r of ftsRows) {
                if (r.conversation_id && isSafeSessionId(r.conversation_id)) {
                  archivedFromFts.add(r.conversation_id);
                }
              }
            }
          } catch {
            // ignore FTS5 query errors on custom tokenizers or partial tables
          }
        }
      } finally {
        db.close();
      }
    } catch {
      // ignore corrupted/locked DB
    }
  }

  // Load annotations/*.pbtxt
  const annotationsDir = path.join(resolvedDir, "annotations");
  const annotationsById = new Map<
    string,
    { filePath: string; bytes: number; title: string | null; archived: boolean }
  >();
  for (const e of safeReadDir(annotationsDir)) {
    if (!e.isFile() || !e.name.endsWith(".pbtxt")) continue;
    const id = e.name.slice(0, -6);
    if (!isSafeSessionId(id)) continue;
    const fp = path.join(annotationsDir, e.name);
    const parsed = parsePbtxtAnnotation(fp);
    annotationsById.set(id, {
      filePath: fp,
      bytes: getFileSizeSafe(fp),
      title: parsed.title,
      archived: parsed.archived,
    });
  }

  const allIds = new Set<string>([
    ...summariesById.keys(),
    ...convFiles.byId.keys(),
  ]);

  const currentEnvConvId = process.env.ANTIGRAVITY_CONVERSATION_ID?.trim() || "";
  const nowMs = Date.now();
  const sessions: SessionSummary[] = [];
  const byIdSummary = new Map<string, SessionSummary>();
  const activeSessionIds: string[] = [];

  let rootSessionCount = 0;
  let subagentCount = 0;
  let archivedCount = 0;
  let totalStepLogsBytes = 0;

  for (const id of allIds) {
    const row = summariesById.get(id);
    const conv = convFiles.byId.get(id);
    const brain = brainDirs.byId.get(id);
    const ann = annotationsById.get(id);

    const parentId =
      (row?.parent_conversation_id && row.parent_conversation_id.trim()
        ? row.parent_conversation_id.trim()
        : null) ??
      parentFromTable.get(id) ??
      null;
    const isSubagent = Boolean(parentId || (row && row.nesting_depth > 0));
    if (isSubagent) subagentCount += 1;
    else rootSessionCount += 1;

    // Prefer annotations/<id>.pbtxt when present; fall back to conversations_fts.archived when .pbtxt is absent
    const isArchived = ann ? Boolean(ann.archived) : archivedFromFts.has(id);
    if (isArchived) archivedCount += 1;

    // Parse workspace_uris JSON array
    let directory: string | null = null;
    if (row?.workspace_uris) {
      const uris = safeJsonParse<unknown[]>(row.workspace_uris);
      if (Array.isArray(uris)) {
        for (const u of uris) {
          if (typeof u === "string") {
            const p = uriToFsPath(u);
            if (p) {
              directory = p;
              break;
            }
          }
        }
      }
    }

    const agentName = row?.agent_name?.trim() || null;
    const fallbackTitle = isSubagent
      ? `Subagent (${agentName || "agent"}) ${id.slice(0, 8)}`
      : `Antigravity ${id.slice(0, 8)}`;
    const title = cleanTitle(
      ann?.title || row?.title || row?.preview,
      fallbackTitle
    );

    const lastModMs = parseSqliteDateMs(row?.last_modified_time);
    const updatedAt = Math.max(lastModMs, Math.round(conv?.mtimeMs ?? 0));
    const birthMs = Math.round(conv?.birthtimeMs ?? 0);
    const createdAt =
      birthMs > 0 && (updatedAt === 0 || birthMs <= updatedAt)
        ? birthMs
        : updatedAt;

    const statusRunning =
      row?.status === "CASCADE_RUN_STATUS_RUNNING" ||
      Number(row?.not_fully_idle ?? 0) === 1;
    const walRecentlyActive =
      runningProcesses.length > 0 &&
      Boolean(conv?.walPath) &&
      nowMs - (conv?.walMtimeMs ?? 0) < 3 * 60 * 1000;
    const isActive =
      statusRunning || walRecentlyActive || (Boolean(currentEnvConvId) && currentEnvConvId === id);
    if (isActive) activeSessionIds.push(id);

    const dbBytes = conv?.totalBytes ?? 0;
    const brainBytes = brain?.totalBytes ?? 0;
    const annBytes = ann?.bytes ?? 0;
    const stepLogsBytes = brain?.stepLogsBytes ?? 0;
    if (!isActive) totalStepLogsBytes += stepLogsBytes;

    const summary: SessionSummary = {
      key: makeSessionKey("antigravity-db", id),
      id,
      agent: "antigravity",
      source: "antigravity-db",
      title,
      slug: null,
      projectId: directory ?? (row?.project_id?.trim() || null),
      directory,
      parentId,
      parentKey: parentId ? makeSessionKey("antigravity-db", parentId) : null,
      childKeys: [],
      isSubagent,
      threadKind: isSubagent ? "subagent" : "user",
      agentNickname: agentName,
      originator: row?.source?.trim() || (conv?.pbPath && !conv?.dbPath ? "legacy-pb" : "antigravity"),
      isActive,
      version: conv?.pbPath && !conv?.dbPath ? "pb" : "sqlite",
      model: null,
      timeCreated: createdAt,
      timeUpdated: updatedAt,
      timeArchived: isArchived ? updatedAt : null,
      messageCount: Number(row?.step_count ?? 0),
      partCount: Number(row?.step_count ?? 0),
      eventCount: 0,
      bloatBytes: isActive ? 0 : stepLogsBytes,
      hasDiff: false,
      bytes: {
        session: dbBytes,
        messages: brain?.logsBytes ?? 0,
        parts: Math.max(0, brainBytes - (brain?.logsBytes ?? 0) - stepLogsBytes) + annBytes,
        events: 0,
        diffs: 0,
        toolResults: stepLogsBytes,
        total: dbBytes + brainBytes + annBytes,
      },
      cost: null,
      tokensInput: null,
      tokensOutput: null,
      tokensReasoning: null,
      duplicateInSources: [],
      isMigratedLegacy: false,
    };

    sessions.push(summary);
    byIdSummary.set(id, summary);
  }

  for (const s of sessions) {
    if (s.parentId) {
      const p = byIdSummary.get(s.parentId);
      if (p) p.childKeys.push(s.key);
    }
  }

  // Count orphaned brain/<uuid>/, annotations/<uuid>.pbtxt, presence/<uuid>.lock
  let orphanedBrainCount = 0;
  let orphanedBrainBytes = 0;
  for (const [bid, info] of brainDirs.byId.entries()) {
    if (!allIds.has(bid) && UUID_RE.test(bid)) {
      orphanedBrainCount += 1;
      orphanedBrainBytes += info.totalBytes;
    }
  }
  for (const [aid, info] of annotationsById.entries()) {
    if (!allIds.has(aid) && UUID_RE.test(aid)) {
      orphanedBrainCount += 1;
      orphanedBrainBytes += info.bytes;
    }
  }
  const presenceDir = path.join(resolvedDir, "presence");
  for (const e of safeReadDir(presenceDir)) {
    if (!e.isFile() || !e.name.endsWith(".lock")) continue;
    const pid = e.name.slice(0, -5);
    if (!allIds.has(pid) && UUID_RE.test(pid)) {
      orphanedBrainCount += 1;
    }
  }

  const auxLogs = getDirectoryBytesCached(path.join(resolvedDir, "log"), 60_000);
  const auxCache = getDirectoryBytesCached(path.join(resolvedDir, "cache"), 60_000);
  const auxCrashes = getDirectoryBytesCached(path.join(resolvedDir, "crashes"), 60_000);
  const auxTempMedia = brainDirs.tempMediaBytes;

  const overview: AntigravityOverview = {
    dataDir: resolvedDir,
    exists: true,
    sessionCount: sessions.length,
    rootSessionCount,
    subagentCount,
    archivedCount,
    activeSessionIds,
    conversationsDirBytes: convFiles.totalDirBytes,
    brainDirBytes: brainDirs.totalBrainBytes,
    stepLogsBytes: totalStepLogsBytes,
    summariesDbBytes,
    summariesDbFreelistBytes,
    orphanedBrainCount,
    orphanedBrainBytes,
    auxCacheBytes: {
      logs: auxLogs,
      cache: auxCache,
      crashes: auxCrashes,
      tempMedia: auxTempMedia,
      total: auxLogs + auxCache + auxCrashes + auxTempMedia,
    },
    runningProcesses,
    backups: listBackups(resolvedDir, "antigravity"),
  };

  return { overview, sessions };
}

function stripAntigravityPromptEnvelope(raw: string): string {
  const reqMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(raw);
  if (reqMatch) return reqMatch[1].trim();
  return raw
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
    .trim();
}

export async function peekAntigravitySession(
  agyDir: string,
  conversationId: string
): Promise<SessionDetail | null> {
  if (!isSafeSessionId(conversationId)) return null;
  const resolvedDir = path.resolve(agyDir);
  if (!fs.existsSync(resolvedDir)) return null;

  const { sessions } = await scanAntigravity(resolvedDir);
  const summary = sessions.find((s) => s.id === conversationId);
  if (!summary) return null;

  const storagePaths: string[] = [];
  const sampleEvents: SampleEventEntry[] = [];
  const messages: PeekMessage[] = [];
  const typeStats = new Map<string, { count: number; bytes: number }>();
  let totalMessages = 0;

  const dbPath = path.join(resolvedDir, "conversations", `${conversationId}.db`);
  const pbPath = path.join(resolvedDir, "conversations", `${conversationId}.pb`);
  const brainDir = path.join(resolvedDir, "brain", conversationId);
  const annPath = path.join(resolvedDir, "annotations", `${conversationId}.pbtxt`);

  if (fs.existsSync(dbPath)) {
    const sz =
      getFileSizeSafe(dbPath) +
      getFileSizeSafe(`${dbPath}-wal`) +
      getFileSizeSafe(`${dbPath}-shm`);
    storagePaths.push(dbPath);
    sampleEvents.push({
      seq: 1,
      type: `conversations/${conversationId}.db`,
      timeCreated: null,
      preview: `${(sz / (1024 * 1024)).toFixed(2)} MB SQLite trajectory database`,
    });
  } else if (fs.existsSync(pbPath)) {
    const sz = getFileSizeSafe(pbPath);
    storagePaths.push(pbPath);
    sampleEvents.push({
      seq: 1,
      type: `conversations/${conversationId}.pb`,
      timeCreated: null,
      preview: `${(sz / 1024).toFixed(1)} KB legacy protobuf trajectory`,
    });
  }

  if (fs.existsSync(brainDir)) {
    storagePaths.push(brainDir);
    const sysSteps = path.join(brainDir, ".system_generated", "steps");
    const sysLogs = path.join(brainDir, ".system_generated", "logs");
    const scratchDir = path.join(brainDir, "scratch");
    if (fs.existsSync(sysLogs)) {
      sampleEvents.push({
        seq: 2,
        type: "brain/.../.system_generated/logs/",
        timeCreated: null,
        preview: `${(getDirectoryBytes(sysLogs) / 1024).toFixed(1)} KB JSONL transcripts`,
      });
    }
    if (fs.existsSync(sysSteps)) {
      sampleEvents.push({
        seq: 3,
        type: "brain/.../.system_generated/steps/",
        timeCreated: null,
        preview: `${(getDirectoryBytes(sysSteps) / (1024 * 1024)).toFixed(2)} MB step output cache`,
      });
    }
    if (fs.existsSync(scratchDir)) {
      sampleEvents.push({
        seq: 4,
        type: "brain/.../scratch/",
        timeCreated: null,
        preview: `${(getDirectoryBytes(scratchDir) / 1024).toFixed(1)} KB scratch workspace`,
      });
    }
  }
  if (fs.existsSync(annPath)) storagePaths.push(annPath);

  // Parse structured transcript.jsonl if available
  const compactLog = path.join(
    brainDir,
    ".system_generated",
    "logs",
    "transcript.jsonl"
  );
  const fullLog = path.join(
    brainDir,
    ".system_generated",
    "logs",
    "transcript_full.jsonl"
  );
  const transcriptPath = fs.existsSync(compactLog)
    ? compactLog
    : fs.existsSync(fullLog)
    ? fullLog
    : null;

  let detectedModel: string | null = null;
  let totalIn = 0;
  let totalOut = 0;

  if (transcriptPath) {
    try {
      const raw = fs.readFileSync(transcriptPath, "utf8");
      let seq = 0;
      for (const rawLine of raw.split("\n")) {
        const line = rawLine.trim();
        if (!line) continue;
        const rec = safeJsonParse<Record<string, unknown>>(line);
        if (!rec) continue;

        const stepType = String(rec.type ?? "UNKNOWN");
        const st = typeStats.get(stepType) ?? { count: 0, bytes: 0 };
        st.count += 1;
        st.bytes += line.length;
        typeStats.set(stepType, st);

        const ts = parseSqliteDateMs(rec.created_at) || null;
        if (typeof rec.model === "string" && rec.model.trim()) {
          detectedModel = rec.model.trim();
        }
        if (typeof rec.input_tokens === "number") totalIn += rec.input_tokens;
        if (typeof rec.cache_read_tokens === "number") {
          totalIn += rec.cache_read_tokens;
        }
        if (typeof rec.output_tokens === "number") totalOut += rec.output_tokens;

        if (stepType === "USER_INPUT" && typeof rec.content === "string") {
          const text = stripAntigravityPromptEnvelope(rec.content);
          if (text) {
            seq += 1;
            totalMessages += 1;
            messages.push({
              id: `u-${rec.step_index ?? seq}`,
              role: "user",
              seq,
              timeCreated: ts,
              model: null,
              parts: [{ id: `u-${seq}:0`, type: "text", text: text.slice(0, 12000), raw: rec }],
              raw: rec,
            });
          }
        } else if (stepType === "PLANNER_RESPONSE") {
          const parts: PeekPart[] = [];
          const thought =
            typeof rec.thought === "string"
              ? rec.thought
              : typeof rec.thinking === "string"
              ? rec.thinking
              : null;
          if (thought && thought.trim()) {
            parts.push({
              id: `p-${seq + 1}:think`,
              type: "reasoning",
              text: thought.slice(0, 12000),
              raw: { thought },
            });
          }
          if (typeof rec.content === "string" && rec.content.trim()) {
            parts.push({
              id: `p-${seq + 1}:text`,
              type: "text",
              text: rec.content.slice(0, 12000),
              raw: { content: rec.content },
            });
          }
          if (Array.isArray(rec.tool_calls)) {
            rec.tool_calls.forEach((tc, idx) => {
              if (!tc || typeof tc !== "object") return;
              const t = tc as Record<string, unknown>;
              parts.push({
                id: `p-${seq + 1}:tc-${idx}`,
                type: "tool",
                toolName: typeof t.name === "string" ? t.name : "tool",
                toolStatus: typeof rec.status === "string" ? rec.status.toLowerCase() : "done",
                toolInput: t.args ?? t.arguments,
                raw: t,
              });
            });
          }
          if (parts.length > 0) {
            seq += 1;
            totalMessages += 1;
            messages.push({
              id: `a-${rec.step_index ?? seq}`,
              role: "assistant",
              seq,
              timeCreated: ts,
              model: typeof rec.model === "string" ? rec.model : detectedModel,
              parts,
              raw: rec,
            });
          }
        } else if (stepType === "ERROR_MESSAGE") {
          const errText =
            typeof rec.error === "string"
              ? rec.error
              : typeof rec.content === "string"
              ? rec.content
              : JSON.stringify(rec.error ?? "");
          if (errText.trim()) {
            seq += 1;
            totalMessages += 1;
            messages.push({
              id: `e-${rec.step_index ?? seq}`,
              role: "system",
              seq,
              timeCreated: ts,
              model: null,
              parts: [{ id: `e-${seq}:0`, type: "text", text: errText.slice(0, 4000), raw: rec }],
              raw: rec,
            });
          }
        }

        if (messages.length > MAX_PEEK_MESSAGES) messages.shift();
      }
    } catch {
      // ignore unreadable transcript
    }
  } else {
    // Fallback to conversations_fts text chunks in conversation_summaries.db
    const summariesDbPath = path.join(resolvedDir, "conversation_summaries.db");
    if (fs.existsSync(summariesDbPath)) {
      try {
        const db = await openSqlite(summariesDbPath, { readonly: true });
        try {
          if (listTables(db).has("conversations_fts")) {
            const chunks = db.all<{
              chunk_index: number;
              user_body: string;
              agent_body: string;
            }>(
              `SELECT chunk_index, user_body, agent_body
               FROM conversations_fts
               WHERE conversation_id = ?
               ORDER BY chunk_index ASC
               LIMIT 25`,
              conversationId
            );
            let seq = 0;
            for (const ch of chunks) {
              if (ch.user_body && ch.user_body.trim()) {
                seq += 1;
                totalMessages += 1;
                messages.push({
                  id: `fts-u-${ch.chunk_index}`,
                  role: "user",
                  seq,
                  timeCreated: null,
                  model: null,
                  parts: [
                    {
                      id: `fts-u-${ch.chunk_index}:0`,
                      type: "text",
                      text: ch.user_body.trim().slice(0, 8000),
                      raw: ch,
                    },
                  ],
                  raw: ch,
                });
              }
              if (ch.agent_body && ch.agent_body.trim()) {
                seq += 1;
                totalMessages += 1;
                messages.push({
                  id: `fts-a-${ch.chunk_index}`,
                  role: "assistant",
                  seq,
                  timeCreated: null,
                  model: null,
                  parts: [
                    {
                      id: `fts-a-${ch.chunk_index}:0`,
                      type: "text",
                      text: ch.agent_body.trim().slice(0, 8000),
                      raw: ch,
                    },
                  ],
                  raw: ch,
                });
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
  }

  if (detectedModel) summary.model = detectedModel;
  if (totalIn > 0) summary.tokensInput = totalIn;
  if (totalOut > 0) summary.tokensOutput = totalOut;

  const eventBreakdown: EventTypeBreakdown[] = Array.from(typeStats.entries())
    .map(([type, s]) => ({ type, count: s.count, bytes: s.bytes }))
    .sort((a, b) => b.bytes - a.bytes);

  return {
    summary,
    messages,
    messagesTruncated: totalMessages > MAX_PEEK_MESSAGES,
    diffs: [],
    eventBreakdown,
    sampleEvents,
    storagePaths,
    rawSession: {
      id: summary.id,
      title: summary.title,
      directory: summary.directory,
      isActive: summary.isActive,
      isSubagent: summary.isSubagent,
      parentId: summary.parentId,
      agentNickname: summary.agentNickname,
      stepCount: summary.messageCount,
      storagePaths,
    },
  };
}

function copyIntoBackup(
  src: string,
  agyDir: string,
  backupDir: string | null
): void {
  if (!backupDir || !fs.existsSync(src)) return;
  const rel = path.relative(agyDir, src);
  const dest = path.join(backupDir, "antigravity", rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
}

function cleanupEmptyBackupDir(backupPath: string | null): void {
  if (!backupPath || !fs.existsSync(backupPath)) return;
  try {
    const parent = path.dirname(backupPath);
    fs.rmSync(backupPath, { recursive: true, force: true });
    if (fs.existsSync(parent) && safeReadDir(parent).length === 0) {
      fs.rmdirSync(parent);
    }
  } catch {
    // ignore
  }
}

export async function deleteAntigravitySessions(
  agyDir: string,
  conversationIds: string[],
  opts: {
    includeChildren?: boolean;
    createBackup?: boolean;
    vacuumAfter?: boolean;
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
  const resolvedDir = path.resolve(agyDir);
  const warnings: string[] = [];

  if (conversationIds.length === 0 || !fs.existsSync(resolvedDir)) {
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

  const safeIds = conversationIds.filter((id) => {
    if (isSafeSessionId(id) && id !== "tempmediaStorage") return true;
    warnings.push(`Skipped invalid Antigravity conversation ID: ${id}`);
    return false;
  });

  if (safeIds.length === 0) {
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

  const { overview, sessions } = await scanAntigravity(resolvedDir);
  const activeSet = new Set(overview.activeSessionIds);

  // Expand child subagents if requested
  const targetSet = new Set<string>(safeIds);
  if (opts.includeChildren) {
    const childrenByParent = new Map<string, string[]>();
    for (const s of sessions) {
      if (s.parentId) {
        const list = childrenByParent.get(s.parentId) ?? [];
        list.push(s.id);
        childrenByParent.set(s.parentId, list);
      }
    }
    const q = [...targetSet];
    while (q.length > 0) {
      const cur = q.pop()!;
      for (const child of childrenByParent.get(cur) ?? []) {
        if (!targetSet.has(child)) {
          targetSet.add(child);
          q.push(child);
        }
      }
    }
  }

  const lockedTargets = Array.from(targetSet).filter((id) => activeSet.has(id));
  if (lockedTargets.length > 0 && !opts.forceWhileRunning) {
    throw new Error(
      `Cannot delete ${lockedTargets.length} active Antigravity conversation${
        lockedTargets.length > 1 ? "s" : ""
      } (${lockedTargets
        .slice(0, 3)
        .map((id) => id.slice(0, 8))
        .join(", ")}). Stop the conversation first or enable force override.`
    );
  }
  if (overview.runningProcesses.length > 0 && !opts.forceWhileRunning) {
    throw new Error(
      `Antigravity appears to be running (PID ${overview.runningProcesses
        .map((p) => p.pid)
        .join(", ")}). Close Antigravity before modifying conversation_summaries.db, or enable force override.`
    );
  }

  const backupPath =
    opts.createBackup !== false
      ? createBackupDir(resolvedDir, "agy-delete")
      : null;

  const deletedIds: string[] = [];
  let filesRemoved = 0;
  let rowsRemoved = 0;
  let bytesFreed = 0;
  let vacuumRan = false;

  const summariesDbPath = path.join(resolvedDir, "conversation_summaries.db");
  const knownIds = new Set(sessions.map((s) => s.id));

  for (const id of targetSet) {
    if (!knownIds.has(id)) continue;
    let touched = false;

    // 1. conversations/<id>.db (+ -wal/-shm) and legacy .pb
    for (const suffix of [".db", ".db-wal", ".db-shm", ".pb"]) {
      const fp = path.join(resolvedDir, "conversations", `${id}${suffix}`);
      if (isWithinDir(fp, resolvedDir) && fs.existsSync(fp)) {
        const sz = getFileSizeSafe(fp);
        if (suffix === ".db" || suffix === ".pb") {
          copyIntoBackup(fp, resolvedDir, backupPath);
        }
        fs.rmSync(fp, { force: true });
        filesRemoved += 1;
        bytesFreed += sz;
        touched = true;
      }
    }

    // 2. brain/<id>/
    const brainDir = path.join(resolvedDir, "brain", id);
    if (isWithinDir(brainDir, resolvedDir) && fs.existsSync(brainDir)) {
      const sz = getDirectoryBytes(brainDir);
      copyIntoBackup(brainDir, resolvedDir, backupPath);
      fs.rmSync(brainDir, { recursive: true, force: true });
      filesRemoved += 1;
      bytesFreed += sz;
      touched = true;
    }

    // 3. annotations/<id>.pbtxt
    const annPath = path.join(resolvedDir, "annotations", `${id}.pbtxt`);
    if (isWithinDir(annPath, resolvedDir) && fs.existsSync(annPath)) {
      const sz = getFileSizeSafe(annPath);
      copyIntoBackup(annPath, resolvedDir, backupPath);
      fs.rmSync(annPath, { force: true });
      filesRemoved += 1;
      bytesFreed += sz;
      touched = true;
    }

    // 4. presence/<id>.lock
    const lockPath = path.join(resolvedDir, "presence", `${id}.lock`);
    if (isWithinDir(lockPath, resolvedDir) && fs.existsSync(lockPath)) {
      fs.rmSync(lockPath, { force: true });
      filesRemoved += 1;
    }

    if (touched || knownIds.has(id)) {
      deletedIds.push(id);
    }
  }

  // 5. Remove metadata & FTS rows from conversation_summaries.db
  if (deletedIds.length > 0 && fs.existsSync(summariesDbPath)) {
    const dbBefore =
      getFileSizeSafe(summariesDbPath) +
      getFileSizeSafe(`${summariesDbPath}-wal`) +
      getFileSizeSafe(`${summariesDbPath}-shm`);
    if (backupPath) await backupSqliteDb(summariesDbPath, backupPath);

    const db = await openSqlite(summariesDbPath, { readonly: false });
    try {
      const tables = listTables(db);
      const ph = deletedIds.map(() => "?").join(", ");
      db.exec("BEGIN IMMEDIATE;");
      try {
        if (tables.has("conversation_summaries")) {
          rowsRemoved += db.run(
            `DELETE FROM conversation_summaries WHERE conversation_id IN (${ph})`,
            ...deletedIds
          ).changes;
        }
        if (tables.has("conversations_fts")) {
          rowsRemoved += db.run(
            `DELETE FROM conversations_fts WHERE conversation_id IN (${ph})`,
            ...deletedIds
          ).changes;
        }
        if (tables.has("conversation_parents")) {
          rowsRemoved += db.run(
            `DELETE FROM conversation_parents WHERE conversation_id IN (${ph}) OR parent_id IN (${ph})`,
            ...deletedIds,
            ...deletedIds
          ).changes;
        }
        db.exec("COMMIT;");
      } catch (err) {
        db.exec("ROLLBACK;");
        throw err;
      }
    } finally {
      db.close();
    }

    if (opts.vacuumAfter) {
      const vac = await vacuumDatabase(summariesDbPath);
      bytesFreed += Math.max(0, dbBefore - vac.bytesAfter);
      vacuumRan = true;
    }
  }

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

export async function runAntigravityMaintenance(
  agyDir: string,
  req: {
    action: MaintenanceAction;
    createBackup?: boolean;
    forceWhileRunning?: boolean;
  }
): Promise<MaintenanceResult> {
  const resolvedDir = path.resolve(agyDir);
  if (!fs.existsSync(resolvedDir)) {
    return {
      action: req.action,
      message: "Antigravity directory does not exist.",
      bytesBefore: 0,
      bytesAfter: 0,
      bytesFreed: 0,
      itemsRemoved: 0,
      backupPath: null,
    };
  }

  const running = detectRunningAntigravity();
  if (
    req.action === "agy_vacuum_db" &&
    running.length > 0 &&
    !req.forceWhileRunning
  ) {
    throw new Error(
      `Antigravity appears to be running (PID ${running
        .map((p) => p.pid)
        .join(", ")}). Close Antigravity before running SQLite VACUUM, or enable force override.`
    );
  }

  if (req.action === "agy_vacuum_db") {
    const dbPath = path.join(resolvedDir, "conversation_summaries.db");
    if (!fs.existsSync(dbPath)) {
      return {
        action: req.action,
        message: "conversation_summaries.db not found.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }
    const backupPath = req.createBackup
      ? createBackupDir(resolvedDir, "agy-vacuum")
      : null;
    if (backupPath) await backupSqliteDb(dbPath, backupPath);
    const vac = await vacuumDatabase(dbPath);
    return {
      action: req.action,
      message: "Completed WAL checkpoint & VACUUM on conversation_summaries.db",
      bytesBefore: vac.bytesBefore,
      bytesAfter: vac.bytesAfter,
      bytesFreed: Math.max(0, vac.bytesBefore - vac.bytesAfter),
      itemsRemoved: 1,
      backupPath,
    };
  }

  if (req.action === "agy_purge_orphaned_brain") {
    const { sessions } = await scanAntigravity(resolvedDir);
    const liveIds = new Set(sessions.map((s) => s.id));
    const brainDirs = discoverBrainDirs(resolvedDir);
    const targets: Array<{ path: string; isDir: boolean; bytes: number }> = [];

    for (const [bid, info] of brainDirs.byId.entries()) {
      if (!liveIds.has(bid) && UUID_RE.test(bid)) {
        targets.push({ path: info.dirPath, isDir: true, bytes: info.totalBytes });
      }
    }
    const annDir = path.join(resolvedDir, "annotations");
    for (const e of safeReadDir(annDir)) {
      if (!e.isFile() || !e.name.endsWith(".pbtxt")) continue;
      const id = e.name.slice(0, -6);
      if (!liveIds.has(id) && UUID_RE.test(id)) {
        const fp = path.join(annDir, e.name);
        targets.push({ path: fp, isDir: false, bytes: getFileSizeSafe(fp) });
      }
    }
    const presDir = path.join(resolvedDir, "presence");
    for (const e of safeReadDir(presDir)) {
      if (!e.isFile() || !e.name.endsWith(".lock")) continue;
      const id = e.name.slice(0, -5);
      if (!liveIds.has(id) && UUID_RE.test(id)) {
        const fp = path.join(presDir, e.name);
        targets.push({ path: fp, isDir: false, bytes: getFileSizeSafe(fp) });
      }
    }

    if (targets.length === 0) {
      return {
        action: req.action,
        message: "No orphaned Antigravity brain or annotation entries found.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }

    const backupPath = req.createBackup
      ? createBackupDir(resolvedDir, "agy-orphan-brain")
      : null;
    let bytesFreed = 0;
    for (const t of targets) {
      if (!isWithinDir(t.path, resolvedDir) || !fs.existsSync(t.path)) continue;
      copyIntoBackup(t.path, resolvedDir, backupPath);
      fs.rmSync(t.path, { recursive: t.isDir, force: true });
      bytesFreed += t.bytes;
    }

    return {
      action: req.action,
      message: `Removed ${targets.length} orphaned Antigravity brain / annotation item${
        targets.length === 1 ? "" : "s"
      }`,
      bytesBefore: bytesFreed,
      bytesAfter: 0,
      bytesFreed,
      itemsRemoved: targets.length,
      backupPath,
    };
  }

  if (req.action === "agy_purge_step_logs") {
    const { overview, sessions } = await scanAntigravity(resolvedDir);
    const liveIds = new Set(sessions.map((s) => s.id));
    const activeSet = new Set(overview.activeSessionIds);
    const brainDirs = discoverBrainDirs(resolvedDir);

    const targets: Array<{ path: string; bytes: number }> = [];
    for (const [id, info] of brainDirs.byId.entries()) {
      if (!liveIds.has(id) || activeSet.has(id)) continue; // Only prune idle known conversations
      for (const sub of ["steps", "tasks"]) {
        const p = path.join(info.dirPath, ".system_generated", sub);
        if (fs.existsSync(p)) {
          const sz = getDirectoryBytes(p);
          if (sz > 0) targets.push({ path: p, bytes: sz });
        }
      }
    }

    if (targets.length === 0) {
      return {
        action: req.action,
        message: "No idle Antigravity step/task output caches to prune.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }

    const backupPath = req.createBackup
      ? createBackupDir(resolvedDir, "agy-step-logs")
      : null;
    let bytesFreed = 0;
    for (const t of targets) {
      if (!isWithinDir(t.path, resolvedDir) || !fs.existsSync(t.path)) continue;
      copyIntoBackup(t.path, resolvedDir, backupPath);
      fs.rmSync(t.path, { recursive: true, force: true });
      bytesFreed += t.bytes;
    }

    return {
      action: req.action,
      message: `Pruned ${targets.length} idle step/task output cache director${
        targets.length === 1 ? "y" : "ies"
      } while keeping transcripts & artifacts`,
      bytesBefore: bytesFreed,
      bytesAfter: 0,
      bytesFreed,
      itemsRemoved: targets.length,
      backupPath,
    };
  }

  if (req.action === "agy_purge_aux_caches") {
    const dirs = [
      path.join(resolvedDir, "log"),
      path.join(resolvedDir, "cache"),
      path.join(resolvedDir, "crashes"),
      path.join(resolvedDir, "brain", "tempmediaStorage"),
    ];
    let bytesFreed = 0;
    let itemsRemoved = 0;

    for (const dir of dirs) {
      if (!fs.existsSync(dir)) continue;
      for (const e of safeReadDir(dir)) {
        const full = path.join(dir, e.name);
        const sz = e.isDirectory()
          ? getDirectoryBytes(full)
          : getFileSizeSafe(full);
        try {
          fs.rmSync(full, { recursive: true, force: true });
          bytesFreed += sz;
          itemsRemoved += 1;
        } catch {
          // ignore locked log files
        }
      }
    }

    return {
      action: req.action,
      message:
        itemsRemoved > 0
          ? `Cleared ${itemsRemoved} Antigravity log, cache & temp media item${
              itemsRemoved === 1 ? "" : "s"
            }`
          : "Antigravity logs and auxiliary caches are already clean.",
      bytesBefore: bytesFreed,
      bytesAfter: 0,
      bytesFreed,
      itemsRemoved,
      backupPath: null,
    };
  }

  throw new Error(`Unsupported Antigravity maintenance action: ${req.action}`);
}
