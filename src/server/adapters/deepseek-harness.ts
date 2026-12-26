import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  isSafeSessionId,
  makeSessionKey,
  type DeepSeekOverview,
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
  createBackupDir,
  getDirectoryBytes,
  getDirectoryBytesCached,
  getFileSizeSafe,
  listBackups,
} from "../safety.js";

const GENERATION_RE = /^session(?:\.v([1-9][0-9]*))?\.jsonl(\.zstd)?$/;
const MAX_PEEK_MESSAGES = 250;
const MAX_DECOMPRESS_BYTES = 64 * 1024 * 1024;
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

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

/**
 * Decode `--Users-foo-bar--` fallback when neither projcache nor session header gives `cwd`.
 */
function decodeEncodedCwdFallback(encodedDirName: string): string | null {
  const trimmed = encodedDirName.replace(/^-+|-+$/g, "");
  if (!trimmed) return null;
  return `/${trimmed.replace(/-/g, "/")}`;
}

function decompressSessionBuffer(buf: Buffer, compressed: boolean): string | null {
  if (!compressed && !buf.subarray(0, 4).equals(ZSTD_MAGIC)) {
    return buf.toString("utf8");
  }
  const zstdDecompressSync = (
    zlib as unknown as {
      zstdDecompressSync?: (
        input: Buffer,
        opts?: { maxOutputLength?: number }
      ) => Buffer;
    }
  ).zstdDecompressSync;
  if (!zstdDecompressSync) return null;
  try {
    const out = zstdDecompressSync(buf, {
      maxOutputLength: MAX_DECOMPRESS_BYTES,
    });
    return out.toString("utf8");
  } catch {
    return null;
  }
}

interface SessionGenerationFile {
  name: string;
  filePath: string;
  version: number;
  compressed: boolean;
  size: number;
  mtimeMs: number;
  birthtimeMs: number;
}

function listSessionGenerations(sessionDir: string): SessionGenerationFile[] {
  const out: SessionGenerationFile[] = [];
  for (const e of safeReadDir(sessionDir)) {
    if (!e.isFile()) continue;
    const m = GENERATION_RE.exec(e.name);
    if (!m) continue;
    const fp = path.join(sessionDir, e.name);
    const st = safeStat(fp);
    if (!st) continue;
    out.push({
      name: e.name,
      filePath: fp,
      version: m[1] ? Number(m[1]) : 0,
      compressed: Boolean(m[2]),
      size: st.size,
      mtimeMs: Math.round(st.mtimeMs),
      birthtimeMs: Math.round(st.birthtimeMs || st.mtimeMs),
    });
  }
  out.sort((a, b) => b.version - a.version || b.mtimeMs - a.mtimeMs);
  return out;
}

interface DshSessionHeader {
  id?: string;
  version?: number;
  createdAt?: number;
  cwd?: string;
  parentSession?: string;
  origin?: string;
  delegationDepth?: number;
  agentPreset?: string;
}

function readFirstLineHeader(gen: SessionGenerationFile): DshSessionHeader | null {
  try {
    if (gen.size > MAX_DECOMPRESS_BYTES) return null;
    const raw = fs.readFileSync(gen.filePath);
    const text = decompressSessionBuffer(raw, gen.compressed);
    if (!text) return null;
    const nl = text.indexOf("\n");
    const first = (nl >= 0 ? text.slice(0, nl) : text).trim();
    if (!first) return null;
    const parsed = safeJsonParse<Record<string, unknown>>(first);
    if (!parsed || parsed.type !== "session") return null;
    return {
      id: typeof parsed.id === "string" ? parsed.id : undefined,
      version: typeof parsed.version === "number" ? parsed.version : undefined,
      createdAt:
        typeof parsed.createdAt === "number" ? parsed.createdAt : undefined,
      cwd: typeof parsed.cwd === "string" ? parsed.cwd : undefined,
      parentSession:
        typeof parsed.parentSession === "string"
          ? parsed.parentSession
          : undefined,
      origin: typeof parsed.origin === "string" ? parsed.origin : undefined,
      delegationDepth:
        typeof parsed.delegationDepth === "number"
          ? parsed.delegationDepth
          : undefined,
      agentPreset:
        typeof parsed.agentPreset === "string" ? parsed.agentPreset : undefined,
    };
  } catch {
    return null;
  }
}

interface ProjCacheEntry {
  cwd?: string | null;
  createdAt?: number | null;
  formatVersion?: number | null;
  title?: string | null;
  turns?: number | null;
  steps?: number | null;
  tokensInput?: number | null;
  tokensOutput?: number | null;
}

function parseProjCacheRecord(raw: unknown): ProjCacheEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const rec =
    obj.record && typeof obj.record === "object"
      ? (obj.record as Record<string, unknown>)
      : obj;
  const identity =
    rec.identity && typeof rec.identity === "object"
      ? (rec.identity as Record<string, unknown>)
      : {};
  const rows =
    rec.rows && typeof rec.rows === "object"
      ? (rec.rows as Record<string, unknown>)
      : {};

  const titleRow =
    rows.title && typeof rows.title === "object"
      ? (rows.title as Record<string, unknown>)
      : null;
  const statsRow =
    rows.sessionStats && typeof rows.sessionStats === "object"
      ? (rows.sessionStats as Record<string, unknown>)
      : null;
  const statsVal =
    statsRow?.val && typeof statsRow.val === "object"
      ? (statsRow.val as Record<string, unknown>)
      : null;
  const tokenRow =
    rows.tokenUsage && typeof rows.tokenUsage === "object"
      ? (rows.tokenUsage as Record<string, unknown>)
      : null;
  const tokenVal =
    tokenRow?.val && typeof tokenRow.val === "object"
      ? (tokenRow.val as Record<string, unknown>)
      : null;
  const totals =
    tokenVal?.totals && typeof tokenVal.totals === "object"
      ? (tokenVal.totals as Record<string, unknown>)
      : null;

  const uncached = Number(totals?.uncachedInputTokens ?? 0);
  const cacheRead = Number(totals?.cacheReadTokens ?? 0);
  const output = Number(totals?.outputTokens ?? 0);
  const totalIn = uncached + cacheRead;

  return {
    cwd: typeof identity.cwd === "string" ? identity.cwd : null,
    createdAt:
      typeof identity.createdAt === "number" ? identity.createdAt : null,
    formatVersion:
      typeof identity.formatVersion === "number"
        ? identity.formatVersion
        : null,
    title: typeof titleRow?.val === "string" ? titleRow.val : null,
    turns: typeof statsVal?.turns === "number" ? statsVal.turns : null,
    steps: typeof statsVal?.steps === "number" ? statsVal.steps : null,
    tokensInput: totalIn > 0 ? totalIn : null,
    tokensOutput: output > 0 ? output : null,
  };
}

interface WorkspaceState {
  archivedIds: Set<string>;
  sessionToPath: Map<string, string>;
  emptyWorkspaceCount: number;
}

function loadWorkspaceState(
  dshDir: string,
  liveSessionIds?: Set<string>
): WorkspaceState {
  const archivedIds = new Set<string>();
  const sessionToPath = new Map<string, string>();
  let emptyWorkspaceCount = 0;

  const wsPath = path.join(dshDir, "storages", "workspace.json");
  if (!fs.existsSync(wsPath)) {
    return { archivedIds, sessionToPath, emptyWorkspaceCount };
  }

  const parsed = safeJsonParse<Record<string, unknown>>(
    fs.readFileSync(wsPath, "utf8")
  );
  if (!parsed) return { archivedIds, sessionToPath, emptyWorkspaceCount };

  const globalObj =
    parsed.global && typeof parsed.global === "object"
      ? (parsed.global as Record<string, unknown>)
      : null;
  if (Array.isArray(globalObj?.archivedSessionIds)) {
    for (const id of globalObj.archivedSessionIds) {
      if (typeof id === "string" && id) archivedIds.add(id);
    }
  }

  const tables =
    parsed.tables && typeof parsed.tables === "object"
      ? (parsed.tables as Record<string, unknown>)
      : null;
  const workspaces =
    tables?.workspaces && typeof tables.workspaces === "object"
      ? (tables.workspaces as Record<string, unknown>)
      : null;
  if (workspaces) {
    for (const ws of Object.values(workspaces)) {
      if (!ws || typeof ws !== "object") continue;
      const w = ws as Record<string, unknown>;
      const wPath = typeof w.path === "string" ? w.path : null;
      const sids = Array.isArray(w.sessionIds)
        ? w.sessionIds.filter((x): x is string => typeof x === "string")
        : [];
      const liveInWs = liveSessionIds
        ? sids.filter((id) => liveSessionIds.has(id))
        : sids;
      if (liveInWs.length === 0) emptyWorkspaceCount += 1;
      if (wPath) {
        for (const sid of sids) {
          sessionToPath.set(sid, wPath);
        }
      }
    }
  }

  return { archivedIds, sessionToPath, emptyWorkspaceCount };
}

function loadProjCaches(dshDir: string): {
  entries: Map<string, ProjCacheEntry>;
  perSessionFiles: Map<string, { filePath: string; bytes: number }>;
  totalBytes: number;
} {
  const entries = new Map<string, ProjCacheEntry>();
  const perSessionFiles = new Map<string, { filePath: string; bytes: number }>();
  let totalBytes = 0;

  // Legacy monolithic session_projcache.json
  const legacyPath = path.join(dshDir, "storages", "session_projcache.json");
  if (fs.existsSync(legacyPath)) {
    totalBytes += getFileSizeSafe(legacyPath);
    const parsed = safeJsonParse<Record<string, unknown>>(
      fs.readFileSync(legacyPath, "utf8")
    );
    const tables =
      parsed?.tables && typeof parsed.tables === "object"
        ? (parsed.tables as Record<string, unknown>)
        : null;
    const sessionsMap =
      tables?.sessions && typeof tables.sessions === "object"
        ? (tables.sessions as Record<string, unknown>)
        : null;
    if (sessionsMap) {
      for (const [sid, val] of Object.entries(sessionsMap)) {
        const parsedEntry = parseProjCacheRecord(val);
        if (parsedEntry) entries.set(sid, parsedEntry);
      }
    }
  }

  // Modern per-session cache files in storages/session_projcache/sessions/<id>.json
  const dirPath = path.join(dshDir, "storages", "session_projcache", "sessions");
  for (const e of safeReadDir(dirPath)) {
    if (!e.isFile() || !e.name.endsWith(".json")) continue;
    const fp = path.join(dirPath, e.name);
    const sz = getFileSizeSafe(fp);
    totalBytes += sz;
    const sid = e.name.slice(0, -5);
    perSessionFiles.set(sid, { filePath: fp, bytes: sz });
    const parsed = safeJsonParse<Record<string, unknown>>(
      fs.readFileSync(fp, "utf8")
    );
    const entry = parseProjCacheRecord(parsed);
    if (entry) entries.set(sid, entry);
  }

  return { entries, perSessionFiles, totalBytes };
}

export function emptyDeepSeekOverview(
  dataDir?: string | null
): DeepSeekOverview {
  return {
    dataDir: dataDir && dataDir.trim().length > 0 ? path.resolve(dataDir) : "",
    exists: false,
    sessionCount: 0,
    rootSessionCount: 0,
    subagentCount: 0,
    archivedCount: 0,
    sessionsDirBytes: 0,
    legacyGenerationBytes: 0,
    legacyGenerationFileCount: 0,
    projcacheBytes: 0,
    orphanedCacheCount: 0,
    orphanedCacheBytes: 0,
    emptyWorkspaceCount: 0,
    runtimesBytes: 0,
    runningProcesses: [],
    backups: [],
  };
}

export function detectRunningDeepSeek(): RunningProcessInfo[] {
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
        lower.includes("--type=gpu-process") ||
        lower.includes("--type=utility") ||
        lower.includes("--type=renderer")
      ) {
        continue;
      }

      const firstToken = cmd.split(/\s+/)[0] ?? "";
      const base = path.basename(firstToken).toLowerCase();
      const isDsh =
        base === "dsh" ||
        base === "dsh-cli" ||
        lower.includes("/deepseek harness.app/contents/macos/") ||
        lower.includes("/.dsh/dsh-runtimes/");

      if (isDsh) {
        matches.push({
          pid,
          command: cmd.slice(0, 180),
          agent: "deepseek-harness",
        });
      }
    }
    return matches;
  } catch {
    return [];
  }
}

interface DiscoveredDshSession {
  id: string;
  encodedDirName: string;
  sessionDir: string;
  generations: SessionGenerationFile[];
  totalDirBytes: number;
}

function discoverDshSessions(dshDir: string): {
  list: DiscoveredDshSession[];
  byId: Map<string, DiscoveredDshSession>;
  emptyEncodedDirs: string[];
} {
  const list: DiscoveredDshSession[] = [];
  const byId = new Map<string, DiscoveredDshSession>();
  const emptyEncodedDirs: string[] = [];
  const sessionsRoot = path.join(dshDir, "sessions");
  if (!fs.existsSync(sessionsRoot)) return { list, byId, emptyEncodedDirs };

  for (const projEntry of safeReadDir(sessionsRoot)) {
    if (!projEntry.isDirectory()) continue;
    const projPath = path.join(sessionsRoot, projEntry.name);
    let foundInProj = 0;

    for (const sessEntry of safeReadDir(projPath)) {
      if (!sessEntry.isDirectory()) continue;
      const sessDir = path.join(projPath, sessEntry.name);
      const generations = listSessionGenerations(sessDir);
      if (generations.length === 0) continue;
      foundInProj += 1;
      const totalDirBytes = getDirectoryBytes(sessDir);
      const item: DiscoveredDshSession = {
        id: sessEntry.name,
        encodedDirName: projEntry.name,
        sessionDir: sessDir,
        generations,
        totalDirBytes,
      };
      list.push(item);
      byId.set(item.id, item);
    }

    if (foundInProj === 0) {
      emptyEncodedDirs.push(projPath);
    }
  }

  return { list, byId, emptyEncodedDirs };
}

export function scanDeepSeekHarness(dshDir: string): {
  overview: DeepSeekOverview;
  sessions: SessionSummary[];
} {
  const resolvedDir = path.resolve(dshDir);
  if (!fs.existsSync(resolvedDir)) {
    return { overview: emptyDeepSeekOverview(resolvedDir), sessions: [] };
  }

  const runningProcesses = detectRunningDeepSeek();
  const discovered = discoverDshSessions(resolvedDir);
  const liveIds = new Set(discovered.byId.keys());
  const caches = loadProjCaches(resolvedDir);
  const wsState = loadWorkspaceState(resolvedDir, liveIds);

  let sessionsDirBytes = 0;
  let legacyGenerationBytes = 0;
  let legacyGenerationFileCount = 0;
  let rootSessionCount = 0;
  let subagentCount = 0;
  let archivedCount = 0;

  const sessions: SessionSummary[] = [];
  const byIdSummary = new Map<string, SessionSummary>();

  for (const item of discovered.list) {
    sessionsDirBytes += item.totalDirBytes;
    const newest = item.generations[0];
    const olderGens = item.generations.slice(1);
    const oldBytes = olderGens.reduce((sum, g) => sum + g.size, 0);
    legacyGenerationBytes += oldBytes;
    legacyGenerationFileCount += olderGens.length;

    const cache = caches.entries.get(item.id);
    // Read header for subagent/bare-UUID sessions or whenever projcache is absent
    const likelySubagent = !item.id.startsWith("session-");
    const header =
      !cache || likelySubagent ? readFirstLineHeader(newest) : null;

    const cwd =
      header?.cwd ||
      cache?.cwd ||
      wsState.sessionToPath.get(item.id) ||
      decodeEncodedCwdFallback(item.encodedDirName);

    const parentId = header?.parentSession ?? null;
    const isSubagent =
      Boolean(parentId) ||
      header?.origin === "subagent" ||
      (header?.delegationDepth ?? 0) > 0 ||
      likelySubagent;

    if (isSubagent) subagentCount += 1;
    else rootSessionCount += 1;

    const isArchived = wsState.archivedIds.has(item.id);
    if (isArchived) archivedCount += 1;

    const formatVer = header?.version ?? cache?.formatVersion ?? newest.version;
    const timeCreated =
      header?.createdAt ?? cache?.createdAt ?? newest.birthtimeMs;
    const timeUpdated = Math.max(timeCreated, newest.mtimeMs);
    const title = cleanTitle(
      cache?.title,
      isSubagent
        ? `Subagent (${item.id.slice(0, 8)})`
        : `DSH Session ${item.id.replace(/^session-/, "").slice(0, 8)}`
    );

    const summary: SessionSummary = {
      key: makeSessionKey("dsh-jsonl", item.id),
      id: item.id,
      agent: "deepseek-harness",
      source: "dsh-jsonl",
      title,
      slug: null,
      projectId: cwd,
      directory: cwd,
      parentId,
      parentKey: parentId ? makeSessionKey("dsh-jsonl", parentId) : null,
      childKeys: [],
      isSubagent,
      threadKind: isSubagent ? "subagent" : "user",
      originator: header?.agentPreset ?? null,
      isCompressed: newest.compressed,
      version: `v${formatVer}`,
      model: null,
      timeCreated,
      timeUpdated,
      timeArchived: isArchived ? timeUpdated : null,
      messageCount: cache?.turns ?? 0,
      partCount: cache?.steps ?? 0,
      eventCount: 0,
      bloatBytes: oldBytes,
      hasDiff: false,
      bytes: {
        session: newest.size,
        messages: newest.size,
        parts: 0,
        events: oldBytes,
        diffs: 0,
        total: item.totalDirBytes,
      },
      cost: null,
      tokensInput: cache?.tokensInput ?? null,
      tokensOutput: cache?.tokensOutput ?? null,
      tokensReasoning: null,
      duplicateInSources: [],
      isMigratedLegacy: false,
    };

    sessions.push(summary);
    byIdSummary.set(item.id, summary);
  }

  // Link parent -> childKeys
  for (const s of sessions) {
    if (s.parentId) {
      const parent = byIdSummary.get(s.parentId);
      if (parent) parent.childKeys.push(s.key);
    }
  }

  // Count orphaned projection cache files
  let orphanedCacheCount = 0;
  let orphanedCacheBytes = 0;
  for (const [sid, info] of caches.perSessionFiles.entries()) {
    if (!liveIds.has(sid)) {
      orphanedCacheCount += 1;
      orphanedCacheBytes += info.bytes;
    }
  }

  const runtimesDir = path.join(resolvedDir, "dsh-runtimes");
  const runtimesBytes = fs.existsSync(runtimesDir)
    ? getDirectoryBytesCached(runtimesDir, 120_000)
    : 0;

  const overview: DeepSeekOverview = {
    dataDir: resolvedDir,
    exists: true,
    sessionCount: sessions.length,
    rootSessionCount,
    subagentCount,
    archivedCount,
    sessionsDirBytes,
    legacyGenerationBytes,
    legacyGenerationFileCount,
    projcacheBytes: caches.totalBytes,
    orphanedCacheCount,
    orphanedCacheBytes,
    emptyWorkspaceCount:
      wsState.emptyWorkspaceCount + discovered.emptyEncodedDirs.length,
    runtimesBytes,
    runningProcesses,
    backups: listBackups(resolvedDir, "deepseek-harness"),
  };

  return { overview, sessions };
}

function extractTextFromDshContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (typeof block === "string") return block;
      if (block && typeof block === "object") {
        const b = block as Record<string, unknown>;
        if (typeof b.text === "string") return b.text;
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

export function peekDeepSeekSession(
  dshDir: string,
  sessionId: string
): SessionDetail | null {
  if (!isSafeSessionId(sessionId)) return null;
  const resolvedDir = path.resolve(dshDir);
  if (!fs.existsSync(resolvedDir)) return null;

  const { sessions } = scanDeepSeekHarness(resolvedDir);
  const summary = sessions.find((s) => s.id === sessionId);
  if (!summary) return null;

  const discovered = discoverDshSessions(resolvedDir).byId.get(sessionId);
  if (!discovered || discovered.generations.length === 0) return null;

  const newest = discovered.generations[0];
  const storagePaths = discovered.generations.map((g) => g.filePath);
  const cacheFile = path.join(
    resolvedDir,
    "storages",
    "session_projcache",
    "sessions",
    `${sessionId}.json`
  );
  if (fs.existsSync(cacheFile)) storagePaths.push(cacheFile);

  const messages: PeekMessage[] = [];
  const typeStats = new Map<string, { count: number; bytes: number }>();
  const toolByCallId = new Map<string, PeekPart>();
  let totalMessages = 0;
  let headerRaw: Record<string, unknown> | null = null;

  const rawBuf = fs.readFileSync(newest.filePath);
  const text = decompressSessionBuffer(rawBuf, newest.compressed);

  if (text === null) {
    messages.push({
      id: "dsh-zstd-unsupported",
      role: "system",
      seq: 1,
      timeCreated: null,
      model: null,
      parts: [
        {
          id: "dsh-zstd-note",
          type: "text",
          text: "This DeepSeek Harness session is Zstandard-compressed (.jsonl.zstd) and requires Node.js >=22.15 or Bun to decompress.",
          raw: null,
        },
      ],
      raw: null,
    });
  } else {
    let seq = 0;
    for (const rawLine of text.split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      const rec = safeJsonParse<Record<string, unknown>>(line);
      if (!rec) continue;
      const evType = String(rec.type ?? "unknown");
      const st = typeStats.get(evType) ?? { count: 0, bytes: 0 };
      st.count += 1;
      st.bytes += line.length;
      typeStats.set(evType, st);

      const ts = typeof rec.time === "number" ? rec.time : null;
      const data =
        rec.data && typeof rec.data === "object"
          ? (rec.data as Record<string, unknown>)
          : null;

      if (evType === "session") {
        headerRaw = rec;
      } else if (evType === "session/title" && typeof data?.title === "string") {
        summary.title = cleanTitle(data.title, summary.title);
      } else if (evType === "user/message" && data) {
        const msgText = extractTextFromDshContent(data.content);
        if (msgText.trim()) {
          seq += 1;
          totalMessages += 1;
          messages.push({
            id: typeof data.id === "string" ? data.id : `u-${seq}`,
            role: "user",
            seq,
            timeCreated: ts,
            model: null,
            parts: [{ id: `u-${seq}:0`, type: "text", text: msgText, raw: data }],
            raw: rec,
          });
        }
      } else if (evType === "assistant/message" && data) {
        const msgObj =
          data.message && typeof data.message === "object"
            ? (data.message as Record<string, unknown>)
            : null;
        const content = Array.isArray(msgObj?.content) ? msgObj.content : [];
        const parts: PeekPart[] = [];
        content.forEach((blk, idx) => {
          if (!blk || typeof blk !== "object") return;
          const b = blk as Record<string, unknown>;
          const bType = String(b.type ?? "");
          if (bType === "reasoning" && typeof b.text === "string" && b.text.trim()) {
            parts.push({
              id: `a-${seq + 1}:${idx}`,
              type: "reasoning",
              text: b.text,
              raw: b,
            });
          } else if (bType === "text" && typeof b.text === "string" && b.text.trim()) {
            parts.push({
              id: `a-${seq + 1}:${idx}`,
              type: "text",
              text: b.text,
              raw: b,
            });
          } else if (bType === "tool-call") {
            const callId = typeof b.id === "string" ? b.id : "";
            const part: PeekPart = {
              id: `a-${seq + 1}:${idx}`,
              type: "tool",
              toolName: typeof b.name === "string" ? b.name : "tool",
              toolStatus: "called",
              toolInput:
                typeof b.arguments === "string"
                  ? safeJsonParse(b.arguments) ?? b.arguments
                  : b.arguments,
              raw: b,
            };
            if (callId) toolByCallId.set(callId, part);
            parts.push(part);
          }
        });
        if (parts.length > 0) {
          seq += 1;
          totalMessages += 1;
          messages.push({
            id: `a-${seq}`,
            role: "assistant",
            seq,
            timeCreated: ts,
            model: null,
            parts,
            raw: rec,
          });
        }
      } else if (evType === "tool/result" && data) {
        const msgObj =
          data.message && typeof data.message === "object"
            ? (data.message as Record<string, unknown>)
            : null;
        const callId =
          typeof msgObj?.toolCallId === "string"
            ? msgObj.toolCallId
            : typeof data.callId === "string"
            ? data.callId
            : "";
        const outText = extractTextFromDshContent(msgObj?.content ?? data.content);
        const target = callId ? toolByCallId.get(callId) : undefined;
        if (target) {
          target.toolOutput = outText.slice(0, 12000);
          target.toolStatus = "completed";
        }
      }

      if (messages.length > MAX_PEEK_MESSAGES) {
        messages.shift();
      }
    }
  }

  const eventBreakdown: EventTypeBreakdown[] = Array.from(typeStats.entries())
    .map(([type, s]) => ({ type, count: s.count, bytes: s.bytes }))
    .sort((a, b) => b.bytes - a.bytes);

  const sampleEvents: SampleEventEntry[] = discovered.generations.map((g, i) => ({
    seq: i + 1,
    type: g.name,
    timeCreated: g.mtimeMs,
    preview: `${(g.size / 1024).toFixed(1)} KB ${
      i === 0 ? "(active generation)" : "(superseded legacy generation)"
    }`,
  }));

  if (messages.length > 0 && summary.messageCount === 0) {
    summary.messageCount = totalMessages;
  }

  return {
    summary,
    messages,
    messagesTruncated: totalMessages > MAX_PEEK_MESSAGES,
    diffs: [],
    eventBreakdown,
    sampleEvents,
    storagePaths,
    rawSession: headerRaw ?? {
      id: summary.id,
      version: summary.version,
      cwd: summary.directory,
      storagePaths,
    },
  };
}

function copyIntoBackup(
  src: string,
  dshDir: string,
  backupDir: string | null
): void {
  if (!backupDir || !fs.existsSync(src)) return;
  const rel = path.relative(dshDir, src);
  const dest = path.join(backupDir, "dsh", rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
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

function removeFromWorkspaceAndLegacyCache(
  dshDir: string,
  removedIds: Set<string>,
  backupPath: string | null
): void {
  // 1. Update storages/workspace.json
  const wsPath = path.join(dshDir, "storages", "workspace.json");
  if (fs.existsSync(wsPath)) {
    const parsed = safeJsonParse<Record<string, unknown>>(
      fs.readFileSync(wsPath, "utf8")
    );
    if (parsed) {
      let changed = false;
      const globalObj =
        parsed.global && typeof parsed.global === "object"
          ? (parsed.global as Record<string, unknown>)
          : null;
      if (globalObj) {
        for (const field of ["archivedSessionIds", "pinnedSessionIds"]) {
          if (Array.isArray(globalObj[field])) {
            const before = (globalObj[field] as unknown[]).length;
            globalObj[field] = (globalObj[field] as unknown[]).filter(
              (id) => typeof id !== "string" || !removedIds.has(id)
            );
            if ((globalObj[field] as unknown[]).length !== before) changed = true;
          }
        }
      }
      const tables =
        parsed.tables && typeof parsed.tables === "object"
          ? (parsed.tables as Record<string, unknown>)
          : null;
      const workspaces =
        tables?.workspaces && typeof tables.workspaces === "object"
          ? (tables.workspaces as Record<string, unknown>)
          : null;
      if (workspaces) {
        for (const ws of Object.values(workspaces)) {
          if (!ws || typeof ws !== "object") continue;
          const w = ws as Record<string, unknown>;
          if (Array.isArray(w.sessionIds)) {
            const before = w.sessionIds.length;
            w.sessionIds = w.sessionIds.filter(
              (id) => typeof id !== "string" || !removedIds.has(id)
            );
            if ((w.sessionIds as unknown[]).length !== before) changed = true;
          }
        }
      }
      if (changed) {
        copyIntoBackup(wsPath, dshDir, backupPath);
        writeJsonAtomic(wsPath, parsed);
      }
    }
  }

  // 2. Update legacy storages/session_projcache.json
  const legacyPath = path.join(dshDir, "storages", "session_projcache.json");
  if (fs.existsSync(legacyPath)) {
    const parsed = safeJsonParse<Record<string, unknown>>(
      fs.readFileSync(legacyPath, "utf8")
    );
    const tables =
      parsed?.tables && typeof parsed.tables === "object"
        ? (parsed.tables as Record<string, unknown>)
        : null;
    const sessionsMap =
      tables?.sessions && typeof tables.sessions === "object"
        ? (tables.sessions as Record<string, unknown>)
        : null;
    if (parsed && sessionsMap) {
      let changed = false;
      for (const id of removedIds) {
        if (id in sessionsMap) {
          delete sessionsMap[id];
          changed = true;
        }
      }
      if (changed) {
        copyIntoBackup(legacyPath, dshDir, backupPath);
        writeJsonAtomic(legacyPath, parsed);
      }
    }
  }
}

export function deleteDeepSeekSessions(
  dshDir: string,
  sessionIds: string[],
  opts: {
    includeChildren?: boolean;
    createBackup?: boolean;
    forceWhileRunning?: boolean;
  } = {}
): {
  deletedIds: string[];
  filesRemoved: number;
  bytesFreed: number;
  backupPath: string | null;
  warnings: string[];
} {
  const resolvedDir = path.resolve(dshDir);
  const warnings: string[] = [];

  if (sessionIds.length === 0 || !fs.existsSync(resolvedDir)) {
    return {
      deletedIds: [],
      filesRemoved: 0,
      bytesFreed: 0,
      backupPath: null,
      warnings,
    };
  }

  const running = detectRunningDeepSeek();
  if (running.length > 0 && !opts.forceWhileRunning) {
    throw new Error(
      `DeepSeek Harness appears to be running (PID ${running
        .map((p) => p.pid)
        .join(", ")}). Close DeepSeek Harness before deleting sessions, or enable force override.`
    );
  }

  const safeIds = sessionIds.filter((id) => {
    if (isSafeSessionId(id)) return true;
    warnings.push(`Skipped invalid DeepSeek session ID: ${id}`);
    return false;
  });

  // Optionally expand child subagents
  const targetSet = new Set<string>(safeIds);
  if (opts.includeChildren && targetSet.size > 0) {
    const { sessions } = scanDeepSeekHarness(resolvedDir);
    const childrenByParent = new Map<string, string[]>();
    for (const s of sessions) {
      if (s.parentId) {
        const list = childrenByParent.get(s.parentId) ?? [];
        list.push(s.id);
        childrenByParent.set(s.parentId, list);
      }
    }
    const queue = [...targetSet];
    while (queue.length > 0) {
      const cur = queue.pop()!;
      for (const child of childrenByParent.get(cur) ?? []) {
        if (!targetSet.has(child)) {
          targetSet.add(child);
          queue.push(child);
        }
      }
    }
  }

  if (targetSet.size === 0) {
    return {
      deletedIds: [],
      filesRemoved: 0,
      bytesFreed: 0,
      backupPath: null,
      warnings,
    };
  }

  const discovered = discoverDshSessions(resolvedDir);
  const backupPath =
    opts.createBackup !== false
      ? createBackupDir(resolvedDir, "dsh-delete")
      : null;

  const deletedIds: string[] = [];
  let filesRemoved = 0;
  let bytesFreed = 0;
  const touchedProjDirs = new Set<string>();

  for (const id of targetSet) {
    const found = discovered.byId.get(id);
    if (!found || !isWithinDir(found.sessionDir, resolvedDir)) continue;

    copyIntoBackup(found.sessionDir, resolvedDir, backupPath);
    const dirEntriesCount = Math.max(1, safeReadDir(found.sessionDir).length);
    fs.rmSync(found.sessionDir, { recursive: true, force: true });
    filesRemoved += dirEntriesCount;
    bytesFreed += found.totalDirBytes;
    deletedIds.push(id);
    touchedProjDirs.add(path.dirname(found.sessionDir));

    // Remove per-session projection cache file
    const cacheFile = path.join(
      resolvedDir,
      "storages",
      "session_projcache",
      "sessions",
      `${id}.json`
    );
    if (isWithinDir(cacheFile, resolvedDir) && fs.existsSync(cacheFile)) {
      const sz = getFileSizeSafe(cacheFile);
      copyIntoBackup(cacheFile, resolvedDir, backupPath);
      fs.rmSync(cacheFile, { force: true });
      filesRemoved += 1;
      bytesFreed += sz;
    }
  }

  // Prune strictly empty encoded project dirs under sessions/
  for (const projDir of touchedProjDirs) {
    if (fs.existsSync(projDir) && safeReadDir(projDir).length === 0) {
      try {
        fs.rmdirSync(projDir);
      } catch {
        // ignore
      }
    }
  }

  if (deletedIds.length > 0) {
    removeFromWorkspaceAndLegacyCache(
      resolvedDir,
      new Set(deletedIds),
      backupPath
    );
  } else {
    cleanupEmptyBackupDir(backupPath);
  }

  return {
    deletedIds,
    filesRemoved,
    bytesFreed,
    backupPath: deletedIds.length > 0 ? backupPath : null,
    warnings,
  };
}

export function runDeepSeekMaintenance(
  dshDir: string,
  req: {
    action: MaintenanceAction;
    createBackup?: boolean;
    forceWhileRunning?: boolean;
  }
): MaintenanceResult {
  const resolvedDir = path.resolve(dshDir);
  if (!fs.existsSync(resolvedDir)) {
    return {
      action: req.action,
      message: "DeepSeek Harness directory does not exist.",
      bytesBefore: 0,
      bytesAfter: 0,
      bytesFreed: 0,
      itemsRemoved: 0,
      backupPath: null,
    };
  }

  const running = detectRunningDeepSeek();
  if (running.length > 0 && !req.forceWhileRunning) {
    throw new Error(
      `DeepSeek Harness appears to be running (PID ${running
        .map((p) => p.pid)
        .join(", ")}). Close DeepSeek Harness first, or enable force override.`
    );
  }

  if (req.action === "dsh_purge_old_generations") {
    const discovered = discoverDshSessions(resolvedDir);
    const targets: SessionGenerationFile[] = [];
    for (const item of discovered.list) {
      if (item.generations.length > 1) {
        targets.push(...item.generations.slice(1));
      }
    }
    if (targets.length === 0) {
      return {
        action: req.action,
        message: "No superseded legacy session generations found.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }

    const backupPath = req.createBackup
      ? createBackupDir(resolvedDir, "dsh-old-generations")
      : null;
    const bytesBefore = targets.reduce((sum, t) => sum + t.size, 0);
    for (const t of targets) {
      copyIntoBackup(t.filePath, resolvedDir, backupPath);
      fs.rmSync(t.filePath, { force: true });
    }
    return {
      action: req.action,
      message: `Removed ${targets.length} superseded legacy generation file${
        targets.length === 1 ? "" : "s"
      } while preserving newest transcripts`,
      bytesBefore,
      bytesAfter: 0,
      bytesFreed: bytesBefore,
      itemsRemoved: targets.length,
      backupPath,
    };
  }

  if (req.action === "dsh_purge_orphaned_cache") {
    const discovered = discoverDshSessions(resolvedDir);
    const liveIds = new Set(discovered.byId.keys());
    const caches = loadProjCaches(resolvedDir);
    const orphans: Array<{ sid: string; filePath: string; bytes: number }> = [];
    for (const [sid, info] of caches.perSessionFiles.entries()) {
      if (!liveIds.has(sid)) orphans.push({ sid, ...info });
    }

    const backupPath = req.createBackup
      ? createBackupDir(resolvedDir, "dsh-orphan-cache")
      : null;
    let bytesFreed = 0;
    let itemsRemoved = 0;
    for (const o of orphans) {
      copyIntoBackup(o.filePath, resolvedDir, backupPath);
      fs.rmSync(o.filePath, { force: true });
      bytesFreed += o.bytes;
      itemsRemoved += 1;
    }

    // Also prune stale entries in legacy session_projcache.json
    const legacyPath = path.join(resolvedDir, "storages", "session_projcache.json");
    if (fs.existsSync(legacyPath)) {
      const before = getFileSizeSafe(legacyPath);
      const parsed = safeJsonParse<Record<string, unknown>>(
        fs.readFileSync(legacyPath, "utf8")
      );
      const tables =
        parsed?.tables && typeof parsed.tables === "object"
          ? (parsed.tables as Record<string, unknown>)
          : null;
      const sessionsMap =
        tables?.sessions && typeof tables.sessions === "object"
          ? (tables.sessions as Record<string, unknown>)
          : null;
      if (parsed && sessionsMap) {
        let removedLegacy = 0;
        for (const sid of Object.keys(sessionsMap)) {
          if (!liveIds.has(sid)) {
            delete sessionsMap[sid];
            removedLegacy += 1;
          }
        }
        if (removedLegacy > 0) {
          copyIntoBackup(legacyPath, resolvedDir, backupPath);
          writeJsonAtomic(legacyPath, parsed);
          itemsRemoved += removedLegacy;
          bytesFreed += Math.max(0, before - getFileSizeSafe(legacyPath));
        }
      }
    }

    if (itemsRemoved === 0) {
      cleanupEmptyBackupDir(backupPath);
      return {
        action: req.action,
        message: "No orphaned DeepSeek projection cache entries found.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }

    return {
      action: req.action,
      message: `Removed ${itemsRemoved} orphaned projection cache entr${
        itemsRemoved === 1 ? "y" : "ies"
      }`,
      bytesBefore: bytesFreed,
      bytesAfter: 0,
      bytesFreed,
      itemsRemoved,
      backupPath,
    };
  }

  if (req.action === "dsh_purge_empty_workspaces") {
    const discovered = discoverDshSessions(resolvedDir);
    const liveIds = new Set(discovered.byId.keys());
    let itemsRemoved = 0;
    const backupPath = req.createBackup
      ? createBackupDir(resolvedDir, "dsh-empty-workspaces")
      : null;

    // 1. Remove empty encoded project directories under sessions/
    for (const emptyDir of discovered.emptyEncodedDirs) {
      if (fs.existsSync(emptyDir) && safeReadDir(emptyDir).length === 0) {
        try {
          fs.rmdirSync(emptyDir);
          itemsRemoved += 1;
        } catch {
          // ignore
        }
      }
    }

    // 2. Prune empty workspace entries & stale session IDs from workspace.json
    const wsPath = path.join(resolvedDir, "storages", "workspace.json");
    let bytesBefore = 0;
    let bytesAfter = 0;
    if (fs.existsSync(wsPath)) {
      bytesBefore = getFileSizeSafe(wsPath);
      const parsed = safeJsonParse<Record<string, unknown>>(
        fs.readFileSync(wsPath, "utf8")
      );
      if (parsed) {
        let changed = false;
        const globalObj =
          parsed.global && typeof parsed.global === "object"
            ? (parsed.global as Record<string, unknown>)
            : null;
        const tables =
          parsed.tables && typeof parsed.tables === "object"
            ? (parsed.tables as Record<string, unknown>)
            : null;
        const workspaces =
          tables?.workspaces && typeof tables.workspaces === "object"
            ? (tables.workspaces as Record<string, unknown>)
            : null;

        if (globalObj) {
          for (const field of ["archivedSessionIds", "pinnedSessionIds"]) {
            if (Array.isArray(globalObj[field])) {
              const before = (globalObj[field] as unknown[]).length;
              globalObj[field] = (globalObj[field] as unknown[]).filter(
                (id) => typeof id === "string" && liveIds.has(id)
              );
              const diff = before - (globalObj[field] as unknown[]).length;
              if (diff > 0) {
                changed = true;
                itemsRemoved += diff;
              }
            }
          }
        }

        const removedWsIds = new Set<string>();
        if (workspaces) {
          for (const [wsId, ws] of Object.entries(workspaces)) {
            if (!ws || typeof ws !== "object") continue;
            const w = ws as Record<string, unknown>;
            const sids = Array.isArray(w.sessionIds)
              ? w.sessionIds.filter(
                  (id): id is string => typeof id === "string" && liveIds.has(id)
                )
              : [];
            if (sids.length === 0) {
              delete workspaces[wsId];
              removedWsIds.add(wsId);
              changed = true;
              itemsRemoved += 1;
            } else if (
              Array.isArray(w.sessionIds) &&
              sids.length !== w.sessionIds.length
            ) {
              w.sessionIds = sids;
              changed = true;
            }
          }
        }
        if (globalObj && Array.isArray(globalObj.workspaceIds) && removedWsIds.size > 0) {
          globalObj.workspaceIds = (globalObj.workspaceIds as unknown[]).filter(
            (id) => typeof id !== "string" || !removedWsIds.has(id)
          );
        }

        if (changed) {
          copyIntoBackup(wsPath, resolvedDir, backupPath);
          writeJsonAtomic(wsPath, parsed);
        }
      }
      bytesAfter = getFileSizeSafe(wsPath);
    }

    if (itemsRemoved === 0) {
      cleanupEmptyBackupDir(backupPath);
      return {
        action: req.action,
        message: "No empty workspaces or stale workspace references found.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }

    return {
      action: req.action,
      message: `Cleaned ${itemsRemoved} empty workspace / stale reference item${
        itemsRemoved === 1 ? "" : "s"
      }`,
      bytesBefore,
      bytesAfter,
      bytesFreed: Math.max(0, bytesBefore - bytesAfter),
      itemsRemoved,
      backupPath,
    };
  }

  throw new Error(`Unsupported DeepSeek Harness maintenance action: ${req.action}`);
}
