import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  isSafeSessionId,
  makeSessionKey,
  type BackupEntry,
  type CursorOverview,
  type EventTypeBreakdown,
  type MaintenanceAction,
  type MaintenanceResult,
  type PeekDiffEntry,
  type PeekMessage,
  type PeekPart,
  type RunningProcessInfo,
  type SampleEventEntry,
  type SessionDetail,
  type SessionSummary,
  type StorageSource,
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

export interface CursorDirs {
  /** ~/.cursor (Cursor CLI chats, projects/agent-transcripts, canvases) */
  cursorDir: string;
  /** ~/Library/Application Support/Cursor (User/globalStorage/state.vscdb, workspaceStorage, AgentStores, molten) */
  cursorAppDir: string;
  /** ~/.grok (Grok Build agent-host-daemon/sessions, data.sqlite, cursor_agent_stores) */
  grokDir: string;
}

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
  const cleaned = raw
    .replace(/<timestamp>[\s\S]*?<\/timestamp>/gi, "")
    .replace(/<\/?user_query>/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > 140 ? `${cleaned.slice(0, 140)}…` : cleaned;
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

function decodeCursorProjectDir(encoded: string): string | null {
  if (!encoded || encoded === "empty-window") return null;
  // Encoded like `Users-rshu-Documents-GitHub-foo` or `private-tmp-...`
  const parts = encoded.split("-").filter(Boolean);
  if (parts.length === 0) return null;
  return `/${parts.join("/")}`;
}

function readBufferAsUtf8(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Uint8Array) return Buffer.from(value).toString("utf8");
  return String(value ?? "");
}

function isPidAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

function resolveOptDir(raw: string | null | undefined): string {
  return raw && raw.trim().length > 0 ? path.resolve(raw) : "";
}

export function resolveCursorBackupRoot(dirs: CursorDirs): string {
  const cursor = resolveOptDir(dirs.cursorDir);
  const grok = resolveOptDir(dirs.grokDir);
  const app = resolveOptDir(dirs.cursorAppDir);
  if (cursor && fs.existsSync(cursor)) return cursor;
  if (grok && fs.existsSync(grok)) return grok;
  if (app && fs.existsSync(app)) return app;
  return cursor || grok || app;
}

export function listAllCursorBackups(dirs: CursorDirs): BackupEntry[] {
  const roots = Array.from(
    new Set(
      [
        resolveOptDir(dirs.cursorDir),
        resolveOptDir(dirs.grokDir),
        resolveOptDir(dirs.cursorAppDir),
      ].filter(Boolean)
    )
  );
  const seen = new Set<string>();
  const out: BackupEntry[] = [];
  for (const r of roots) {
    if (!fs.existsSync(r)) continue;
    for (const entry of listBackups(r, "cursor")) {
      if (!seen.has(entry.path)) {
        seen.add(entry.path);
        out.push(entry);
      }
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export function emptyCursorOverview(dirs: CursorDirs): CursorOverview {
  return {
    cursorDir: resolveOptDir(dirs.cursorDir),
    cursorAppDir: resolveOptDir(dirs.cursorAppDir),
    grokDir: resolveOptDir(dirs.grokDir),
    exists: false,
    grokExists: false,
    vscdbExists: false,
    cliExists: false,
    sessionCount: 0,
    grokSessionCount: 0,
    vscdbSessionCount: 0,
    cliSessionCount: 0,
    subagentCount: 0,
    archivedCount: 0,
    migratedDuplicateCount: 0,
    emptyDraftCount: 0,
    grokSessionsBytes: 0,
    vscdbBytes: 0,
    vscdbFreelistBytes: 0,
    cliChatsBytes: 0,
    transcriptsBytes: 0,
    agentStoresBytes: 0,
    auxCacheBytes: {
      grokLogs: 0,
      cursorLogs: 0,
      moltenMediaCache: 0,
      total: 0,
    },
    orphanedTranscriptCount: 0,
    orphanedTranscriptBytes: 0,
    runningProcesses: [],
    backups: [],
  };
}

export function detectRunningCursor(grokDir?: string | null): RunningProcessInfo[] {
  const matches: RunningProcessInfo[] = [];
  const seenPids = new Set<number>();

  // 1. Check Grok Build molten-daemon.pid liveness
  if (grokDir) {
    const pidFile = path.join(
      path.resolve(grokDir),
      "agent-host-daemon",
      "molten-daemon.pid"
    );
    if (fs.existsSync(pidFile)) {
      try {
        const text = fs.readFileSync(pidFile, "utf8").trim();
        const pid = Number(text.split(/\s+/)[0]);
        if (Number.isFinite(pid) && isPidAlive(pid)) {
          seenPids.add(pid);
          matches.push({
            pid,
            command: "grok agent-host-daemon (molten-daemon.pid)",
            agent: "cursor",
          });
        }
      } catch {
        // ignore
      }
    }
  }

  if (process.platform === "win32") return matches;

  try {
    const out = execFileSync("ps", ["-eo", "pid=,args="], {
      encoding: "utf8",
      timeout: 2000,
    });
    const ownPid = process.pid;
    const parentPid = process.ppid;

    for (const rawLine of out.split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      const sp = line.indexOf(" ");
      if (sp <= 0) continue;
      const pid = Number(line.slice(0, sp));
      const cmd = line.slice(sp + 1).trim();
      if (
        !Number.isFinite(pid) ||
        pid === ownPid ||
        pid === parentPid ||
        seenPids.has(pid)
      ) {
        continue;
      }

      const lower = cmd.toLowerCase();
      if (
        lower.includes("trajprune") ||
        lower.includes("agent-cleaner") ||
        lower.includes("opencode-cleaner") ||
        lower.includes("vitest") ||
        lower.includes("esbuild") ||
        lower.includes("cursoruiviewservice") ||
        lower.includes("crashpad_handler") ||
        lower.includes("--type=gpu-process") ||
        lower.includes("--type=utility") ||
        lower.includes("--type=renderer")
      ) {
        continue;
      }

      const firstToken = cmd.split(/\s+/)[0] ?? "";
      const base = path.basename(firstToken).toLowerCase();
      const isCursorOrGrok =
        base === "cursor" ||
        base === "cursor-agent" ||
        lower.includes("/cursor.app/contents/macos/cursor") ||
        lower.includes("/.grok/agent-host-daemon/") ||
        lower.includes("anysphere.cursor-agent-worker");

      if (isCursorOrGrok) {
        seenPids.add(pid);
        matches.push({ pid, command: cmd.slice(0, 180), agent: "cursor" });
      }
    }
  } catch {
    // ignore
  }

  return matches;
}

interface CompanionTranscriptInfo {
  id: string;
  dirPath: string;
  jsonlPath: string | null;
  encodedProject: string;
  decodedProject: string | null;
  originRoot: "cursor" | "grok";
  bytes: number;
  subagentBytes: number;
  subagentCount: number;
}

function indexCursorCompanions(dirs: CursorDirs): {
  transcriptsById: Map<string, CompanionTranscriptInfo[]>;
  agentStoresById: Map<string, { paths: string[]; bytes: number }>;
  totalTranscriptsBytes: number;
  totalAgentStoresBytes: number;
} {
  const transcriptsById = new Map<string, CompanionTranscriptInfo[]>();
  const agentStoresById = new Map<string, { paths: string[]; bytes: number }>();
  let totalTranscriptsBytes = 0;
  let totalAgentStoresBytes = 0;

  // 1. Companion agent-transcripts under ~/.cursor/projects and ~/.grok/agent-host-daemon/projects
  const resolvedCursor = resolveOptDir(dirs.cursorDir);
  const resolvedApp = resolveOptDir(dirs.cursorAppDir);
  const resolvedGrok = resolveOptDir(dirs.grokDir);

  const projectRoots: Array<{ root: string; originRoot: "cursor" | "grok" }> = [];
  if (resolvedCursor) {
    projectRoots.push({
      root: path.join(resolvedCursor, "projects"),
      originRoot: "cursor",
    });
  }
  if (resolvedGrok) {
    projectRoots.push({
      root: path.join(resolvedGrok, "agent-host-daemon", "projects"),
      originRoot: "grok",
    });
  }

  const seenTranscriptDirs = new Set<string>();
  for (const { root: projRoot, originRoot } of projectRoots) {
    for (const projEntry of safeReadDir(projRoot)) {
      if (!projEntry.isDirectory()) continue;
      const atDir = path.join(projRoot, projEntry.name, "agent-transcripts");
      if (!fs.existsSync(atDir)) continue;

      for (const chatEntry of safeReadDir(atDir)) {
        if (!chatEntry.isDirectory()) continue;
        const cid = chatEntry.name;
        const full = path.join(atDir, cid);
        const resolvedFull = path.resolve(full);
        if (seenTranscriptDirs.has(resolvedFull)) continue;
        seenTranscriptDirs.add(resolvedFull);

        const bytes = getDirectoryBytesCached(full, 60_000);
        totalTranscriptsBytes += bytes;

        const mainJsonl = path.join(full, `${cid}.jsonl`);
        const subDir = path.join(full, "subagents");
        let subagentBytes = 0;
        let subagentCount = 0;
        if (fs.existsSync(subDir)) {
          subagentBytes = getDirectoryBytesCached(subDir, 60_000);
          subagentCount = safeReadDir(subDir).filter(
            (e) => e.isFile() && e.name.endsWith(".jsonl")
          ).length;
        }

        const info: CompanionTranscriptInfo = {
          id: cid,
          dirPath: full,
          jsonlPath: fs.existsSync(mainJsonl) ? mainJsonl : null,
          encodedProject: projEntry.name,
          decodedProject: decodeCursorProjectDir(projEntry.name),
          originRoot,
          bytes,
          subagentBytes,
          subagentCount,
        };
        const list = transcriptsById.get(cid) ?? [];
        list.push(info);
        transcriptsById.set(cid, list);
      }
    }
  }

  // 2. AgentStores in Cursor AppSupport and ~/.grok/agent-host-daemon/cursor_agent_stores
  const storeRoots: string[] = [];
  if (resolvedApp) {
    storeRoots.push(path.join(resolvedApp, "AgentStores", "cursor_agent_stores"));
  }
  if (resolvedGrok) {
    storeRoots.push(
      path.join(resolvedGrok, "agent-host-daemon", "cursor_agent_stores")
    );
  }

  for (const sRoot of storeRoots) {
    if (!fs.existsSync(sRoot)) continue;
    for (const entry of safeReadDir(sRoot)) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const cid = entry.name;
      const full = path.join(sRoot, cid);
      const bytes = getDirectoryBytesCached(full, 60_000);
      totalAgentStoresBytes += bytes;

      const rec = agentStoresById.get(cid) ?? { paths: [], bytes: 0 };
      rec.paths.push(full);
      rec.bytes += bytes;
      const ctrl = path.join(sRoot, ".control", cid);
      if (fs.existsSync(ctrl)) {
        const cb = getDirectoryBytesCached(ctrl, 60_000);
        rec.paths.push(ctrl);
        rec.bytes += cb;
        totalAgentStoresBytes += cb;
      }
      agentStoresById.set(cid, rec);
    }
  }

  return {
    transcriptsById,
    agentStoresById,
    totalTranscriptsBytes,
    totalAgentStoresBytes,
  };
}

async function loadGrokSubagentEdgesAsync(
  grokDir: string
): Promise<Map<string, string>> {
  const parentByChild = new Map<string, string>();
  if (!grokDir) return parentByChild;
  const dataDbPath = path.join(
    path.resolve(grokDir),
    "agent-host-daemon",
    "data.sqlite"
  );
  if (!fs.existsSync(dataDbPath)) return parentByChild;

  try {
    const db = await openSqlite(dataDbPath, { readonly: true });
    try {
      const tables = listTables(db);
      if (!tables.has("ItemTable")) return parentByChild;
      const rows = db.all<{ key: string; value: unknown }>(
        `SELECT key, value FROM ItemTable WHERE key LIKE 'agentHostDaemon:subagentChild:%'`
      );
      for (const r of rows) {
        // key format: agentHostDaemon:subagentChild:<parentId>:<callId>
        const rest = r.key.slice("agentHostDaemon:subagentChild:".length);
        const colon = rest.indexOf(":");
        if (colon <= 0) continue;
        const parentId = rest.slice(0, colon);
        const rawVal = readBufferAsUtf8(r.value).trim();
        const parsedVal = safeJsonParse<unknown>(rawVal);
        let childId = "";
        if (typeof parsedVal === "string") {
          childId = parsedVal.trim();
        } else if (parsedVal && typeof parsedVal === "object") {
          const obj = parsedVal as Record<string, unknown>;
          const cand = obj.childSessionId ?? obj.sessionId ?? obj.id;
          if (typeof cand === "string") childId = cand.trim();
        } else {
          childId = rawVal.replace(/^"|"$/g, "").trim();
        }
        if (childId && parentId && childId !== parentId) {
          parentByChild.set(childId, parentId);
        }
      }
    } finally {
      db.close();
    }
  } catch {
    // ignore
  }
  return parentByChild;
}

function loadMigratedToGrokIds(cursorAppDir: string): Set<string> {
  const held = new Set<string>();
  const ledgerPath = path.join(
    path.resolve(cursorAppDir),
    "User",
    "globalStorage",
    "agent-host-import-ledger.json"
  );
  if (!fs.existsSync(ledgerPath)) return held;
  const parsed = safeJsonParse<Record<string, unknown>>(
    fs.readFileSync(ledgerPath, "utf8")
  );
  const targets =
    parsed?.targets && typeof parsed.targets === "object"
      ? (parsed.targets as Record<string, unknown>)
      : null;
  if (!targets) return held;
  for (const t of Object.values(targets)) {
    if (!t || typeof t !== "object") continue;
    const rec = t as Record<string, unknown>;
    if (rec.held && typeof rec.held === "object") {
      for (const id of Object.keys(rec.held as Record<string, unknown>)) {
        held.add(id);
      }
    }
  }
  return held;
}

interface WorkspaceComposerMeta {
  folder: string | null;
  isArchived: boolean;
  archivedAt: number | null;
}

function resolvePositiveEpochMs(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw < 1e11 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === "string" && raw.trim()) {
    const asNum = Number(raw.trim());
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < 1e11 ? Math.round(asNum * 1000) : Math.round(asNum);
    }
    const parsed = Date.parse(raw.trim());
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function extractWorkspaceIdentifierPath(raw: unknown): string | null {
  if (typeof raw === "string") return uriToFsPath(raw);
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  for (const field of ["uri", "folder", "configPath", "fsPath", "path"]) {
    const val = obj[field];
    if (typeof val === "string") {
      const p = uriToFsPath(val);
      if (p) return p;
    } else if (val && typeof val === "object") {
      const nested = val as Record<string, unknown>;
      for (const nf of ["fsPath", "path", "external"]) {
        if (typeof nested[nf] === "string") {
          const p = uriToFsPath(String(nested[nf]));
          if (p) return p;
        }
      }
    }
  }
  return null;
}

async function loadWorkspaceComposerInfo(cursorAppDir: string): Promise<{
  byComposerId: Map<string, WorkspaceComposerMeta>;
  folderByWorkspaceId: Map<string, string>;
}> {
  const byComposerId = new Map<string, WorkspaceComposerMeta>();
  const folderByWorkspaceId = new Map<string, string>();
  const wsRoot = path.join(
    path.resolve(cursorAppDir),
    "User",
    "workspaceStorage"
  );
  if (!fs.existsSync(wsRoot)) return { byComposerId, folderByWorkspaceId };

  for (const entry of safeReadDir(wsRoot)) {
    if (!entry.isDirectory()) continue;
    const wsDir = path.join(wsRoot, entry.name);
    const wsJsonPath = path.join(wsDir, "workspace.json");
    let folder: string | null = null;
    if (fs.existsSync(wsJsonPath)) {
      const wsJson = safeJsonParse<Record<string, unknown>>(
        fs.readFileSync(wsJsonPath, "utf8")
      );
      folder = uriToFsPath(
        typeof wsJson?.folder === "string"
          ? wsJson.folder
          : typeof wsJson?.workspace === "string"
          ? wsJson.workspace
          : null
      );
      if (folder) {
        folderByWorkspaceId.set(entry.name, folder);
      }
    }

    const wsDbPath = path.join(wsDir, "state.vscdb");
    if (!fs.existsSync(wsDbPath)) continue;
    try {
      const db = await openSqlite(wsDbPath, { readonly: true });
      try {
        const tables = listTables(db);
        if (!tables.has("ItemTable")) continue;
        const row = db.get<{ value: unknown }>(
          `SELECT value FROM ItemTable WHERE key = 'composer.composerData'`
        );
        if (!row) continue;
        const data = safeJsonParse<Record<string, unknown>>(
          readBufferAsUtf8(row.value)
        );
        const list = Array.isArray(data?.allComposers) ? data.allComposers : [];
        for (const item of list) {
          if (!item || typeof item !== "object") continue;
          const rec = item as Record<string, unknown>;
          if (typeof rec.composerId !== "string" || !rec.composerId) continue;
          const cid = rec.composerId;
          const archivedAt = resolvePositiveEpochMs(rec.archivedAt);
          const isArchived =
            rec.isArchived === true ||
            rec.archived === true ||
            archivedAt !== null;
          const prev = byComposerId.get(cid);
          byComposerId.set(cid, {
            folder: prev?.folder ?? folder,
            isArchived: Boolean(prev?.isArchived || isArchived),
            archivedAt: prev?.archivedAt ?? archivedAt,
          });
        }
      } finally {
        db.close();
      }
    } catch {
      // ignore unreadable workspace DB
    }
  }
  return { byComposerId, folderByWorkspaceId };
}

export async function scanCursor(dirs: CursorDirs): Promise<{
  overview: CursorOverview;
  sessions: SessionSummary[];
}> {
  const resolvedCursor = resolveOptDir(dirs.cursorDir);
  const resolvedApp = resolveOptDir(dirs.cursorAppDir);
  const resolvedGrok = resolveOptDir(dirs.grokDir);

  const grokSessionsRoot = resolvedGrok
    ? path.join(resolvedGrok, "agent-host-daemon", "sessions")
    : "";
  const vscdbPath = resolvedApp
    ? path.join(resolvedApp, "User", "globalStorage", "state.vscdb")
    : "";
  const cliChatsRoot = resolvedCursor ? path.join(resolvedCursor, "chats") : "";

  const grokExists = Boolean(grokSessionsRoot && fs.existsSync(grokSessionsRoot));
  const vscdbExists = Boolean(vscdbPath && fs.existsSync(vscdbPath));
  const cliExists = Boolean(cliChatsRoot && fs.existsSync(cliChatsRoot));

  if (!grokExists && !vscdbExists && !cliExists) {
    return { overview: emptyCursorOverview(dirs), sessions: [] };
  }

  const runningProcesses = detectRunningCursor(resolvedGrok || null);
  const companions = indexCursorCompanions(dirs);
  const grokParentByChild = grokExists
    ? await loadGrokSubagentEdgesAsync(resolvedGrok)
    : new Map<string, string>();
  const migratedLedgerIds = resolvedApp
    ? loadMigratedToGrokIds(resolvedApp)
    : new Set<string>();
  const workspaceInfo = vscdbExists
    ? await loadWorkspaceComposerInfo(resolvedApp)
    : {
        byComposerId: new Map<string, WorkspaceComposerMeta>(),
        folderByWorkspaceId: new Map<string, string>(),
      };

  const sessions: SessionSummary[] = [];
  const grokIds = new Set<string>();
  const vscdbIds = new Set<string>();
  const cliIds = new Set<string>();
  const projectById = new Map<string, string>();

  let grokSessionsBytes = 0;
  let cliChatsBytes = 0;
  let emptyDraftCount = 0;

  // ---- 1. Grok Build (~/.grok/agent-host-daemon/sessions/<uuid>/) ----
  if (grokExists) {
    const grokSummaries = new Map<string, SessionSummary>();
    for (const entry of safeReadDir(grokSessionsRoot)) {
      if (!entry.isDirectory()) continue;
      const id = entry.name;
      if (!isSafeSessionId(id)) continue;
      const sessDir = path.join(grokSessionsRoot, id);
      const dbFile = path.join(sessDir, "session.sqlite");
      const metaFile = path.join(sessDir, "meta.json");
      if (!fs.existsSync(dbFile) && !fs.existsSync(metaFile)) continue;

      const dirBytes = getDirectoryBytes(sessDir);
      grokSessionsBytes += dirBytes;
      grokIds.add(id);

      const meta = fs.existsSync(metaFile)
        ? safeJsonParse<Record<string, unknown>>(fs.readFileSync(metaFile, "utf8"))
        : null;
      const st = safeStat(dbFile) ?? safeStat(metaFile);

      const wsPaths = Array.isArray(meta?.workspacePaths)
        ? meta.workspacePaths.filter(
            (x): x is string => typeof x === "string" && x.trim().length > 0
          )
        : [];
      const compTranscripts = companions.transcriptsById.get(id) ?? [];
      const wsMeta = workspaceInfo.byComposerId.get(id);
      const cwd =
        wsPaths[0] ??
        wsMeta?.folder ??
        compTranscripts.find((t) => t.decodedProject)?.decodedProject ??
        null;
      if (cwd) projectById.set(id, cwd);

      const createdAt =
        typeof meta?.createdAtMs === "number"
          ? meta.createdAtMs
          : Math.round(st?.birthtimeMs ?? st?.mtimeMs ?? 0);
      const updatedAt =
        typeof meta?.updatedAtMs === "number"
          ? meta.updatedAtMs
          : Math.round(st?.mtimeMs ?? createdAt);
      const grokArchivedAt = resolvePositiveEpochMs(meta?.archivedAt);
      const isArchived =
        meta?.isArchived === true ||
        meta?.archived === true ||
        grokArchivedAt !== null;
      const parentId = grokParentByChild.get(id) ?? null;
      const isSubagent = Boolean(parentId);

      const transcriptBytes = compTranscripts.reduce((s, t) => s + t.bytes, 0);
      const subagentFileCount = compTranscripts.reduce(
        (s, t) => s + t.subagentCount,
        0
      );
      const storeBytes = companions.agentStoresById.get(id)?.bytes ?? 0;

      const summary: SessionSummary = {
        key: makeSessionKey("cursor-grok", id),
        id,
        agent: "cursor",
        source: "cursor-grok",
        title: cleanTitle(
          typeof meta?.title === "string" ? meta.title : null,
          `Grok Build ${id.slice(0, 8)}`
        ),
        slug: null,
        projectId: cwd,
        directory: cwd,
        parentId,
        parentKey: parentId ? makeSessionKey("cursor-grok", parentId) : null,
        childKeys: [],
        isSubagent,
        threadKind: isSubagent ? "subagent" : "user",
        originator:
          typeof meta?.origin === "string" ? meta.origin : "grok-build",
        version:
          typeof meta?.schemaVersion === "number"
            ? `v${meta.schemaVersion}`
            : null,
        model: null,
        timeCreated: createdAt,
        timeUpdated: Math.max(createdAt, updatedAt),
        timeArchived: isArchived
          ? grokArchivedAt ?? Math.max(createdAt, updatedAt)
          : null,
        messageCount: 0,
        partCount: 0,
        eventCount: 0,
        subagentFileCount,
        hasDiff: false,
        bytes: {
          session: dirBytes,
          messages: dirBytes,
          parts: transcriptBytes,
          events: storeBytes,
          diffs: 0,
          total: dirBytes + transcriptBytes + storeBytes,
        },
        cost: null,
        tokensInput: null,
        tokensOutput: null,
        tokensReasoning: null,
        duplicateInSources: [],
        isMigratedLegacy: false,
      };
      sessions.push(summary);
      grokSummaries.set(id, summary);
    }

    for (const s of grokSummaries.values()) {
      if (s.parentId) {
        const p = grokSummaries.get(s.parentId);
        if (p) p.childKeys.push(s.key);
      }
    }
  }

  // ---- 2. Cursor IDE state.vscdb (cursorDiskKV + composerHeaders) ----
  let vscdbBytes = 0;
  let vscdbFreelistBytes = 0;
  if (vscdbExists) {
    const stats = await getDbFileStats(vscdbPath);
    vscdbBytes = stats.fileBytes + stats.walBytes;
    vscdbFreelistBytes = stats.freelistBytes;

    try {
      const db = await openSqlite(vscdbPath, { readonly: true });
      try {
        const tables = listTables(db);
        const perCid = new Map<
          string,
          {
            composerBytes: number;
            bubbleCount: number;
            bubbleBytes: number;
            checkpointBytes: number;
            diffBytes: number;
            otherBytes: number;
          }
        >();
        const vscdbSummaries = new Map<string, SessionSummary>();

        if (tables.has("cursorDiskKV")) {
          // Single fast aggregate query for per-composer row counts & sizes
          const sizeRows = db.all<{
            prefix: string;
            cid: string;
            cnt: number;
            bytes: number;
          }>(`
            SELECT
              substr(key, 1, instr(key, ':') - 1) AS prefix,
              substr(
                key,
                instr(key, ':') + 1,
                CASE
                  WHEN instr(substr(key, instr(key, ':') + 1), ':') > 0
                  THEN instr(substr(key, instr(key, ':') + 1), ':') - 1
                  ELSE length(key)
                END
              ) AS cid,
              COUNT(*) AS cnt,
              COALESCE(SUM(length(value)), 0) AS bytes
            FROM cursorDiskKV
            WHERE key LIKE 'composerData:%'
               OR key LIKE 'bubbleId:%'
               OR key LIKE 'checkpointId:%'
               OR key LIKE 'codeBlockDiff:%'
               OR key LIKE 'messageRequestContext:%'
            GROUP BY prefix, cid
          `);

          for (const r of sizeRows) {
            if (!r.cid) continue;
            let acc = perCid.get(r.cid);
            if (!acc) {
              acc = {
                composerBytes: 0,
                bubbleCount: 0,
                bubbleBytes: 0,
                checkpointBytes: 0,
                diffBytes: 0,
                otherBytes: 0,
              };
              perCid.set(r.cid, acc);
            }
            const b = Number(r.bytes ?? 0);
            if (r.prefix === "composerData") acc.composerBytes += b;
            else if (r.prefix === "bubbleId") {
              acc.bubbleCount += Number(r.cnt ?? 0);
              acc.bubbleBytes += b;
            } else if (r.prefix === "checkpointId") acc.checkpointBytes += b;
            else if (r.prefix === "codeBlockDiff") acc.diffBytes += b;
            else acc.otherBytes += b;
          }

          const compRows = db.all<{ key: string; value: unknown }>(
            `SELECT key, value FROM cursorDiskKV WHERE key LIKE 'composerData:%'`
          );

          for (const r of compRows) {
            const id = r.key.slice("composerData:".length);
            if (!id || id === "empty-state-draft" || !isSafeSessionId(id)) {
              continue;
            }
            const parsed = safeJsonParse<Record<string, unknown>>(
              readBufferAsUtf8(r.value)
            );
            if (!parsed) continue;

            const sz = perCid.get(id);
            const headers = Array.isArray(parsed.fullConversationHeadersOnly)
              ? parsed.fullConversationHeadersOnly
              : [];
            const bubbleCount = sz?.bubbleCount ?? 0;
            const name =
              typeof parsed.name === "string" && parsed.name.trim()
                ? parsed.name.trim()
                : null;

            // Count empty drafts separately (0 headers, 0 bubbles, no name)
            const isEmptyDraft =
              headers.length === 0 && bubbleCount === 0 && !name;
            if (isEmptyDraft) {
              emptyDraftCount += 1;
            }

            vscdbIds.add(id);

            const subInfo =
              parsed.subagentInfo && typeof parsed.subagentInfo === "object"
                ? (parsed.subagentInfo as Record<string, unknown>)
                : null;
            const parentId =
              typeof subInfo?.parentComposerId === "string" &&
              subInfo.parentComposerId
                ? subInfo.parentComposerId
                : null;
            const isSubagent = Boolean(parentId) || Boolean(subInfo);
            const modelConfig =
              parsed.modelConfig && typeof parsed.modelConfig === "object"
                ? (parsed.modelConfig as Record<string, unknown>)
                : null;
            const model =
              typeof modelConfig?.modelName === "string"
                ? modelConfig.modelName
                : null;

            const wsUris = Array.isArray(parsed.workspaceUris)
              ? parsed.workspaceUris
              : [];
            const firstWsUri =
              typeof wsUris[0] === "string" ? uriToFsPath(wsUris[0]) : null;
            const compTranscripts = companions.transcriptsById.get(id) ?? [];
            const wsMeta = workspaceInfo.byComposerId.get(id);
            const cwd =
              firstWsUri ??
              projectById.get(id) ??
              wsMeta?.folder ??
              compTranscripts.find((t) => t.decodedProject)?.decodedProject ??
              null;

            const createdAt =
              typeof parsed.createdAt === "number" ? parsed.createdAt : 0;
            const updatedAt =
              typeof parsed.lastUpdatedAt === "number"
                ? parsed.lastUpdatedAt
                : createdAt;
            const archivedAtMs =
              resolvePositiveEpochMs(parsed.archivedAt) ??
              wsMeta?.archivedAt ??
              null;
            const isArchived =
              parsed.isArchived === true ||
              parsed.archived === true ||
              archivedAtMs !== null ||
              Boolean(wsMeta?.isArchived);

            const dbTotal =
              (sz?.composerBytes ?? 0) +
              (sz?.bubbleBytes ?? 0) +
              (sz?.checkpointBytes ?? 0) +
              (sz?.diffBytes ?? 0) +
              (sz?.otherBytes ?? 0);

            // Avoid double-counting companion transcript bytes when Grok Build already counts them
            const ownTranscriptBytes = grokIds.has(id)
              ? 0
              : compTranscripts.reduce((acc, t) => acc + t.bytes, 0);

            const summary: SessionSummary = {
              key: makeSessionKey("cursor-vscdb", id),
              id,
              agent: "cursor",
              source: "cursor-vscdb",
              title: cleanTitle(
                name,
                isEmptyDraft
                  ? `Empty Cursor draft (${id.slice(0, 8)})`
                  : `Cursor Composer ${id.slice(0, 8)}`
              ),
              slug: null,
              projectId: cwd,
              directory: cwd,
              parentId,
              parentKey: parentId
                ? makeSessionKey("cursor-vscdb", parentId)
                : null,
              childKeys: [],
              isSubagent,
              threadKind: isSubagent ? "subagent" : "user",
              agentNickname:
                typeof subInfo?.subagentTypeName === "string"
                  ? subInfo.subagentTypeName
                  : null,
              originator:
                typeof parsed.unifiedMode === "string"
                  ? parsed.unifiedMode
                  : "composer",
              version: null,
              model,
              timeCreated: createdAt,
              timeUpdated: Math.max(createdAt, updatedAt),
              timeArchived: isArchived
                ? archivedAtMs ?? Math.max(createdAt, updatedAt)
                : null,
              messageCount: headers.length || bubbleCount,
              partCount: bubbleCount,
              eventCount: 0,
              hasDiff: (sz?.diffBytes ?? 0) > 0 || (sz?.checkpointBytes ?? 0) > 0,
              bytes: {
                session: sz?.composerBytes ?? 0,
                messages: sz?.bubbleBytes ?? 0,
                parts: ownTranscriptBytes + (sz?.otherBytes ?? 0),
                events: 0,
                diffs: (sz?.diffBytes ?? 0) + (sz?.checkpointBytes ?? 0),
                total: dbTotal + ownTranscriptBytes,
              },
              cost: null,
              tokensInput: null,
              tokensOutput: null,
              tokensReasoning: null,
              duplicateInSources: [],
              isMigratedLegacy: false,
            };

            sessions.push(summary);
            vscdbSummaries.set(id, summary);
          }
        }

        // Newer Cursor builds store composer metadata & archive state in `composerHeaders`
        if (tables.has("composerHeaders")) {
          const hCols = getTableColumns(db, "composerHeaders");
          if (hCols.has("composerId")) {
            const opt = (col: string) =>
              hCols.has(col) ? `"${col}" AS "${col}"` : `NULL AS "${col}"`;
            const hdrRows = db.all<Record<string, unknown>>(`
              SELECT
                "composerId" AS composerId,
                ${opt("workspaceId")},
                ${opt("createdAt")},
                ${opt("lastUpdatedAt")},
                ${opt("isArchived")},
                ${opt("isSubagent")},
                ${opt("subagentTypeName")},
                ${opt("value")}
              FROM composerHeaders
            `);

            for (const row of hdrRows) {
              const id =
                typeof row.composerId === "string"
                  ? row.composerId.trim()
                  : String(row.composerId ?? "").trim();
              if (!id || id === "empty-state-draft" || !isSafeSessionId(id)) {
                continue;
              }
              const rawVal = readBufferAsUtf8(row.value);
              const parsed = rawVal
                ? safeJsonParse<Record<string, unknown>>(rawVal)
                : null;
              const wsId =
                typeof row.workspaceId === "string" && row.workspaceId.trim()
                  ? row.workspaceId.trim()
                  : null;
              const wsMeta = workspaceInfo.byComposerId.get(id);
              const headerArchivedAt =
                resolvePositiveEpochMs(parsed?.archivedAt) ??
                wsMeta?.archivedAt ??
                null;
              const isArchived =
                Number(row.isArchived ?? 0) === 1 ||
                parsed?.isArchived === true ||
                parsed?.archived === true ||
                headerArchivedAt !== null ||
                Boolean(wsMeta?.isArchived);
              const headerBytes = rawVal ? Buffer.byteLength(rawVal, "utf8") : 0;

              const existing = vscdbSummaries.get(id);
              if (existing) {
                if (isArchived) {
                  existing.timeArchived =
                    headerArchivedAt ??
                    existing.timeArchived ??
                    Math.max(existing.timeCreated, existing.timeUpdated);
                }
                if (!existing.directory) {
                  const fallbackDir =
                    extractWorkspaceIdentifierPath(parsed?.workspaceIdentifier) ??
                    (wsId ? workspaceInfo.folderByWorkspaceId.get(wsId) ?? null : null) ??
                    wsMeta?.folder ??
                    null;
                  if (fallbackDir) {
                    existing.directory = fallbackDir;
                    existing.projectId = fallbackDir;
                  }
                }
                if (!existing.isSubagent && Number(row.isSubagent ?? 0) === 1) {
                  existing.isSubagent = true;
                  existing.threadKind = "subagent";
                }
                if (
                  !existing.agentNickname &&
                  typeof row.subagentTypeName === "string" &&
                  row.subagentTypeName.trim()
                ) {
                  existing.agentNickname = row.subagentTypeName.trim();
                }
                if (headerBytes > 0) {
                  existing.bytes.session += headerBytes;
                  existing.bytes.total += headerBytes;
                }
                continue;
              }

              vscdbIds.add(id);
              const sz = perCid.get(id);
              const bubbleCount = sz?.bubbleCount ?? 0;
              const compTranscripts = companions.transcriptsById.get(id) ?? [];
              const name =
                typeof parsed?.name === "string" && parsed.name.trim()
                  ? parsed.name.trim()
                  : null;
              const isEmptyDraft =
                !name &&
                bubbleCount === 0 &&
                compTranscripts.length === 0 &&
                (parsed?.isDraft === true || !parsed?.subtitle);
              if (isEmptyDraft) {
                emptyDraftCount += 1;
              }

              const subInfo =
                parsed?.subagentInfo && typeof parsed.subagentInfo === "object"
                  ? (parsed.subagentInfo as Record<string, unknown>)
                  : null;
              const parentId =
                (typeof subInfo?.parentComposerId === "string" &&
                subInfo.parentComposerId
                  ? subInfo.parentComposerId
                  : null) ??
                (typeof parsed?.parentComposerId === "string" &&
                parsed.parentComposerId
                  ? parsed.parentComposerId
                  : null);
              const subagentType =
                (typeof row.subagentTypeName === "string" &&
                row.subagentTypeName.trim()
                  ? row.subagentTypeName.trim()
                  : null) ??
                (typeof subInfo?.subagentTypeName === "string" &&
                subInfo.subagentTypeName.trim()
                  ? subInfo.subagentTypeName.trim()
                  : null);
              const isSubagent =
                Number(row.isSubagent ?? 0) === 1 ||
                Boolean(parentId) ||
                Boolean(subagentType) ||
                parsed?.isSubagent === true;

              const modelConfig =
                parsed?.modelConfig && typeof parsed.modelConfig === "object"
                  ? (parsed.modelConfig as Record<string, unknown>)
                  : null;
              const model =
                typeof modelConfig?.modelName === "string"
                  ? modelConfig.modelName
                  : null;

              const cwd =
                extractWorkspaceIdentifierPath(parsed?.workspaceIdentifier) ??
                (wsId
                  ? workspaceInfo.folderByWorkspaceId.get(wsId) ?? null
                  : null) ??
                wsMeta?.folder ??
                projectById.get(id) ??
                compTranscripts.find((t) => t.decodedProject)?.decodedProject ??
                null;

              const createdAt =
                resolvePositiveEpochMs(row.createdAt) ??
                resolvePositiveEpochMs(parsed?.createdAt) ??
                0;
              const updatedAt = Math.max(
                createdAt,
                resolvePositiveEpochMs(row.lastUpdatedAt) ??
                  resolvePositiveEpochMs(parsed?.lastUpdatedAt) ??
                  createdAt
              );
              const ownTranscriptBytes = grokIds.has(id)
                ? 0
                : compTranscripts.reduce((acc, t) => acc + t.bytes, 0);
              const sessionBytes = (sz?.composerBytes ?? 0) + (headerBytes || 256);
              const dbTotal =
                sessionBytes +
                (sz?.bubbleBytes ?? 0) +
                (sz?.checkpointBytes ?? 0) +
                (sz?.diffBytes ?? 0) +
                (sz?.otherBytes ?? 0);

              const summary: SessionSummary = {
                key: makeSessionKey("cursor-vscdb", id),
                id,
                agent: "cursor",
                source: "cursor-vscdb",
                title: cleanTitle(
                  name,
                  isEmptyDraft
                    ? `Empty Cursor draft (${id.slice(0, 8)})`
                    : `Cursor Composer ${id.slice(0, 8)}`
                ),
                slug: null,
                projectId: cwd,
                directory: cwd,
                parentId,
                parentKey: parentId
                  ? makeSessionKey("cursor-vscdb", parentId)
                  : null,
                childKeys: [],
                isSubagent,
                threadKind: isSubagent ? "subagent" : "user",
                agentNickname: subagentType,
                originator:
                  typeof parsed?.unifiedMode === "string"
                    ? parsed.unifiedMode
                    : "composer",
                version: null,
                model,
                timeCreated: createdAt,
                timeUpdated: updatedAt,
                timeArchived: isArchived
                  ? headerArchivedAt ?? Math.max(createdAt, updatedAt)
                  : null,
                messageCount: bubbleCount,
                partCount: bubbleCount,
                eventCount: 0,
                subagentFileCount: compTranscripts.reduce(
                  (acc, t) => acc + t.subagentCount,
                  0
                ),
                hasDiff:
                  (sz?.diffBytes ?? 0) > 0 || (sz?.checkpointBytes ?? 0) > 0,
                bytes: {
                  session: sessionBytes,
                  messages: sz?.bubbleBytes ?? 0,
                  parts: ownTranscriptBytes + (sz?.otherBytes ?? 0),
                  events: 0,
                  diffs: (sz?.diffBytes ?? 0) + (sz?.checkpointBytes ?? 0),
                  total: dbTotal + ownTranscriptBytes,
                },
                cost: null,
                tokensInput: null,
                tokensOutput: null,
                tokensReasoning: null,
                duplicateInSources: [],
                isMigratedLegacy: false,
              };

              sessions.push(summary);
              vscdbSummaries.set(id, summary);
            }
          }
        }

        for (const s of vscdbSummaries.values()) {
          if (s.parentId) {
            const p = vscdbSummaries.get(s.parentId);
            if (p) p.childKeys.push(s.key);
          }
        }
      } finally {
        db.close();
      }
    } catch {
      // ignore corrupted/locked DB
    }
  }

  // ---- 3. Cursor CLI (~/.cursor/chats/<wsHash>/<uuid>/store.db) ----
  if (cliExists) {
    for (const wsEntry of safeReadDir(cliChatsRoot)) {
      if (!wsEntry.isDirectory()) continue;
      const wsDir = path.join(cliChatsRoot, wsEntry.name);
      for (const chatEntry of safeReadDir(wsDir)) {
        if (!chatEntry.isDirectory()) continue;
        const id = chatEntry.name;
        if (!isSafeSessionId(id)) continue;
        const chatDir = path.join(wsDir, id);
        const storeDbPath = path.join(chatDir, "store.db");
        if (!fs.existsSync(storeDbPath)) continue;

        const dirBytes = getDirectoryBytes(chatDir);
        cliChatsBytes += dirBytes;
        cliIds.add(id);

        const metaFile = path.join(chatDir, "meta.json");
        const metaJson = fs.existsSync(metaFile)
          ? safeJsonParse<Record<string, unknown>>(
              fs.readFileSync(metaFile, "utf8")
            )
          : null;
        const st = safeStat(storeDbPath);

        let storeName: string | null = null;
        let storeCreated: number | null = null;
        let blobCount = 0;
        try {
          const sdb = await openSqlite(storeDbPath, { readonly: true });
          try {
            const tables = listTables(sdb);
            if (tables.has("meta")) {
              const mRow = sdb.get<{ value: string }>(
                `SELECT value FROM meta WHERE key = '0'`
              );
              if (mRow?.value) {
                const decoded = /^[0-9a-f]+$/i.test(mRow.value.trim())
                  ? Buffer.from(mRow.value.trim(), "hex").toString("utf8")
                  : mRow.value;
                const parsedMeta = safeJsonParse<Record<string, unknown>>(decoded);
                if (typeof parsedMeta?.name === "string") {
                  storeName = parsedMeta.name;
                }
                if (typeof parsedMeta?.createdAt === "number") {
                  storeCreated = parsedMeta.createdAt;
                }
              }
            }
            if (tables.has("blobs")) {
              blobCount = Number(
                sdb.get<{ c: number }>(`SELECT COUNT(*) AS c FROM blobs`)?.c ?? 0
              );
            }
          } finally {
            sdb.close();
          }
        } catch {
          // ignore
        }

        const compTranscripts = companions.transcriptsById.get(id) ?? [];
        const cwd =
          (typeof metaJson?.cwd === "string" && metaJson.cwd.trim()
            ? metaJson.cwd.trim()
            : null) ??
          compTranscripts.find((t) => t.decodedProject)?.decodedProject ??
          null;

        const createdAt =
          (typeof metaJson?.createdAtMs === "number"
            ? metaJson.createdAtMs
            : storeCreated) ?? Math.round(st?.birthtimeMs ?? st?.mtimeMs ?? 0);
        const updatedAt =
          typeof metaJson?.updatedAtMs === "number"
            ? metaJson.updatedAtMs
            : Math.round(st?.mtimeMs ?? createdAt);

        const transcriptBytes =
          grokIds.has(id) || vscdbIds.has(id)
            ? 0
            : compTranscripts.reduce((acc, t) => acc + t.bytes, 0);

        sessions.push({
          key: makeSessionKey("cursor-cli", id),
          id,
          agent: "cursor",
          source: "cursor-cli",
          title: cleanTitle(storeName, `Cursor CLI ${id.slice(0, 8)}`),
          slug: null,
          projectId: cwd,
          directory: cwd,
          parentId: null,
          parentKey: null,
          childKeys: [],
          isSubagent: false,
          threadKind: "user",
          originator: "cursor-cli",
          version: null,
          model: null,
          timeCreated: createdAt,
          timeUpdated: Math.max(createdAt, updatedAt),
          timeArchived: null,
          messageCount: blobCount,
          partCount: blobCount,
          eventCount: 0,
          subagentFileCount: compTranscripts.reduce(
            (s, t) => s + t.subagentCount,
            0
          ),
          hasDiff: false,
          bytes: {
            session: dirBytes,
            messages: dirBytes,
            parts: transcriptBytes,
            events: 0,
            diffs: 0,
            total: dirBytes + transcriptBytes,
          },
          cost: null,
          tokensInput: null,
          tokensOutput: null,
          tokensReasoning: null,
          duplicateInSources: [],
          isMigratedLegacy: false,
        });
      }
    }
  }

  // ---- 4. Cross-source duplicate & Grok migration detection ----
  const byIdAcrossSources = new Map<string, SessionSummary[]>();
  for (const s of sessions) {
    const list = byIdAcrossSources.get(s.id) ?? [];
    list.push(s);
    byIdAcrossSources.set(s.id, list);
  }
  let migratedDuplicateCount = 0;
  for (const group of byIdAcrossSources.values()) {
    if (group.length > 1) {
      for (const s of group) {
        s.duplicateInSources = group
          .filter((o) => o.source !== s.source)
          .map((o) => o.source);
      }
    }
    const hasGrok = group.some((s) => s.source === "cursor-grok");
    for (const s of group) {
      if (
        s.source === "cursor-vscdb" &&
        (hasGrok || migratedLedgerIds.has(s.id))
      ) {
        s.isMigratedLegacy = true;
        migratedDuplicateCount += 1;
      }
    }
  }

  // ---- 5. Count orphaned companion transcripts / AgentStores & aux caches ----
  const allLiveIds = new Set<string>([...grokIds, ...vscdbIds, ...cliIds]);
  let orphanedTranscriptCount = 0;
  let orphanedTranscriptBytes = 0;
  for (const [cid, list] of companions.transcriptsById.entries()) {
    if (!allLiveIds.has(cid)) {
      orphanedTranscriptCount += list.length;
      orphanedTranscriptBytes += list.reduce((acc, t) => acc + t.bytes, 0);
    }
  }
  for (const [cid, info] of companions.agentStoresById.entries()) {
    if (!allLiveIds.has(cid) && UUID_RE.test(cid)) {
      orphanedTranscriptCount += 1;
      orphanedTranscriptBytes += info.bytes;
    }
  }

  const grokLogs = resolvedGrok
    ? getFileSizeSafe(path.join(resolvedGrok, "agent-host-daemon", "daemon.log"))
    : 0;
  const cursorLogs = resolvedApp
    ? getDirectoryBytesCached(path.join(resolvedApp, "logs"), 60_000) +
      getDirectoryBytesCached(path.join(resolvedApp, "molten", "logs"), 60_000)
    : 0;
  const moltenMediaCache = resolvedApp
    ? getDirectoryBytesCached(
        path.join(resolvedApp, "molten", "media-cache"),
        60_000
      )
    : 0;

  const subagentCount = sessions.filter((s) => s.isSubagent).length;
  const archivedCount = sessions.filter((s) => s.timeArchived !== null).length;

  const overview: CursorOverview = {
    cursorDir: resolvedCursor,
    cursorAppDir: resolvedApp,
    grokDir: resolvedGrok,
    exists: true,
    grokExists,
    vscdbExists,
    cliExists,
    sessionCount: sessions.length,
    grokSessionCount: grokIds.size,
    vscdbSessionCount: vscdbIds.size,
    cliSessionCount: cliIds.size,
    subagentCount,
    archivedCount,
    migratedDuplicateCount,
    emptyDraftCount,
    grokSessionsBytes,
    vscdbBytes,
    vscdbFreelistBytes,
    cliChatsBytes,
    transcriptsBytes: companions.totalTranscriptsBytes,
    agentStoresBytes: companions.totalAgentStoresBytes,
    auxCacheBytes: {
      grokLogs,
      cursorLogs,
      moltenMediaCache,
      total: grokLogs + cursorLogs + moltenMediaCache,
    },
    orphanedTranscriptCount,
    orphanedTranscriptBytes,
    runningProcesses,
    backups: listAllCursorBackups(dirs),
  };

  return { overview, sessions };
}

function parseJsonlTranscript(filePath: string): {
  messages: PeekMessage[];
  truncated: boolean;
  breakdown: EventTypeBreakdown[];
} {
  const messages: PeekMessage[] = [];
  const stats = new Map<string, { count: number; bytes: number }>();
  let total = 0;

  try {
    const raw = fs.readFileSync(filePath, "utf8");
    let seq = 0;
    for (const rawLine of raw.split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      const rec = safeJsonParse<Record<string, unknown>>(line);
      if (!rec) continue;

      const role = typeof rec.role === "string" ? rec.role : "assistant";
      const st = stats.get(role) ?? { count: 0, bytes: 0 };
      st.count += 1;
      st.bytes += line.length;
      stats.set(role, st);

      const msg =
        rec.message && typeof rec.message === "object"
          ? (rec.message as Record<string, unknown>)
          : rec;
      const content = msg.content;
      const parts: PeekPart[] = [];

      if (typeof content === "string" && content.trim()) {
        parts.push({
          id: `jl-${seq + 1}:0`,
          type: "text",
          text: content.replace(/<\/?user_query>/gi, "").trim(),
          raw: rec,
        });
      } else if (Array.isArray(content)) {
        content.forEach((blk, idx) => {
          if (!blk || typeof blk !== "object") return;
          const b = blk as Record<string, unknown>;
          const bType = String(b.type ?? "text");
          if (bType === "thinking" || bType === "reasoning") {
            const t =
              typeof b.thinking === "string"
                ? b.thinking
                : typeof b.text === "string"
                ? b.text
                : "";
            if (t.trim()) {
              parts.push({
                id: `jl-${seq + 1}:${idx}`,
                type: "reasoning",
                text: t,
                raw: b,
              });
            }
          } else if (bType === "tool_use") {
            parts.push({
              id: `jl-${seq + 1}:${idx}`,
              type: "tool",
              toolName: typeof b.name === "string" ? b.name : "tool",
              toolStatus: "called",
              toolInput: b.input,
              raw: b,
            });
          } else if (bType === "tool_result") {
            const out =
              typeof b.content === "string"
                ? b.content
                : JSON.stringify(b.content ?? "");
            parts.push({
              id: `jl-${seq + 1}:${idx}`,
              type: "tool",
              toolName: "tool_result",
              toolStatus: b.is_error ? "error" : "completed",
              toolOutput: out.slice(0, 12000),
              raw: b,
            });
          } else if (typeof b.text === "string" && b.text.trim()) {
            const clean = b.text
              .replace(/<timestamp>[\s\S]*?<\/timestamp>/gi, "")
              .replace(/<\/?user_query>/gi, "")
              .trim();
            if (clean) {
              parts.push({
                id: `jl-${seq + 1}:${idx}`,
                type: "text",
                text: clean,
                raw: b,
              });
            }
          }
        });
      }

      if (parts.length > 0) {
        seq += 1;
        total += 1;
        messages.push({
          id: `jl-${seq}`,
          role,
          seq,
          timeCreated: null,
          model: null,
          parts,
          raw: rec,
        });
        if (messages.length > MAX_PEEK_MESSAGES) messages.shift();
      }
    }
  } catch {
    // ignore
  }

  return {
    messages,
    truncated: total > MAX_PEEK_MESSAGES,
    breakdown: Array.from(stats.entries())
      .map(([type, s]) => ({ type, count: s.count, bytes: s.bytes }))
      .sort((a, b) => b.bytes - a.bytes),
  };
}

function parseJsonBlobRows(
  rows: Array<{ value: unknown }>
): { messages: PeekMessage[]; truncated: boolean } {
  const messages: PeekMessage[] = [];
  let seq = 0;
  let total = 0;

  for (const r of rows) {
    const str = readBufferAsUtf8(r.value);
    if (!str.startsWith("{")) continue;
    const obj = safeJsonParse<Record<string, unknown>>(str);
    if (!obj || typeof obj.role !== "string") continue;
    if (obj.role === "system") continue;

    const parts: PeekPart[] = [];
    if (typeof obj.content === "string" && obj.content.trim()) {
      parts.push({
        id: `bl-${seq + 1}:0`,
        type: "text",
        text: obj.content.slice(0, 12000),
        raw: obj,
      });
    } else if (Array.isArray(obj.content)) {
      obj.content.forEach((blk, idx) => {
        if (!blk || typeof blk !== "object") return;
        const b = blk as Record<string, unknown>;
        const bt = String(b.type ?? "");
        if ((bt === "reasoning" || bt === "thinking") && typeof b.text === "string") {
          parts.push({
            id: `bl-${seq + 1}:${idx}`,
            type: "reasoning",
            text: b.text.slice(0, 12000),
            raw: b,
          });
        } else if (bt === "tool-call" || bt === "tool_use") {
          parts.push({
            id: `bl-${seq + 1}:${idx}`,
            type: "tool",
            toolName:
              typeof b.toolName === "string"
                ? b.toolName
                : typeof b.name === "string"
                ? b.name
                : "tool",
            toolStatus: "called",
            toolInput: b.args ?? b.input,
            raw: b,
          });
        } else if (bt === "tool-result" || bt === "tool_result") {
          const out =
            typeof b.result === "string"
              ? b.result
              : typeof b.content === "string"
              ? b.content
              : JSON.stringify(b.result ?? b.content ?? "");
          parts.push({
            id: `bl-${seq + 1}:${idx}`,
            type: "tool",
            toolName:
              typeof b.toolName === "string" ? b.toolName : "tool_result",
            toolStatus: "completed",
            toolOutput: out.slice(0, 12000),
            raw: b,
          });
        } else if (typeof b.text === "string" && b.text.trim()) {
          parts.push({
            id: `bl-${seq + 1}:${idx}`,
            type: "text",
            text: b.text.slice(0, 12000),
            raw: b,
          });
        }
      });
    }

    if (parts.length > 0) {
      seq += 1;
      total += 1;
      messages.push({
        id: `bl-${seq}`,
        role: obj.role,
        seq,
        timeCreated: null,
        model: null,
        parts,
        raw: obj,
      });
      if (messages.length > MAX_PEEK_MESSAGES) messages.shift();
    }
  }

  return { messages, truncated: total > MAX_PEEK_MESSAGES };
}

export async function peekCursorSession(
  dirs: CursorDirs,
  source: "cursor-grok" | "cursor-vscdb" | "cursor-cli",
  sessionId: string
): Promise<SessionDetail | null> {
  if (!isSafeSessionId(sessionId)) return null;

  const { sessions } = await scanCursor(dirs);
  const targetKey = makeSessionKey(source, sessionId);
  const summary = sessions.find((s) => s.key === targetKey);
  if (!summary) return null;

  const companions = indexCursorCompanions(dirs);
  const compTranscripts = companions.transcriptsById.get(sessionId) ?? [];
  const storeInfo = companions.agentStoresById.get(sessionId);

  const storagePaths: string[] = [];
  let messages: PeekMessage[] = [];
  let messagesTruncated = false;
  const diffs: PeekDiffEntry[] = [];
  let eventBreakdown: EventTypeBreakdown[] = [];
  const sampleEvents: SampleEventEntry[] = [];
  let rawSession: unknown = { id: sessionId, source };

  if (source === "cursor-vscdb") {
    const vscdbPath = path.join(
      path.resolve(dirs.cursorAppDir),
      "User",
      "globalStorage",
      "state.vscdb"
    );
    storagePaths.push(vscdbPath);
    if (fs.existsSync(vscdbPath)) {
      const db = await openSqlite(vscdbPath, { readonly: true });
      try {
        const tables = listTables(db);
        let comp: Record<string, unknown> | null = null;

        if (tables.has("cursorDiskKV")) {
          const compRow = db.get<{ value: unknown }>(
            `SELECT value FROM cursorDiskKV WHERE key = ?`,
            `composerData:${sessionId}`
          );
          comp = compRow
            ? safeJsonParse<Record<string, unknown>>(
                readBufferAsUtf8(compRow.value)
              )
            : null;
          if (comp) rawSession = comp;
        }

        if (tables.has("composerHeaders")) {
          const hCols = getTableColumns(db, "composerHeaders");
          if (hCols.has("composerId")) {
            const hdrRow = db.get<Record<string, unknown>>(
              `SELECT * FROM composerHeaders WHERE composerId = ?`,
              sessionId
            );
            if (hdrRow && !comp) {
              const parsedHdr = hdrRow.value
                ? safeJsonParse<Record<string, unknown>>(
                    readBufferAsUtf8(hdrRow.value)
                  )
                : null;
              rawSession = parsedHdr ?? hdrRow;
            }
          }
        }

        const bubbleRows = tables.has("cursorDiskKV")
          ? db.all<{ key: string; value: unknown }>(
              `SELECT key, value FROM cursorDiskKV WHERE key LIKE ?`,
              `bubbleId:${sessionId}:%`
            )
          : [];
        const bubbleById = new Map<string, Record<string, unknown>>();
        for (const br of bubbleRows) {
          const bid = br.key.slice(`bubbleId:${sessionId}:`.length);
          const parsed = safeJsonParse<Record<string, unknown>>(
            readBufferAsUtf8(br.value)
          );
          if (parsed) bubbleById.set(bid, parsed);
        }

        const headers = Array.isArray(comp?.fullConversationHeadersOnly)
          ? (comp.fullConversationHeadersOnly as Array<Record<string, unknown>>)
          : [];
        const orderedIds =
          headers.length > 0
            ? headers
                .map((h) => (typeof h?.bubbleId === "string" ? h.bubbleId : ""))
                .filter(Boolean)
            : Array.from(bubbleById.keys());

        const typeStats = new Map<string, { count: number; bytes: number }>();
        let seq = 0;
        let totalMsgs = 0;

        for (const bid of orderedIds) {
          const b = bubbleById.get(bid);
          if (!b) continue;
          const role = b.type === 1 ? "user" : "assistant";
          const parts: PeekPart[] = [];

          const thinking =
            b.thinking && typeof b.thinking === "object"
              ? (b.thinking as Record<string, unknown>)
              : null;
          if (typeof thinking?.text === "string" && thinking.text.trim()) {
            parts.push({
              id: `${bid}:think`,
              type: "reasoning",
              text: thinking.text,
              raw: thinking,
            });
          }

          if (typeof b.text === "string" && b.text.trim()) {
            parts.push({
              id: `${bid}:text`,
              type: "text",
              text: b.text,
              raw: { text: b.text },
            });
          }

          const tfd =
            b.toolFormerData && typeof b.toolFormerData === "object"
              ? (b.toolFormerData as Record<string, unknown>)
              : null;
          if (tfd && typeof tfd.name === "string") {
            const rawParams =
              typeof tfd.params === "string"
                ? safeJsonParse(tfd.params) ?? tfd.params
                : tfd.params;
            const rawResult =
              typeof tfd.result === "string"
                ? tfd.result
                : tfd.result !== undefined
                ? JSON.stringify(tfd.result)
                : undefined;
            parts.push({
              id: `${bid}:tool`,
              type: "tool",
              toolName: tfd.name,
              toolStatus:
                typeof tfd.status === "string" ? tfd.status : "completed",
              toolInput: rawParams,
              toolOutput: rawResult?.slice(0, 12000),
              raw: tfd,
            });
            const s = typeStats.get(`tool:${tfd.name}`) ?? { count: 0, bytes: 0 };
            s.count += 1;
            s.bytes += (rawResult?.length ?? 0) + 100;
            typeStats.set(`tool:${tfd.name}`, s);
          } else {
            const s = typeStats.get(role) ?? { count: 0, bytes: 0 };
            s.count += 1;
            s.bytes += typeof b.text === "string" ? b.text.length : 0;
            typeStats.set(role, s);
          }

          if (parts.length > 0) {
            seq += 1;
            totalMsgs += 1;
            const ts =
              typeof b.createdAt === "string"
                ? Date.parse(b.createdAt) || null
                : typeof b.createdAt === "number"
                ? b.createdAt
                : null;
            messages.push({
              id: bid,
              role,
              seq,
              timeCreated: ts,
              model: summary.model,
              parts,
              raw: b,
            });
            if (messages.length > MAX_PEEK_MESSAGES) messages.shift();
          }
        }

        messagesTruncated = totalMsgs > MAX_PEEK_MESSAGES;
        eventBreakdown = Array.from(typeStats.entries())
          .map(([type, s]) => ({ type, count: s.count, bytes: s.bytes }))
          .sort((a, b) => b.bytes - a.bytes);
      } finally {
        db.close();
      }
    }

    if (messages.length === 0) {
      const jsonl = compTranscripts.find((t) => t.jsonlPath)?.jsonlPath;
      if (jsonl) {
        const parsed = parseJsonlTranscript(jsonl);
        messages = parsed.messages;
        messagesTruncated = parsed.truncated;
        eventBreakdown = parsed.breakdown;
      }
    }
  } else if (source === "cursor-grok") {
    const sessDir = path.join(
      path.resolve(dirs.grokDir),
      "agent-host-daemon",
      "sessions",
      sessionId
    );
    const dbPath = path.join(sessDir, "session.sqlite");
    const metaPath = path.join(sessDir, "meta.json");
    if (fs.existsSync(dbPath)) storagePaths.push(dbPath);
    if (fs.existsSync(metaPath)) {
      storagePaths.push(metaPath);
      rawSession = safeJsonParse(fs.readFileSync(metaPath, "utf8")) ?? rawSession;
    }

    // Prefer companion JSONL transcript when present; otherwise read JSON blobs from session.sqlite
    const jsonl = compTranscripts.find((t) => t.jsonlPath)?.jsonlPath;
    if (jsonl) {
      const parsed = parseJsonlTranscript(jsonl);
      messages = parsed.messages;
      messagesTruncated = parsed.truncated;
      eventBreakdown = parsed.breakdown;
    } else if (fs.existsSync(dbPath)) {
      const db = await openSqlite(dbPath, { readonly: true });
      try {
        const tables = listTables(db);
        if (tables.has("cursorDiskKV")) {
          const rows = db.all<{ value: unknown }>(
            `SELECT value FROM cursorDiskKV WHERE key LIKE 'agentKv:blob:%' LIMIT 500`
          );
          const parsed = parseJsonBlobRows(rows);
          messages = parsed.messages;
          messagesTruncated = parsed.truncated;
        }
      } finally {
        db.close();
      }
    }
  } else if (source === "cursor-cli") {
    const cliChatsRoot = path.join(path.resolve(dirs.cursorDir), "chats");
    let storeDbPath: string | null = null;
    for (const wsEntry of safeReadDir(cliChatsRoot)) {
      if (!wsEntry.isDirectory()) continue;
      const cand = path.join(cliChatsRoot, wsEntry.name, sessionId, "store.db");
      if (fs.existsSync(cand)) {
        storeDbPath = cand;
        break;
      }
    }
    if (storeDbPath) storagePaths.push(storeDbPath);

    const jsonl = compTranscripts.find((t) => t.jsonlPath)?.jsonlPath;
    if (jsonl) {
      const parsed = parseJsonlTranscript(jsonl);
      messages = parsed.messages;
      messagesTruncated = parsed.truncated;
      eventBreakdown = parsed.breakdown;
    } else if (storeDbPath) {
      const db = await openSqlite(storeDbPath, { readonly: true });
      try {
        const tables = listTables(db);
        if (tables.has("blobs")) {
          const rows = db.all<{ data: unknown }>(
            `SELECT data FROM blobs LIMIT 500`
          );
          const parsed = parseJsonBlobRows(
            rows.map((r) => ({ value: r.data }))
          );
          messages = parsed.messages;
          messagesTruncated = parsed.truncated;
        }
      } finally {
        db.close();
      }
    }
  }

  for (const t of compTranscripts) {
    storagePaths.push(t.dirPath);
    sampleEvents.push({
      seq: null,
      type: `agent-transcripts/${t.encodedProject}`,
      timeCreated: null,
      preview: `${(t.bytes / 1024).toFixed(1)} KB${
        t.subagentCount > 0 ? ` (${t.subagentCount} subagent files)` : ""
      }`,
    });
  }
  if (storeInfo) {
    storagePaths.push(...storeInfo.paths);
    sampleEvents.push({
      seq: null,
      type: "cursor_agent_stores/",
      timeCreated: null,
      preview: `${(storeInfo.bytes / 1024).toFixed(1)} KB store state`,
    });
  }

  if (messages.length > 0 && summary.messageCount === 0) {
    summary.messageCount = messages.length;
  }

  return {
    summary,
    messages,
    messagesTruncated,
    diffs,
    eventBreakdown,
    sampleEvents,
    storagePaths,
    rawSession,
  };
}

function copyIntoBackup(
  src: string,
  rootBase: string,
  subdir: string,
  backupDir: string | null
): void {
  if (!backupDir || !fs.existsSync(src)) return;
  const rel = path.relative(rootBase, src);
  const dest = path.join(backupDir, subdir, rel);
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

export async function deleteCursorSessions(
  dirs: CursorDirs,
  bySource: {
    grokIds: string[];
    vscdbIds: string[];
    cliIds: string[];
  },
  opts: {
    includeChildren?: boolean;
    createBackup?: boolean;
    vacuumAfter?: boolean;
    forceWhileRunning?: boolean;
  } = {}
): Promise<{
  deletedKeys: string[];
  deletedBySource: {
    "cursor-grok": number;
    "cursor-vscdb": number;
    "cursor-cli": number;
  };
  filesRemoved: number;
  rowsRemoved: number;
  bytesFreed: number;
  backupPath: string | null;
  vacuumRan: boolean;
  warnings: string[];
}> {
  const resolvedCursor = resolveOptDir(dirs.cursorDir);
  const resolvedApp = resolveOptDir(dirs.cursorAppDir);
  const resolvedGrok = resolveOptDir(dirs.grokDir);
  const warnings: string[] = [];

  const filterSafe = (ids: string[]) =>
    ids.filter((id) => {
      if (isSafeSessionId(id) && id !== "empty-state-draft") return true;
      warnings.push(`Skipped invalid Cursor/Grok session ID: ${id}`);
      return false;
    });

  const grokSet = new Set(filterSafe(bySource.grokIds));
  const vscdbSet = new Set(filterSafe(bySource.vscdbIds));
  const cliSet = new Set(filterSafe(bySource.cliIds));

  if (grokSet.size === 0 && vscdbSet.size === 0 && cliSet.size === 0) {
    return {
      deletedKeys: [],
      deletedBySource: { "cursor-grok": 0, "cursor-vscdb": 0, "cursor-cli": 0 },
      filesRemoved: 0,
      rowsRemoved: 0,
      bytesFreed: 0,
      backupPath: null,
      vacuumRan: false,
      warnings,
    };
  }

  const running = detectRunningCursor(resolvedGrok);
  if (running.length > 0 && !opts.forceWhileRunning) {
    throw new Error(
      `Cursor / Grok Build appears to be running (PID ${running
        .map((p) => p.pid)
        .join(", ")}). Close Cursor / Grok Build before modifying session databases, or enable force override.`
    );
  }

  // Optionally expand child subagents within the same storage backend
  if (opts.includeChildren && (grokSet.size > 0 || vscdbSet.size > 0)) {
    const { sessions } = await scanCursor(dirs);
    const expand = (
      source: "cursor-grok" | "cursor-vscdb",
      targetSet: Set<string>
    ) => {
      const childrenByParent = new Map<string, string[]>();
      for (const s of sessions) {
        if (s.source === source && s.parentId) {
          const list = childrenByParent.get(s.parentId) ?? [];
          list.push(s.id);
          childrenByParent.set(s.parentId, list);
        }
      }
      const q = [...targetSet];
      while (q.length > 0) {
        const cur = q.pop()!;
        for (const c of childrenByParent.get(cur) ?? []) {
          if (!targetSet.has(c)) {
            targetSet.add(c);
            q.push(c);
          }
        }
      }
    };
    if (grokSet.size > 0) expand("cursor-grok", grokSet);
    if (vscdbSet.size > 0) expand("cursor-vscdb", vscdbSet);
  }

  const backupRoot = resolveCursorBackupRoot(dirs);
  const backupPath =
    opts.createBackup !== false
      ? createBackupDir(backupRoot, "cursor-delete")
      : null;

  const deletedKeys: string[] = [];
  const deletedBySource = {
    "cursor-grok": 0,
    "cursor-vscdb": 0,
    "cursor-cli": 0,
  };
  let filesRemoved = 0;
  let rowsRemoved = 0;
  let bytesFreed = 0;
  let vacuumRan = false;
  const touchedIds = new Set<string>();

  // ---- 1. Delete Grok Build sessions (~/.grok/agent-host-daemon/sessions/<id>) ----
  if (grokSet.size > 0 && resolvedGrok) {
    const grokSessionsRoot = path.join(
      resolvedGrok,
      "agent-host-daemon",
      "sessions"
    );
    const dataDbPath = path.join(
      resolvedGrok,
      "agent-host-daemon",
      "data.sqlite"
    );
    const deletedGrokIds: string[] = [];

    for (const id of grokSet) {
      const sessDir = path.join(grokSessionsRoot, id);
      if (isWithinDir(sessDir, grokSessionsRoot) && fs.existsSync(sessDir)) {
        const sz = getDirectoryBytes(sessDir);
        copyIntoBackup(sessDir, resolvedGrok, "grok", backupPath);
        fs.rmSync(sessDir, { recursive: true, force: true });
        filesRemoved += 1;
        bytesFreed += sz;
        deletedGrokIds.push(id);
        deletedBySource["cursor-grok"] += 1;
        deletedKeys.push(makeSessionKey("cursor-grok", id));
        touchedIds.add(id);
      }
      const grokStoreDir = path.join(
        resolvedGrok,
        "agent-host-daemon",
        "cursor_agent_stores",
        id
      );
      if (
        isWithinDir(grokStoreDir, resolvedGrok) &&
        fs.existsSync(grokStoreDir)
      ) {
        const sz = getDirectoryBytes(grokStoreDir);
        copyIntoBackup(grokStoreDir, resolvedGrok, "grok", backupPath);
        fs.rmSync(grokStoreDir, { recursive: true, force: true });
        filesRemoved += 1;
        bytesFreed += sz;
      }
    }

    if (deletedGrokIds.length > 0 && fs.existsSync(dataDbPath)) {
      if (backupPath) await backupSqliteDb(dataDbPath, backupPath);
      const db = await openSqlite(dataDbPath, { readonly: false });
      try {
        if (listTables(db).has("ItemTable")) {
          db.exec("BEGIN IMMEDIATE;");
          try {
            for (const id of deletedGrokIds) {
              rowsRemoved += db.run(
                `DELETE FROM ItemTable WHERE key = ? OR key LIKE ?`,
                `agentHostDaemon:execConfig:${id}`,
                `agentHostDaemon:subagentChild:${id}:%`
              ).changes;
            }
            db.exec("COMMIT;");
          } catch (err) {
            db.exec("ROLLBACK;");
            throw err;
          }
        }
      } finally {
        db.close();
      }
    }
  }

  // ---- 2. Delete Cursor IDE composer sessions (state.vscdb + workspaceStorage) ----
  const vscdbPath = resolvedApp
    ? path.join(resolvedApp, "User", "globalStorage", "state.vscdb")
    : "";
  if (vscdbSet.size > 0 && vscdbPath && fs.existsSync(vscdbPath)) {
    const dbBefore =
      getFileSizeSafe(vscdbPath) +
      getFileSizeSafe(`${vscdbPath}-wal`) +
      getFileSizeSafe(`${vscdbPath}-shm`);
    if (backupPath) await backupSqliteDb(vscdbPath, backupPath);

    const deletedVscdbIds: string[] = [];
    const db = await openSqlite(vscdbPath, { readonly: false });
    try {
      const tables = listTables(db);
      const hasDiskKv = tables.has("cursorDiskKV");
      const hasHeaders =
        tables.has("composerHeaders") &&
        getTableColumns(db, "composerHeaders").has("composerId");
      if (hasDiskKv || hasHeaders) {
        db.exec("BEGIN IMMEDIATE;");
        try {
          for (const id of vscdbSet) {
            const inDiskKv = hasDiskKv
              ? Boolean(
                  db.get<{ k: string }>(
                    `SELECT key AS k FROM cursorDiskKV WHERE key = ?`,
                    `composerData:${id}`
                  )
                )
              : false;
            const inHeaders = hasHeaders
              ? Boolean(
                  db.get<{ k: string }>(
                    `SELECT composerId AS k FROM composerHeaders WHERE composerId = ?`,
                    id
                  )
                )
              : false;
            if (!inDiskKv && !inHeaders) continue;

            if (hasDiskKv) {
              const r1 = db.run(
                `DELETE FROM cursorDiskKV
                 WHERE key = ?
                    OR key LIKE ?
                    OR key LIKE ?
                    OR key LIKE ?
                    OR key LIKE ?
                    OR key LIKE ?`,
                `composerData:${id}`,
                `bubbleId:${id}:%`,
                `checkpointId:${id}:%`,
                `messageRequestContext:${id}:%`,
                `codeBlockDiff:${id}:%`,
                `codeBlockPartialInlineDiffFates:${id}:%`
              );
              rowsRemoved += r1.changes;
            }
            if (hasHeaders) {
              const r2 = db.run(
                `DELETE FROM composerHeaders WHERE composerId = ?`,
                id
              );
              rowsRemoved += r2.changes;
            }
            deletedVscdbIds.push(id);
            deletedBySource["cursor-vscdb"] += 1;
            deletedKeys.push(makeSessionKey("cursor-vscdb", id));
            touchedIds.add(id);
          }
          db.exec("COMMIT;");
        } catch (err) {
          db.exec("ROLLBACK;");
          throw err;
        }
      }
    } finally {
      db.close();
    }

    if (deletedVscdbIds.length > 0) {
      const removedSet = new Set(deletedVscdbIds);
      // Clean composer.composerData entries in workspaceStorage/*/state.vscdb
      const wsRoot = path.join(resolvedApp, "User", "workspaceStorage");
      for (const entry of safeReadDir(wsRoot)) {
        if (!entry.isDirectory()) continue;
        const wdbPath = path.join(wsRoot, entry.name, "state.vscdb");
        if (!fs.existsSync(wdbPath)) continue;
        try {
          const wdb = await openSqlite(wdbPath, { readonly: false });
          try {
            if (!listTables(wdb).has("ItemTable")) continue;
            const row = wdb.get<{ value: unknown }>(
              `SELECT value FROM ItemTable WHERE key = 'composer.composerData'`
            );
            if (!row) continue;
            const parsed = safeJsonParse<Record<string, unknown>>(
              readBufferAsUtf8(row.value)
            );
            if (!parsed || !Array.isArray(parsed.allComposers)) continue;
            const beforeLen = parsed.allComposers.length;
            parsed.allComposers = parsed.allComposers.filter((c) => {
              const cid =
                c && typeof c === "object"
                  ? String((c as Record<string, unknown>).composerId ?? "")
                  : "";
              return !removedSet.has(cid);
            });
            if ((parsed.allComposers as unknown[]).length !== beforeLen) {
              wdb.run(
                `UPDATE ItemTable SET value = ? WHERE key = 'composer.composerData'`,
                JSON.stringify(parsed)
              );
            }
          } finally {
            wdb.close();
          }
        } catch {
          // ignore
        }
      }

      // Clean conversation-search.db candidate rows if present
      const searchDbPath = path.join(
        resolvedApp,
        "User",
        "globalStorage",
        "conversation-search.db"
      );
      if (fs.existsSync(searchDbPath)) {
        try {
          const sdb = await openSqlite(searchDbPath, { readonly: false });
          try {
            const st = listTables(sdb);
            const ph = deletedVscdbIds.map(() => "?").join(", ");
            if (st.has("conversation_search_candidates")) {
              rowsRemoved += sdb.run(
                `DELETE FROM conversation_search_candidates WHERE id IN (${ph})`,
                ...deletedVscdbIds
              ).changes;
            }
          } finally {
            sdb.close();
          }
        } catch {
          // ignore
        }
      }

      if (opts.vacuumAfter) {
        const vac = await vacuumDatabase(vscdbPath);
        bytesFreed += Math.max(0, dbBefore - vac.bytesAfter);
        vacuumRan = true;
      }
    }
  }

  // ---- 3. Delete Cursor CLI chats (~/.cursor/chats/<wsHash>/<id>) ----
  if (cliSet.size > 0 && resolvedCursor) {
    const cliChatsRoot = path.join(resolvedCursor, "chats");
    for (const wsEntry of safeReadDir(cliChatsRoot)) {
      if (!wsEntry.isDirectory()) continue;
      const wsDir = path.join(cliChatsRoot, wsEntry.name);
      for (const id of cliSet) {
        const chatDir = path.join(wsDir, id);
        if (isWithinDir(chatDir, cliChatsRoot) && fs.existsSync(chatDir)) {
          const sz = getDirectoryBytes(chatDir);
          copyIntoBackup(chatDir, resolvedCursor, "cursor-cli", backupPath);
          fs.rmSync(chatDir, { recursive: true, force: true });
          filesRemoved += 1;
          bytesFreed += sz;
          deletedBySource["cursor-cli"] += 1;
          deletedKeys.push(makeSessionKey("cursor-cli", id));
          touchedIds.add(id);
        }
      }
      if (fs.existsSync(wsDir) && safeReadDir(wsDir).length === 0) {
        try {
          fs.rmdirSync(wsDir);
        } catch {
          // ignore
        }
      }
    }
  }

  // ---- 4. Remove shared companion transcripts/AgentStores ONLY when no live copy remains ----
  if (touchedIds.size > 0) {
    const afterScan = await scanCursor(dirs);
    const remainingIds = new Set(afterScan.sessions.map((s) => s.id));
    const companions = indexCursorCompanions(dirs);

    for (const id of touchedIds) {
      if (remainingIds.has(id)) continue; // Another backend still owns this session!

      for (const t of companions.transcriptsById.get(id) ?? []) {
        const base =
          t.originRoot === "grok" ? resolvedGrok : resolvedCursor;
        const backupSub =
          t.originRoot === "grok" ? "grok-transcripts" : "cursor-transcripts";
        if (base && isWithinDir(t.dirPath, base) && fs.existsSync(t.dirPath)) {
          copyIntoBackup(t.dirPath, base, backupSub, backupPath);
          fs.rmSync(t.dirPath, { recursive: true, force: true });
          filesRemoved += 1;
          bytesFreed += t.bytes;
        }
      }

      const store = companions.agentStoresById.get(id);
      if (store) {
        for (const sp of store.paths) {
          const inApp = Boolean(resolvedApp && isWithinDir(sp, resolvedApp));
          const inGrok = Boolean(resolvedGrok && isWithinDir(sp, resolvedGrok));
          if ((inApp || inGrok) && fs.existsSync(sp)) {
            const base = inApp ? resolvedApp : resolvedGrok;
            const sub = inApp ? "cursor-stores" : "grok-stores";
            const sz = getDirectoryBytes(sp);
            copyIntoBackup(sp, base, sub, backupPath);
            fs.rmSync(sp, { recursive: true, force: true });
            filesRemoved += 1;
            bytesFreed += sz;
          }
        }
      }
    }
  }

  if (deletedKeys.length === 0) {
    cleanupEmptyBackupDir(backupPath);
  }

  return {
    deletedKeys,
    deletedBySource,
    filesRemoved,
    rowsRemoved,
    bytesFreed,
    backupPath: deletedKeys.length > 0 ? backupPath : null,
    vacuumRan,
    warnings,
  };
}

export async function runCursorMaintenance(
  dirs: CursorDirs,
  req: {
    action: MaintenanceAction;
    createBackup?: boolean;
    forceWhileRunning?: boolean;
  }
): Promise<MaintenanceResult> {
  const resolvedCursor = resolveOptDir(dirs.cursorDir);
  const resolvedApp = resolveOptDir(dirs.cursorAppDir);
  const resolvedGrok = resolveOptDir(dirs.grokDir);

  const needsSqliteLock =
    req.action === "cursor_vacuum_dbs" ||
    req.action === "cursor_purge_empty_drafts";
  if (needsSqliteLock) {
    const running = detectRunningCursor(resolvedGrok || null);
    if (running.length > 0 && !req.forceWhileRunning) {
      throw new Error(
        `Cursor / Grok Build appears to be running (PID ${running
          .map((p) => p.pid)
          .join(", ")}). Close Cursor / Grok Build first, or enable force override.`
      );
    }
  }

  const backupRoot = resolveCursorBackupRoot(dirs);

  if (req.action === "cursor_vacuum_dbs") {
    const dbs = [
      resolvedApp
        ? path.join(resolvedApp, "User", "globalStorage", "state.vscdb")
        : "",
      resolvedApp
        ? path.join(
            resolvedApp,
            "User",
            "globalStorage",
            "conversation-search.db"
          )
        : "",
      resolvedGrok
        ? path.join(resolvedGrok, "agent-host-daemon", "data.sqlite")
        : "",
    ].filter((p) => Boolean(p && fs.existsSync(p)));

    if (dbs.length === 0) {
      return {
        action: req.action,
        message: "No Cursor / Grok Build SQLite databases found to VACUUM.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }

    const backupPath = req.createBackup
      ? createBackupDir(backupRoot, "cursor-vacuum")
      : null;
    let beforeTotal = 0;
    let afterTotal = 0;
    for (const dbp of dbs) {
      if (backupPath) await backupSqliteDb(dbp, backupPath);
      const res = await vacuumDatabase(dbp);
      beforeTotal += res.bytesBefore;
      afterTotal += res.bytesAfter;
    }

    return {
      action: req.action,
      message: `VACUUM completed across ${dbs.length} Cursor / Grok SQLite database${
        dbs.length === 1 ? "" : "s"
      }`,
      bytesBefore: beforeTotal,
      bytesAfter: afterTotal,
      bytesFreed: Math.max(0, beforeTotal - afterTotal),
      itemsRemoved: dbs.length,
      backupPath,
    };
  }

  if (req.action === "cursor_purge_empty_drafts") {
    const vscdbPath = resolvedApp
      ? path.join(resolvedApp, "User", "globalStorage", "state.vscdb")
      : "";
    if (!vscdbPath || !fs.existsSync(vscdbPath)) {
      return {
        action: req.action,
        message: "Cursor state.vscdb not found.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }

    const { sessions } = await scanCursor(dirs);
    const emptyIds = sessions
      .filter(
        (s) =>
          s.source === "cursor-vscdb" &&
          s.messageCount === 0 &&
          s.partCount === 0 &&
          s.title.startsWith("Empty Cursor draft (")
      )
      .map((s) => s.id);

    if (emptyIds.length === 0) {
      return {
        action: req.action,
        message: "No empty Cursor composer drafts found.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }

    const del = await deleteCursorSessions(
      dirs,
      { grokIds: [], vscdbIds: emptyIds, cliIds: [] },
      {
        includeChildren: false,
        createBackup: req.createBackup,
        vacuumAfter: true,
        forceWhileRunning: req.forceWhileRunning,
      }
    );

    return {
      action: req.action,
      message: `Removed ${del.deletedBySource["cursor-vscdb"]} empty Cursor composer draft${
        del.deletedBySource["cursor-vscdb"] === 1 ? "" : "s"
      }`,
      bytesBefore: del.bytesFreed,
      bytesAfter: 0,
      bytesFreed: del.bytesFreed,
      itemsRemoved: del.deletedBySource["cursor-vscdb"],
      backupPath: del.backupPath,
    };
  }

  if (req.action === "cursor_purge_orphaned_transcripts") {
    const { sessions } = await scanCursor(dirs);
    const liveIds = new Set(sessions.map((s) => s.id));
    const companions = indexCursorCompanions(dirs);

    const targets: Array<{
      path: string;
      base: string;
      subdir: string;
      bytes: number;
    }> = [];
    for (const [cid, list] of companions.transcriptsById.entries()) {
      if (!liveIds.has(cid)) {
        for (const t of list) {
          const base =
            t.originRoot === "grok" ? resolvedGrok : resolvedCursor;
          if (!base) continue;
          targets.push({
            path: t.dirPath,
            base,
            subdir:
              t.originRoot === "grok" ? "grok-orphans" : "cursor-orphans",
            bytes: t.bytes,
          });
        }
      }
    }
    for (const [cid, info] of companions.agentStoresById.entries()) {
      if (!liveIds.has(cid) && UUID_RE.test(cid)) {
        for (const sp of info.paths) {
          const inApp = Boolean(resolvedApp && isWithinDir(sp, resolvedApp));
          const base = inApp ? resolvedApp : resolvedGrok;
          if (!base) continue;
          targets.push({
            path: sp,
            base,
            subdir: inApp ? "cursor-app-orphans" : "grok-orphans",
            bytes: getDirectoryBytes(sp),
          });
        }
      }
    }

    if (targets.length === 0) {
      return {
        action: req.action,
        message: "No orphaned Cursor transcripts or AgentStore directories found.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }

    const backupPath = req.createBackup
      ? createBackupDir(backupRoot, "cursor-orphan-transcripts")
      : null;
    let bytesFreed = 0;
    for (const t of targets) {
      if (!fs.existsSync(t.path)) continue;
      copyIntoBackup(t.path, t.base, t.subdir, backupPath);
      fs.rmSync(t.path, { recursive: true, force: true });
      bytesFreed += t.bytes;
    }

    return {
      action: req.action,
      message: `Removed ${targets.length} orphaned transcript / AgentStore director${
        targets.length === 1 ? "y" : "ies"
      }`,
      bytesBefore: bytesFreed,
      bytesAfter: 0,
      bytesFreed,
      itemsRemoved: targets.length,
      backupPath,
    };
  }

  if (req.action === "cursor_purge_aux_caches") {
    let bytesFreed = 0;
    let itemsRemoved = 0;

    // 1. Truncate ~/.grok/agent-host-daemon/daemon.log safely
    const daemonLog = resolvedGrok
      ? path.join(resolvedGrok, "agent-host-daemon", "daemon.log")
      : "";
    if (daemonLog && fs.existsSync(daemonLog)) {
      const sz = getFileSizeSafe(daemonLog);
      if (sz > 0) {
        try {
          fs.truncateSync(daemonLog, 0);
          bytesFreed += sz;
          itemsRemoved += 1;
        } catch {
          // ignore if locked
        }
      }
    }

    // 2. Clear Cursor logs, molten/logs, molten/media-cache
    const cacheDirs = resolvedApp
      ? [
          path.join(resolvedApp, "logs"),
          path.join(resolvedApp, "molten", "logs"),
          path.join(resolvedApp, "molten", "media-cache"),
        ]
      : [];
    for (const dir of cacheDirs) {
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
          // ignore
        }
      }
    }

    return {
      action: req.action,
      message:
        itemsRemoved > 0
          ? `Cleared ${itemsRemoved} Cursor / Grok log & cache item${
              itemsRemoved === 1 ? "" : "s"
            }`
          : "Cursor / Grok logs and media caches are already clean.",
      bytesBefore: bytesFreed,
      bytesAfter: 0,
      bytesFreed,
      itemsRemoved,
      backupPath: null,
    };
  }

  throw new Error(`Unsupported Cursor / Grok maintenance action: ${req.action}`);
}
