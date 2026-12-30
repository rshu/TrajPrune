import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import {
  isSafeSessionId,
  makeSessionKey,
  type ClaudeOverview,
  type DeleteMode,
  type EventTypeBreakdown,
  type MaintenanceRequest,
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
  getFileSizeSafe,
  listBackups,
  resolveDefaultClaudeDesktopSessionsDirs,
  resolveDefaultClaudeDir,
} from "../safety.js";
import { normalizeEpochMs, safeJsonParse } from "../sqlite-driver.js";

const HEAD_READ_BYTES = 24 * 1024;
const TAIL_READ_BYTES = 96 * 1024;
const MAX_PEEK_MESSAGES = 250;

interface ClaudeIndexEntry {
  sessionId: string;
  fullPath?: string;
  fileMtime?: number;
  firstPrompt?: string;
  summary?: string;
  messageCount?: number;
  created?: string;
  modified?: string;
  gitBranch?: string;
  projectPath?: string;
  isSidechain?: boolean;
  isArchived?: boolean;
  archived?: boolean;
  archivedAt?: number | string;
}

interface ClaudeDesktopSessionRecord {
  sessionId: string;
  cliSessionId: string | null;
  cliSessionIds: string[];
  isArchived: boolean;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
  title: string | null;
  cwd: string | null;
  model: string | null;
  postTurnSummary: string | null;
  filePath: string;
  fileBytes: number;
  indexPath: string | null;
  inArchivedIdx: boolean;
  appFolderName: string;
  rootDir: string;
  isColocated: boolean;
}

interface ClaudeDesktopDiscovery {
  records: ClaudeDesktopSessionRecord[];
  byCliId: Map<string, ClaudeDesktopSessionRecord[]>;
  bySessionId: Map<string, ClaudeDesktopSessionRecord>;
}

interface DiscoveredClaudeSession {
  id: string;
  projectDirName: string;
  projectDirPath: string;
  jsonlPath: string;
  jsonlSize: number;
  mtimeMs: number;
  birthtimeMs: number;
  siblingFiles: string[];
  legacyAgentFiles: string[];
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

function walkCountAndBytes(targetPath: string): { files: number; bytes: number } {
  const st = safeStat(targetPath);
  if (!st) return { files: 0, bytes: 0 };
  if (st.isFile()) return { files: 1, bytes: st.size };

  let files = 0;
  let bytes = 0;
  const stack = [targetPath];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const entry of safeReadDir(cur)) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        const fst = safeStat(full);
        if (fst) {
          files += 1;
          bytes += fst.size;
        }
      }
    }
  }
  return { files, bytes };
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    // EPERM means the process exists but belongs to another user
    return code === "EPERM";
  }
}

export function detectRunningClaude(claudeDir: string): {
  activeSessionIds: Set<string>;
  runningProcesses: RunningProcessInfo[];
} {
  const activeSessionIds = new Set<string>();
  const runningProcesses: RunningProcessInfo[] = [];
  const seenPids = new Set<number>();

  // 1. Authoritative per-session lock files written by Claude Code 2.1.x (~/.claude/sessions/<pid>.json)
  const sessionsDir = path.join(claudeDir, "sessions");
  for (const entry of safeReadDir(sessionsDir)) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    try {
      const raw = fs.readFileSync(path.join(sessionsDir, entry.name), "utf8");
      const data = safeJsonParse<Record<string, unknown>>(raw);
      if (!data) continue;
      const pid = Number(data.pid);
      if (!isPidAlive(pid)) continue;
      const sessionId =
        typeof data.sessionId === "string" && data.sessionId.trim()
          ? data.sessionId.trim()
          : undefined;
      if (sessionId) activeSessionIds.add(sessionId);
      if (!seenPids.has(pid)) {
        seenPids.add(pid);
        const label = [
          typeof data.entrypoint === "string" ? data.entrypoint : "claude",
          typeof data.name === "string" ? `(${data.name})` : "",
          typeof data.cwd === "string" ? data.cwd : "",
        ]
          .filter(Boolean)
          .join(" ");
        runningProcesses.push({
          pid,
          command: label.slice(0, 180),
          agent: "claude-code",
          sessionId,
        });
      }
    } catch {
      // skip unreadable lock file
    }
  }

  // 2. Fallback process scan for standalone Claude CLI sessions without lock files
  if (process.platform !== "win32") {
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
          lower.includes("esbuild")
        ) {
          continue;
        }
        const firstToken = cmd.split(/\s+/)[0] ?? "";
        const base = path.basename(firstToken).toLowerCase();
        if (base === "claude" || base === "claude.exe") {
          seenPids.add(pid);
          runningProcesses.push({
            pid,
            command: cmd.slice(0, 180),
            agent: "claude-code",
          });
        }
      }
    } catch {
      // ignore ps failures
    }
  }

  return { activeSessionIds, runningProcesses };
}

function loadSessionsIndex(projectDirPath: string): Map<string, ClaudeIndexEntry> {
  const indexPath = path.join(projectDirPath, "sessions-index.json");
  const map = new Map<string, ClaudeIndexEntry>();
  if (!fs.existsSync(indexPath)) return map;
  try {
    const parsed = safeJsonParse<{ entries?: ClaudeIndexEntry[] }>(
      fs.readFileSync(indexPath, "utf8")
    );
    if (Array.isArray(parsed?.entries)) {
      for (const e of parsed.entries) {
        if (e && typeof e.sessionId === "string") {
          map.set(e.sessionId, e);
        }
      }
    }
  } catch {
    // ignore malformed index
  }
  return map;
}

function readLegacyAgentSessionId(filePath: string): string | null {
  try {
    const fd = fs.openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(4096);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      const text = buf.toString("utf8", 0, n);
      const m = text.match(/"sessionId"\s*:\s*"([^"]+)"/);
      return m ? m[1] : null;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

function discoverClaudeSessions(claudeDir: string): {
  sessions: DiscoveredClaudeSession[];
  memoryBytes: number;
} {
  const projectsRoot = path.join(claudeDir, "projects");
  if (!fs.existsSync(projectsRoot)) {
    return { sessions: [], memoryBytes: 0 };
  }

  const sessions: DiscoveredClaudeSession[] = [];
  let memoryBytes = 0;

  for (const projEntry of safeReadDir(projectsRoot)) {
    if (!projEntry.isDirectory()) continue;
    const projectDirName = projEntry.name;
    const projectDirPath = path.join(projectsRoot, projectDirName);
    const entries = safeReadDir(projectDirPath);

    const legacyAgentsBySession = new Map<string, string[]>();
    const siblingsBySession = new Map<string, string[]>();
    const mainFiles: Array<{ id: string; full: string; st: fs.Stats }> = [];

    for (const entry of entries) {
      const full = path.join(projectDirPath, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "memory") {
          memoryBytes += getDirectoryBytes(full);
        }
        continue;
      }
      if (!entry.isFile()) continue;

      // Legacy flat subagent files: agent-<id>.jsonl
      if (entry.name.startsWith("agent-") && entry.name.endsWith(".jsonl")) {
        const parentId = readLegacyAgentSessionId(full);
        if (parentId) {
          const list = legacyAgentsBySession.get(parentId) ?? [];
          list.push(full);
          legacyAgentsBySession.set(parentId, list);
        }
        continue;
      }

      // Superseded / orphaned backup copies next to main transcript: <uuid>.jsonl.superseded-...
      const supersededMatch = /^(.+)\.jsonl\.(superseded|orphaned)/.exec(
        entry.name
      );
      if (supersededMatch) {
        const sid = supersededMatch[1];
        const list = siblingsBySession.get(sid) ?? [];
        list.push(full);
        siblingsBySession.set(sid, list);
        continue;
      }

      if (entry.name.endsWith(".jsonl")) {
        const st = safeStat(full);
        if (!st) continue;
        mainFiles.push({
          id: entry.name.slice(0, -6),
          full,
          st,
        });
      }
    }

    for (const mf of mainFiles) {
      sessions.push({
        id: mf.id,
        projectDirName,
        projectDirPath,
        jsonlPath: mf.full,
        jsonlSize: mf.st.size,
        mtimeMs: mf.st.mtimeMs,
        birthtimeMs: mf.st.birthtimeMs || mf.st.mtimeMs,
        siblingFiles: siblingsBySession.get(mf.id) ?? [],
        legacyAgentFiles: legacyAgentsBySession.get(mf.id) ?? [],
      });
    }
  }

  return { sessions, memoryBytes };
}

function extractTextFromMessageContent(content: unknown): string | null {
  if (typeof content === "string") {
    const trimmed = content.trim();
    return trimmed || null;
  }
  if (Array.isArray(content)) {
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      const rec = block as Record<string, unknown>;
      if (rec.type === "text" && typeof rec.text === "string") {
        const trimmed = rec.text.trim();
        if (trimmed && !trimmed.startsWith("<local-command-")) {
          return trimmed;
        }
      }
    }
  }
  return null;
}

function cleanPromptPreview(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  return cleaned.length > 110 ? `${cleaned.slice(0, 107)}…` : cleaned;
}

interface ParsedJsonlMeta {
  cwd: string | null;
  version: string | null;
  gitBranch: string | null;
  model: string | null;
  aiTitle: string | null;
  summary: string | null;
  firstPrompt: string | null;
  lastPrompt: string | null;
  timeCreated: number | null;
  timeUpdated: number | null;
  messageCount: number;
  cost: number | null;
  tokensInput: number | null;
  tokensOutput: number | null;
  tokensReasoning: number | null;
}

/**
 * Fast O(1) bounded metadata reader for Claude Code JSONL transcripts.
 * Reads at most 24 KB from the start + 96 KB from the end so 250+ MB files
 * scan in < 1 ms without loading the full transcript into memory.
 */
function inspectClaudeJsonlMeta(
  filePath: string,
  fileSize: number
): ParsedJsonlMeta {
  const meta: ParsedJsonlMeta = {
    cwd: null,
    version: null,
    gitBranch: null,
    model: null,
    aiTitle: null,
    summary: null,
    firstPrompt: null,
    lastPrompt: null,
    timeCreated: null,
    timeUpdated: null,
    messageCount: 0,
    cost: null,
    tokensInput: null,
    tokensOutput: null,
    tokensReasoning: null,
  };

  let lines: string[] = [];
  let isPartial = false;

  try {
    const fd = fs.openSync(filePath, "r");
    try {
      if (fileSize <= HEAD_READ_BYTES + TAIL_READ_BYTES) {
        const buf = Buffer.alloc(fileSize);
        const n = fs.readSync(fd, buf, 0, fileSize, 0);
        lines = buf.toString("utf8", 0, n).split("\n");
      } else {
        isPartial = true;
        const headBuf = Buffer.alloc(HEAD_READ_BYTES);
        const hn = fs.readSync(fd, headBuf, 0, HEAD_READ_BYTES, 0);
        const headLines = headBuf.toString("utf8", 0, hn).split("\n");
        if (headLines.length > 1) headLines.pop(); // drop trailing truncated line

        const tailOffset = Math.max(0, fileSize - TAIL_READ_BYTES);
        const tailBuf = Buffer.alloc(TAIL_READ_BYTES);
        const tn = fs.readSync(fd, tailBuf, 0, TAIL_READ_BYTES, tailOffset);
        const tailLines = tailBuf.toString("utf8", 0, tn).split("\n");
        if (tailLines.length > 1) tailLines.shift(); // drop leading truncated line

        lines = [...headLines, ...tailLines];
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return meta;
  }

  for (const line of lines) {
    if (!line || line[0] !== "{") continue;
    const rec = safeJsonParse<Record<string, unknown>>(line);
    if (!rec) continue;

    if (!meta.cwd && typeof rec.cwd === "string" && rec.cwd.trim()) {
      meta.cwd = rec.cwd.trim();
    }
    if (typeof rec.version === "string" && rec.version.trim()) {
      meta.version = rec.version.trim();
    }
    if (typeof rec.gitBranch === "string" && rec.gitBranch.trim()) {
      meta.gitBranch = rec.gitBranch.trim();
    }

    const ts = normalizeEpochMs(rec.timestamp ?? rec.startTime, 0);
    if (ts > 0) {
      if (meta.timeCreated === null || ts < meta.timeCreated) {
        meta.timeCreated = ts;
      }
      if (meta.timeUpdated === null || ts > meta.timeUpdated) {
        meta.timeUpdated = ts;
      }
    }

    const type = typeof rec.type === "string" ? rec.type : "";
    if (type === "ai-title" && typeof rec.aiTitle === "string" && rec.aiTitle.trim()) {
      meta.aiTitle = rec.aiTitle.trim();
    } else if (type === "summary" && typeof rec.summary === "string" && rec.summary.trim()) {
      meta.summary = rec.summary.trim();
    } else if (type === "last-prompt" && typeof rec.lastPrompt === "string" && rec.lastPrompt.trim()) {
      meta.lastPrompt = rec.lastPrompt.trim();
    } else if (type === "user") {
      meta.messageCount += 1;
      if (!meta.firstPrompt && !rec.isMeta) {
        const msgObj =
          rec.message && typeof rec.message === "object"
            ? (rec.message as Record<string, unknown>)
            : null;
        const txt = extractTextFromMessageContent(
          msgObj?.content ?? rec.content
        );
        const cleaned = cleanPromptPreview(txt);
        if (cleaned) meta.firstPrompt = cleaned;
      }
    } else if (type === "assistant") {
      meta.messageCount += 1;
      const msgObj =
        rec.message && typeof rec.message === "object"
          ? (rec.message as Record<string, unknown>)
          : null;
      const m =
        (typeof rec.requestedModel === "string" && rec.requestedModel) ||
        (typeof msgObj?.model === "string" && msgObj.model) ||
        null;
      if (m) meta.model = m;
    } else if (type === "cost-state") {
      if (typeof rec.totalCostUSD === "number") {
        meta.cost = rec.totalCostUSD;
      }
      if (rec.modelUsage && typeof rec.modelUsage === "object") {
        let inp = 0;
        let out = 0;
        const usageObj = rec.modelUsage as Record<string, Record<string, unknown>>;
        for (const [mName, u] of Object.entries(usageObj)) {
          if (!meta.model && mName) meta.model = mName;
          if (typeof u?.inputTokens === "number") inp += u.inputTokens;
          if (typeof u?.outputTokens === "number") out += u.outputTokens;
        }
        if (inp > 0) meta.tokensInput = inp;
        if (out > 0) meta.tokensOutput = out;
      }
    }
  }

  // For truncated large files, give a conservative lower-bound turn count unless sessions-index provides exact
  if (isPartial && meta.messageCount === 0) {
    meta.messageCount = 1;
  }

  return meta;
}

function readCustomTitle(sessionSubdir: string): string | null {
  const titleFile = path.join(sessionSubdir, "custom-title.json");
  if (!fs.existsSync(titleFile)) return null;
  try {
    const parsed = safeJsonParse<{ customTitle?: string; title?: string }>(
      fs.readFileSync(titleFile, "utf8")
    );
    const val = parsed?.customTitle ?? parsed?.title;
    return typeof val === "string" && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function readArchivedSessionsIdx(idxPath: string): Set<string> {
  const archived = new Set<string>();
  if (!fs.existsSync(idxPath)) return archived;
  try {
    const parsed = safeJsonParse<{ archived?: unknown[] }>(
      fs.readFileSync(idxPath, "utf8")
    );
    if (Array.isArray(parsed?.archived)) {
      for (const id of parsed.archived) {
        if (typeof id === "string" && id.trim()) {
          archived.add(id.trim());
        }
      }
    }
  } catch {
    // ignore malformed index
  }
  return archived;
}

function discoverClaudeDesktopSessions(
  claudeDir: string,
  explicitDesktopSessionsDir?: string | null
): ClaudeDesktopDiscovery {
  const records: ClaudeDesktopSessionRecord[] = [];
  const byCliId = new Map<string, ClaudeDesktopSessionRecord[]>();
  const bySessionId = new Map<string, ClaudeDesktopSessionRecord>();
  const resolvedClaudeDir = path.resolve(claudeDir);

  const candidateRoots: Array<{
    appFolderName: string;
    rootDir: string;
    isColocated: boolean;
  }> = [];

  if (
    explicitDesktopSessionsDir &&
    explicitDesktopSessionsDir.trim().length > 0
  ) {
    const resolved = path.resolve(explicitDesktopSessionsDir);
    candidateRoots.push({
      appFolderName: path.basename(path.dirname(resolved)) || "Claude",
      rootDir: resolved,
      isColocated: false,
    });
  } else {
    // Support colocated `claude-code-sessions/` inside `claudeDir` (for fixtures/tests)
    candidateRoots.push({
      appFolderName: "Claude",
      rootDir: path.join(resolvedClaudeDir, "claude-code-sessions"),
      isColocated: true,
    });
    // Cross-reference all host Claude Desktop profiles (Claude, Claude-3p, etc.)
    // only when scanning the default ~/.claude directory so isolated fixtures stay clean
    if (resolvedClaudeDir === path.resolve(resolveDefaultClaudeDir())) {
      for (const item of resolveDefaultClaudeDesktopSessionsDirs()) {
        candidateRoots.push({
          appFolderName: item.appFolderName,
          rootDir: item.rootDir,
          isColocated: false,
        });
      }
    }
  }

  const SKIP_JSON_NAMES = new Set([
    "scheduled-tasks.json",
    "account-plugins-sent.json",
    "mod-commands.json",
    "manifest.json",
  ]);

  const seenRoots = new Set<string>();
  for (const cand of candidateRoots) {
    const resolvedRoot = path.resolve(cand.rootDir);
    if (seenRoots.has(resolvedRoot) || !fs.existsSync(resolvedRoot)) continue;
    seenRoots.add(resolvedRoot);

    const stack = [resolvedRoot];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      const entries = safeReadDir(cur);
      const idxPath = path.join(cur, "archived-sessions.idx");
      const hasIdx = fs.existsSync(idxPath);
      const archivedInDir = hasIdx
        ? readArchivedSessionsIdx(idxPath)
        : new Set<string>();

      for (const entry of entries) {
        const full = path.join(cur, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
          continue;
        }
        if (
          !entry.isFile() ||
          !entry.name.endsWith(".json") ||
          SKIP_JSON_NAMES.has(entry.name) ||
          entry.name.endsWith(".profile-origin.json")
        ) {
          continue;
        }
        const st = safeStat(full);
        if (!st || st.size > 8 * 1024 * 1024) continue;

        let obj: Record<string, unknown> | null = null;
        try {
          obj = safeJsonParse<Record<string, unknown>>(
            fs.readFileSync(full, "utf8")
          );
        } catch {
          continue;
        }
        if (!obj) continue;

        const rawSessionId =
          typeof obj.sessionId === "string" && obj.sessionId.trim()
            ? obj.sessionId.trim()
            : entry.name.startsWith("local_")
            ? entry.name.slice(0, -5)
            : "";
        if (!rawSessionId || !isSafeSessionId(rawSessionId)) continue;

        const primaryCliId =
          typeof obj.cliSessionId === "string" && obj.cliSessionId.trim()
            ? obj.cliSessionId.trim()
            : null;
        const cliIds = new Set<string>();
        if (primaryCliId) cliIds.add(primaryCliId);
        if (
          typeof obj.lastAssistantCliSessionId === "string" &&
          obj.lastAssistantCliSessionId.trim()
        ) {
          cliIds.add(obj.lastAssistantCliSessionId.trim());
        }
        if (Array.isArray(obj.priorCliSessionIds)) {
          for (const prevId of obj.priorCliSessionIds) {
            if (typeof prevId === "string" && prevId.trim()) {
              cliIds.add(prevId.trim());
            }
          }
        }
        // Only treat files that look like actual Claude Desktop Code sessions
        if (
          !entry.name.startsWith("local_") &&
          cliIds.size === 0 &&
          typeof obj.isArchived !== "boolean"
        ) {
          continue;
        }

        const archivedAtRaw = normalizeEpochMs(obj.archivedAt, 0);
        const archivedAt = archivedAtRaw > 0 ? archivedAtRaw : null;
        const inArchivedIdx = archivedInDir.has(rawSessionId);
        const isArchived =
          obj.isArchived === true ||
          obj.archived === true ||
          archivedAt !== null ||
          inArchivedIdx;
        const createdAt = normalizeEpochMs(
          obj.createdAt,
          Math.round(st.birthtimeMs || st.mtimeMs)
        );
        const updatedAt = Math.max(
          createdAt,
          normalizeEpochMs(
            obj.lastActivityAt ?? obj.updatedAt ?? obj.createdAt,
            Math.round(st.mtimeMs)
          )
        );
        const title =
          typeof obj.title === "string" && obj.title.trim()
            ? obj.title.trim()
            : null;
        const cwd =
          (typeof obj.cwd === "string" && obj.cwd.trim()
            ? obj.cwd.trim()
            : null) ??
          (typeof obj.originCwd === "string" && obj.originCwd.trim()
            ? obj.originCwd.trim()
            : null);
        const model =
          typeof obj.model === "string" && obj.model.trim()
            ? obj.model.trim()
            : null;

        let postTurnSummary: string | null = null;
        if (obj.postTurnSummary && typeof obj.postTurnSummary === "object") {
          const pts = obj.postTurnSummary as Record<string, unknown>;
          const parts = [
            typeof pts.status_category === "string" ? pts.status_category : "",
            typeof pts.status_detail === "string" ? pts.status_detail : "",
            typeof pts.summary === "string" ? pts.summary : "",
          ].filter(Boolean);
          if (parts.length > 0) postTurnSummary = parts.join(" — ");
        }

        const rec: ClaudeDesktopSessionRecord = {
          sessionId: rawSessionId,
          cliSessionId: primaryCliId,
          cliSessionIds: Array.from(cliIds),
          isArchived,
          archivedAt,
          createdAt,
          updatedAt,
          title,
          cwd,
          model,
          postTurnSummary,
          filePath: full,
          fileBytes: st.size,
          indexPath: hasIdx ? idxPath : null,
          inArchivedIdx,
          appFolderName: cand.appFolderName,
          rootDir: resolvedRoot,
          isColocated: cand.isColocated,
        };

        const existingBySid = bySessionId.get(rawSessionId);
        if (!existingBySid || rec.updatedAt >= existingBySid.updatedAt) {
          bySessionId.set(rawSessionId, rec);
        }
        records.push(rec);

        for (const cid of cliIds) {
          const list = byCliId.get(cid) ?? [];
          list.push(rec);
          byCliId.set(cid, list);
        }
      }
    }
  }

  return {
    records: Array.from(bySessionId.values()),
    byCliId,
    bySessionId,
  };
}

function pickBestDesktopRecord(
  list: ClaudeDesktopSessionRecord[] | undefined
): ClaudeDesktopSessionRecord | undefined {
  if (!list || list.length === 0) return undefined;
  let best = list[0];
  for (let i = 1; i < list.length; i += 1) {
    if (list[i].updatedAt >= best.updatedAt) best = list[i];
  }
  return best;
}

function buildDesktopOnlyClaudeSummary(
  rec: ClaudeDesktopSessionRecord,
  activeSessionIds: Set<string>
): SessionSummary {
  const originator =
    rec.isColocated || rec.appFolderName === "Claude"
      ? "claude-desktop"
      : `claude-desktop (${rec.appFolderName})`;
  const isActive =
    activeSessionIds.has(rec.sessionId) ||
    rec.cliSessionIds.some((cid) => activeSessionIds.has(cid));
  return {
    key: makeSessionKey("claude-jsonl", rec.sessionId),
    id: rec.sessionId,
    agent: "claude-code",
    source: "claude-jsonl",
    title: rec.title || rec.sessionId,
    slug: null,
    projectId: rec.cwd || rec.appFolderName,
    directory: rec.cwd,
    gitBranch: null,
    parentId: null,
    parentKey: null,
    childKeys: [],
    isSubagent: false,
    originator,
    isActive,
    version: null,
    model: rec.model,
    timeCreated: rec.createdAt,
    timeUpdated: rec.updatedAt,
    timeArchived: rec.isArchived ? rec.archivedAt ?? rec.updatedAt : null,
    messageCount: rec.postTurnSummary ? 1 : 0,
    partCount: 0,
    eventCount: 0,
    subagentFileCount: 0,
    toolResultFileCount: 0,
    bloatBytes: 0,
    hasDiff: false,
    bytes: {
      session: rec.fileBytes,
      messages: rec.fileBytes,
      parts: 0,
      events: 0,
      diffs: 0,
      subagents: 0,
      toolResults: 0,
      workflows: 0,
      fileHistory: 0,
      total: rec.fileBytes,
    },
    cost: null,
    tokensInput: null,
    tokensOutput: null,
    tokensReasoning: null,
    duplicateInSources: [],
    isMigratedLegacy: false,
  };
}

function buildClaudeSessionSummary(
  claudeDir: string,
  item: DiscoveredClaudeSession,
  indexEntry: ClaudeIndexEntry | undefined,
  activeSessionIds: Set<string>,
  desktopRecords?: ClaudeDesktopSessionRecord[]
): SessionSummary {
  const desktopMeta = pickBestDesktopRecord(desktopRecords);
  const meta = inspectClaudeJsonlMeta(item.jsonlPath, item.jsonlSize);
  const sessionSubdir = path.join(item.projectDirPath, item.id);
  const customTitle = readCustomTitle(sessionSubdir);

  const subagentsInfo = walkCountAndBytes(path.join(sessionSubdir, "subagents"));
  let legacyAgentBytes = 0;
  for (const f of item.legacyAgentFiles) {
    legacyAgentBytes += getFileSizeSafe(f);
  }
  const subagentsBytes = subagentsInfo.bytes + legacyAgentBytes;
  const subagentFileCount = subagentsInfo.files + item.legacyAgentFiles.length;

  const toolResultsInfo = walkCountAndBytes(
    path.join(sessionSubdir, "tool-results")
  );
  const workflowsInfo = walkCountAndBytes(path.join(sessionSubdir, "workflows"));

  // Any extra small metadata files in <uuid>/ (custom-title.json, precompact.json, etc.)
  let extraSubdirBytes = 0;
  for (const e of safeReadDir(sessionSubdir)) {
    if (
      e.isDirectory() &&
      (e.name === "subagents" ||
        e.name === "tool-results" ||
        e.name === "workflows")
    ) {
      continue;
    }
    extraSubdirBytes += walkCountAndBytes(path.join(sessionSubdir, e.name)).bytes;
  }

  let siblingBytes = 0;
  for (const f of item.siblingFiles) {
    siblingBytes += getFileSizeSafe(f);
  }

  const fileHistoryDir = path.join(claudeDir, "file-history", item.id);
  const fileHistoryBytes = getDirectoryBytes(fileHistoryDir);

  const desktopMetaBytes = (desktopRecords ?? []).reduce(
    (sum, r) => sum + r.fileBytes,
    0
  );
  const mainBytes =
    item.jsonlSize + siblingBytes + extraSubdirBytes + desktopMetaBytes;
  const bloatBytes = subagentsBytes + toolResultsInfo.bytes + workflowsInfo.bytes;
  const totalBytes = mainBytes + bloatBytes + fileHistoryBytes;

  const title =
    customTitle ||
    meta.aiTitle ||
    (indexEntry?.summary && indexEntry.summary.trim()) ||
    meta.summary ||
    desktopMeta?.title ||
    cleanPromptPreview(indexEntry?.firstPrompt ?? null) ||
    meta.firstPrompt ||
    cleanPromptPreview(meta.lastPrompt) ||
    item.id;

  const directory =
    meta.cwd ||
    (indexEntry?.projectPath && indexEntry.projectPath.trim()) ||
    null;

  const timeCreated =
    meta.timeCreated ??
    normalizeEpochMs(indexEntry?.created, Math.round(item.birthtimeMs));
  const timeUpdated = Math.max(
    timeCreated,
    meta.timeUpdated ??
      normalizeEpochMs(
        indexEntry?.modified ?? indexEntry?.fileMtime,
        Math.round(item.mtimeMs)
      )
  );

  const messageCount =
    typeof indexEntry?.messageCount === "number" && indexEntry.messageCount > 0
      ? indexEntry.messageCount
      : meta.messageCount;

  const indexArchivedAt = indexEntry?.archivedAt
    ? normalizeEpochMs(indexEntry.archivedAt, 0) || null
    : null;
  const anyDesktopArchived = Boolean(
    desktopRecords?.some((r) => r.isArchived)
  );
  const isArchived =
    indexEntry?.isArchived === true ||
    indexEntry?.archived === true ||
    indexArchivedAt !== null ||
    anyDesktopArchived;
  const timeArchived = isArchived
    ? indexArchivedAt ??
      desktopMeta?.archivedAt ??
      (desktopMeta?.updatedAt && desktopMeta.updatedAt > 0
        ? desktopMeta.updatedAt
        : timeUpdated)
    : null;

  return {
    key: makeSessionKey("claude-jsonl", item.id),
    id: item.id,
    agent: "claude-code",
    source: "claude-jsonl",
    title,
    slug: null,
    projectId: item.projectDirName,
    directory,
    gitBranch: meta.gitBranch ?? indexEntry?.gitBranch ?? null,
    parentId: null,
    parentKey: null,
    childKeys: [],
    isSubagent: Boolean(indexEntry?.isSidechain),
    isActive: activeSessionIds.has(item.id),
    version: meta.version,
    model: meta.model,
    timeCreated,
    timeUpdated,
    timeArchived,
    messageCount,
    partCount: 0,
    eventCount: 0,
    subagentFileCount,
    toolResultFileCount: toolResultsInfo.files,
    bloatBytes,
    hasDiff: fileHistoryBytes > 0,
    bytes: {
      session: extraSubdirBytes,
      messages: mainBytes,
      parts: toolResultsInfo.bytes,
      events: subagentsBytes + workflowsInfo.bytes,
      diffs: fileHistoryBytes,
      subagents: subagentsBytes,
      toolResults: toolResultsInfo.bytes,
      workflows: workflowsInfo.bytes,
      fileHistory: fileHistoryBytes,
      total: totalBytes,
    },
    cost: meta.cost,
    tokensInput: meta.tokensInput,
    tokensOutput: meta.tokensOutput,
    tokensReasoning: meta.tokensReasoning,
    duplicateInSources: [],
    isMigratedLegacy: false,
  };
}

function scanHistoryJsonlOrphans(
  claudeDir: string,
  liveSessionIds: Set<string>
): { count: number; totalLines: number; fileBytes: number } {
  const historyPath = path.join(claudeDir, "history.jsonl");
  const st = safeStat(historyPath);
  if (!st || !st.isFile()) {
    return { count: 0, totalLines: 0, fileBytes: 0 };
  }
  let totalLines = 0;
  let orphaned = 0;
  try {
    const content = fs.readFileSync(historyPath, "utf8");
    for (const line of content.split("\n")) {
      if (!line.trim()) continue;
      totalLines += 1;
      const obj = safeJsonParse<{ sessionId?: string }>(line);
      if (obj?.sessionId && !liveSessionIds.has(obj.sessionId)) {
        orphaned += 1;
      }
    }
  } catch {
    // ignore read error
  }
  return { count: orphaned, totalLines, fileBytes: st.size };
}

export function scanClaudeCode(
  claudeDir: string,
  opts?: { desktopSessionsDir?: string | null }
): {
  overview: ClaudeOverview;
  sessions: SessionSummary[];
} {
  const resolvedDir = path.resolve(claudeDir);
  const dirExists = fs.existsSync(resolvedDir);
  const desktop = discoverClaudeDesktopSessions(
    resolvedDir,
    opts?.desktopSessionsDir
  );
  const exists = dirExists || desktop.records.length > 0;
  const { activeSessionIds, runningProcesses } = dirExists
    ? detectRunningClaude(resolvedDir)
    : { activeSessionIds: new Set<string>(), runningProcesses: [] };

  if (!exists) {
    return {
      overview: {
        dataDir: resolvedDir,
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
      },
      sessions: [],
    };
  }

  const { sessions: discovered, memoryBytes } = dirExists
    ? discoverClaudeSessions(resolvedDir)
    : { sessions: [], memoryBytes: 0 };
  const indexCache = new Map<string, Map<string, ClaudeIndexEntry>>();
  const sessions: SessionSummary[] = [];
  const liveSessionIds = new Set<string>();
  const matchedDesktopSessionIds = new Set<string>();

  let mainJsonlBytes = 0;
  let subagentsBytes = 0;
  let toolResultsBytes = 0;
  let workflowsBytes = 0;
  let subagentFileCount = 0;
  let toolResultFileCount = 0;
  let archivedCount = 0;

  for (const item of discovered) {
    liveSessionIds.add(item.id);
    let idxMap = indexCache.get(item.projectDirPath);
    if (!idxMap) {
      idxMap = loadSessionsIndex(item.projectDirPath);
      indexCache.set(item.projectDirPath, idxMap);
    }
    const linkedDesktop = desktop.byCliId.get(item.id);
    if (linkedDesktop) {
      for (const rec of linkedDesktop) {
        matchedDesktopSessionIds.add(rec.sessionId);
      }
    }
    const summary = buildClaudeSessionSummary(
      resolvedDir,
      item,
      idxMap.get(item.id),
      activeSessionIds,
      linkedDesktop
    );
    sessions.push(summary);
    if (summary.timeArchived !== null) archivedCount += 1;
    mainJsonlBytes += summary.bytes.messages;
    subagentsBytes += summary.bytes.subagents ?? 0;
    toolResultsBytes += summary.bytes.toolResults ?? 0;
    workflowsBytes += summary.bytes.workflows ?? 0;
    subagentFileCount += summary.subagentFileCount ?? 0;
    toolResultFileCount += summary.toolResultFileCount ?? 0;
  }

  // Emit standalone Claude Desktop Code sessions whose CLI .jsonl transcript is no longer on disk
  for (const rec of desktop.records) {
    if (matchedDesktopSessionIds.has(rec.sessionId)) continue;
    const summary = buildDesktopOnlyClaudeSummary(rec, activeSessionIds);
    sessions.push(summary);
    liveSessionIds.add(rec.sessionId);
    for (const cid of rec.cliSessionIds) liveSessionIds.add(cid);
    if (summary.timeArchived !== null) archivedCount += 1;
    mainJsonlBytes += summary.bytes.messages;
  }

  // Orphan audit: session-env/
  let orphanedEnvCount = 0;
  let orphanedEnvBytes = 0;
  const sessionEnvRoot = path.join(resolvedDir, "session-env");
  for (const e of safeReadDir(sessionEnvRoot)) {
    if (!liveSessionIds.has(e.name)) {
      orphanedEnvCount += 1;
      orphanedEnvBytes += walkCountAndBytes(
        path.join(sessionEnvRoot, e.name)
      ).bytes;
    }
  }

  // Orphan audit: file-history/
  let orphanedFhCount = 0;
  let orphanedFhBytes = 0;
  let totalFileHistoryBytes = 0;
  const fileHistoryRoot = path.join(resolvedDir, "file-history");
  for (const e of safeReadDir(fileHistoryRoot)) {
    const b = walkCountAndBytes(path.join(fileHistoryRoot, e.name)).bytes;
    totalFileHistoryBytes += b;
    if (!liveSessionIds.has(e.name)) {
      orphanedFhCount += 1;
      orphanedFhBytes += b;
    }
  }

  const orphanedHistoryLines = scanHistoryJsonlOrphans(
    resolvedDir,
    liveSessionIds
  );

  const pasteCacheBytes = getDirectoryBytes(path.join(resolvedDir, "paste-cache"));
  const shellSnapshotsBytes = getDirectoryBytes(
    path.join(resolvedDir, "shell-snapshots")
  );
  const debugBytes = getDirectoryBytes(path.join(resolvedDir, "debug"));

  const projectsDirBytes =
    mainJsonlBytes + subagentsBytes + toolResultsBytes + workflowsBytes + memoryBytes;

  return {
    overview: {
      dataDir: resolvedDir,
      exists: true,
      projectsDirBytes,
      mainJsonlBytes,
      subagentsBytes,
      toolResultsBytes,
      workflowsBytes,
      memoryBytes,
      fileHistoryBytes: totalFileHistoryBytes,
      sessionCount: sessions.length,
      archivedCount,
      subagentFileCount,
      toolResultFileCount,
      orphanedSessionEnv: { count: orphanedEnvCount, bytes: orphanedEnvBytes },
      orphanedFileHistory: { count: orphanedFhCount, bytes: orphanedFhBytes },
      orphanedHistoryLines,
      auxCacheBytes: {
        pasteCache: pasteCacheBytes,
        shellSnapshots: shellSnapshotsBytes,
        debug: debugBytes,
        total: pasteCacheBytes + shellSnapshotsBytes + debugBytes,
      },
      activeSessionIds: Array.from(activeSessionIds),
      runningProcesses,
      backups: listBackups(resolvedDir, "claude-code"),
    },
    sessions,
  };
}

function findClaudeSessionById(
  claudeDir: string,
  sessionId: string
): DiscoveredClaudeSession | null {
  if (!isSafeSessionId(sessionId)) return null;
  const projectsRoot = path.join(claudeDir, "projects");
  if (!fs.existsSync(projectsRoot)) return null;

  for (const projEntry of safeReadDir(projectsRoot)) {
    if (!projEntry.isDirectory()) continue;
    const projectDirPath = path.join(projectsRoot, projEntry.name);
    const jsonlPath = path.join(projectDirPath, `${sessionId}.jsonl`);
    const st = safeStat(jsonlPath);
    if (!st || !st.isFile()) continue;

    const siblingFiles: string[] = [];
    const legacyAgentFiles: string[] = [];
    for (const e of safeReadDir(projectDirPath)) {
      if (!e.isFile()) continue;
      const full = path.join(projectDirPath, e.name);
      if (
        e.name.startsWith(`${sessionId}.jsonl.superseded`) ||
        e.name.startsWith(`${sessionId}.jsonl.orphaned`)
      ) {
        siblingFiles.push(full);
      } else if (e.name.startsWith("agent-") && e.name.endsWith(".jsonl")) {
        if (readLegacyAgentSessionId(full) === sessionId) {
          legacyAgentFiles.push(full);
        }
      }
    }

    return {
      id: sessionId,
      projectDirName: projEntry.name,
      projectDirPath,
      jsonlPath,
      jsonlSize: st.size,
      mtimeMs: st.mtimeMs,
      birthtimeMs: st.birthtimeMs || st.mtimeMs,
      siblingFiles,
      legacyAgentFiles,
    };
  }
  return null;
}

function normalizeClaudeContentBlocks(
  msgId: string,
  content: unknown,
  toolPartByUseId: Map<string, PeekPart>
): { parts: PeekPart[]; pairedAllToolResults: boolean } {
  const parts: PeekPart[] = [];
  let sawToolResult = false;
  let unpairedToolResult = false;

  if (typeof content === "string") {
    if (content.trim()) {
      parts.push({ id: `${msgId}:text`, type: "text", text: content, raw: content });
    }
    return { parts, pairedAllToolResults: false };
  }

  if (!Array.isArray(content)) {
    return { parts, pairedAllToolResults: false };
  }

  content.forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const rec = item as Record<string, unknown>;
    const bType = typeof rec.type === "string" ? rec.type : "other";
    const partId = `${msgId}:${idx}`;

    if (bType === "text" && typeof rec.text === "string") {
      parts.push({ id: partId, type: "text", text: rec.text, raw: rec });
      return;
    }

    if (bType === "thinking") {
      const text =
        typeof rec.thinking === "string"
          ? rec.thinking
          : typeof rec.text === "string"
          ? rec.text
          : "";
      parts.push({ id: partId, type: "reasoning", text, raw: rec });
      return;
    }

    if (bType === "tool_use") {
      const part: PeekPart = {
        id: partId,
        type: "tool",
        toolName: typeof rec.name === "string" ? rec.name : "tool",
        toolStatus: "invoked",
        toolInput: rec.input,
        raw: rec,
      };
      if (typeof rec.id === "string" && rec.id) {
        toolPartByUseId.set(rec.id, part);
      }
      parts.push(part);
      return;
    }

    if (bType === "tool_result") {
      sawToolResult = true;
      const useId = typeof rec.tool_use_id === "string" ? rec.tool_use_id : "";
      const rawOut = rec.content;
      const outText =
        typeof rawOut === "string"
          ? rawOut
          : Array.isArray(rawOut)
          ? rawOut
              .map((b) =>
                b && typeof b === "object" && typeof (b as Record<string, unknown>).text === "string"
                  ? String((b as Record<string, unknown>).text)
                  : JSON.stringify(b)
              )
              .join("\n")
          : rawOut !== undefined
          ? JSON.stringify(rawOut, null, 2)
          : "";
      const status = rec.is_error ? "error" : "completed";
      const target = useId ? toolPartByUseId.get(useId) : undefined;
      if (target) {
        target.toolOutput = outText.slice(0, 12000);
        target.toolStatus = status;
      } else {
        unpairedToolResult = true;
        parts.push({
          id: partId,
          type: "tool",
          toolName: "tool_result",
          toolStatus: status,
          toolOutput: outText.slice(0, 12000),
          raw: rec,
        });
      }
      return;
    }

    parts.push({
      id: partId,
      type: bType,
      text: typeof rec.text === "string" ? rec.text : undefined,
      raw: rec,
    });
  });

  return {
    parts,
    pairedAllToolResults: sawToolResult && !unpairedToolResult && parts.length === 0,
  };
}

export async function peekClaudeSession(
  claudeDir: string,
  sessionId: string,
  opts?: { desktopSessionsDir?: string | null }
): Promise<SessionDetail | null> {
  if (!isSafeSessionId(sessionId)) return null;
  const resolvedDir = path.resolve(claudeDir);
  const { activeSessionIds } = fs.existsSync(resolvedDir)
    ? detectRunningClaude(resolvedDir)
    : { activeSessionIds: new Set<string>() };
  const desktop = discoverClaudeDesktopSessions(
    resolvedDir,
    opts?.desktopSessionsDir
  );
  const found = findClaudeSessionById(resolvedDir, sessionId);

  if (!found) {
    const rec = desktop.bySessionId.get(sessionId);
    if (!rec) return null;
    const summary = buildDesktopOnlyClaudeSummary(rec, activeSessionIds);
    const messages: PeekMessage[] = [];
    let rawSession: Record<string, unknown> = {
      sessionId: rec.sessionId,
      cliSessionId: rec.cliSessionId,
      appFolderName: rec.appFolderName,
      isArchived: rec.isArchived,
      inArchivedIdx: rec.inArchivedIdx,
      cwd: rec.cwd,
      model: rec.model,
      filePath: rec.filePath,
    };
    try {
      const parsed = safeJsonParse<Record<string, unknown>>(
        fs.readFileSync(rec.filePath, "utf8")
      );
      if (parsed) {
        const compact: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (
            (k === "promptAppendSnapshot" || k === "remoteMcpServersConfig") &&
            JSON.stringify(v).length > 4096
          ) {
            compact[k] = `[omitted large field]`;
          } else {
            compact[k] = v;
          }
        }
        rawSession = compact;
      }
    } catch {
      // keep fallback rawSession
    }

    const summaryLines = [
      rec.postTurnSummary
        ? `Post-turn summary: ${rec.postTurnSummary}`
        : null,
      `Claude Desktop session record (${rec.appFolderName}) — the CLI JSONL transcript (${
        rec.cliSessionId ?? "unknown"
      }) is no longer present in ~/.claude/projects/, but this Desktop metadata record remains on disk.`,
    ].filter((x): x is string => Boolean(x));

    messages.push({
      id: `${rec.sessionId}:summary`,
      role: "system",
      seq: 1,
      timeCreated: rec.updatedAt,
      model: rec.model,
      parts: [
        {
          id: `${rec.sessionId}:summary:0`,
          type: "text",
          text: summaryLines.join("\n\n"),
          raw: { postTurnSummary: rec.postTurnSummary },
        },
      ],
      raw: rawSession,
    });

    const storagePaths: string[] = [rec.filePath];
    if (rec.indexPath && rec.inArchivedIdx) {
      storagePaths.push(rec.indexPath);
    }

    return {
      summary,
      messages,
      messagesTruncated: false,
      diffs: [],
      eventBreakdown: [
        {
          type: `Claude Desktop record (${rec.appFolderName})`,
          count: 1,
          bytes: rec.fileBytes,
        },
      ],
      sampleEvents: [
        {
          seq: 1,
          type: path.basename(rec.filePath),
          timeCreated: rec.updatedAt,
          preview: `${(rec.fileBytes / 1024).toFixed(1)} KB Desktop session metadata${
            rec.isArchived ? " (archived)" : ""
          }`,
        },
      ],
      storagePaths,
      rawSession,
    };
  }

  const linkedDesktop = desktop.byCliId.get(sessionId);
  const idxMap = loadSessionsIndex(found.projectDirPath);
  const summary = buildClaudeSessionSummary(
    resolvedDir,
    found,
    idxMap.get(sessionId),
    activeSessionIds,
    linkedDesktop
  );

  const messages: PeekMessage[] = [];
  let totalChatMessages = 0;
  const toolPartByUseId = new Map<string, PeekPart>();

  // Stream the JSONL transcript line-by-line so 250+ MB files stay fast and low-memory
  const stream = fs.createReadStream(found.jsonlPath, { encoding: "utf8" });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  const SKIP_TYPES = new Set([
    "api-request",
    "api-request-blob",
    "api-request-shape",
    "file-history-snapshot",
    "atis-latch",
    "queue-operation",
    "mode",
    "permission-mode",
    "tools-used",
    "last-prompt",
    "ai-title",
    "cost-state",
    "attachment",
  ]);

  let seq = 0;
  try {
    for await (const line of rl) {
      if (!line || line[0] !== "{") continue;
      // Fast pre-filter before JSON.parse to skip huge api-request-blob lines cleanly
      if (
        line.includes('"type":"api-request') ||
        line.includes('"type":"file-history-snapshot"')
      ) {
        continue;
      }
      const rec = safeJsonParse<Record<string, unknown>>(line);
      if (!rec) continue;
      const type = typeof rec.type === "string" ? rec.type : "";
      if (!type || SKIP_TYPES.has(type)) continue;

      if (type === "user" || type === "assistant" || type === "system") {
        const msgObj =
          rec.message && typeof rec.message === "object"
            ? (rec.message as Record<string, unknown>)
            : null;
        const msgId =
          (typeof rec.uuid === "string" && rec.uuid) || `turn-${seq + 1}`;
        const content =
          msgObj?.content ??
          (typeof rec.content === "string" ? rec.content : undefined);
        const { parts, pairedAllToolResults } = normalizeClaudeContentBlocks(
          msgId,
          content,
          toolPartByUseId
        );
        if (pairedAllToolResults || parts.length === 0) continue;

        seq += 1;
        totalChatMessages += 1;
        const msg: PeekMessage = {
          id: msgId,
          role: type,
          seq,
          timeCreated: normalizeEpochMs(rec.timestamp, 0) || null,
          model:
            (typeof rec.requestedModel === "string" && rec.requestedModel) ||
            (typeof msgObj?.model === "string" && msgObj.model) ||
            null,
          parts,
          raw: {
            type,
            uuid: rec.uuid,
            timestamp: rec.timestamp,
            cwd: rec.cwd,
            gitBranch: rec.gitBranch,
          },
        };
        messages.push(msg);
        if (messages.length > MAX_PEEK_MESSAGES) {
          messages.shift();
        }
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }

  summary.messageCount = totalChatMessages || summary.messageCount;

  // Build companion storage breakdown (displayed nicely in the Events / Storage Breakdown tab)
  const eventBreakdown: EventTypeBreakdown[] = [];
  if (summary.bytes.messages > 0) {
    eventBreakdown.push({
      type: "Main transcript (.jsonl)",
      count: 1 + found.siblingFiles.length,
      bytes: summary.bytes.messages,
    });
  }
  if ((summary.bytes.subagents ?? 0) > 0) {
    eventBreakdown.push({
      type: "subagents/ transcripts",
      count: summary.subagentFileCount ?? 0,
      bytes: summary.bytes.subagents ?? 0,
    });
  }
  if ((summary.bytes.toolResults ?? 0) > 0) {
    eventBreakdown.push({
      type: "tool-results/ spilled outputs",
      count: summary.toolResultFileCount ?? 0,
      bytes: summary.bytes.toolResults ?? 0,
    });
  }
  if ((summary.bytes.workflows ?? 0) > 0) {
    eventBreakdown.push({
      type: "workflows/ state",
      count: 1,
      bytes: summary.bytes.workflows ?? 0,
    });
  }
  if ((summary.bytes.fileHistory ?? 0) > 0) {
    eventBreakdown.push({
      type: "file-history/ checkpoints",
      count: 1,
      bytes: summary.bytes.fileHistory ?? 0,
    });
  }

  // List top subagent files (including nested subagents/workflows/*/) in sampleEvents for quick inspection
  const sampleEvents: SampleEventEntry[] = [];
  const subagentsDir = path.join(found.projectDirPath, sessionId, "subagents");
  const subEntries: Array<{ name: string; bytes: number; mtimeMs: number }> = [];
  if (fs.existsSync(subagentsDir)) {
    const stack = [subagentsDir];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      for (const e of safeReadDir(cur)) {
        const full = path.join(cur, e.name);
        if (e.isDirectory()) {
          stack.push(full);
        } else if (e.isFile() && e.name.endsWith(".jsonl")) {
          const st = safeStat(full);
          if (st) {
            subEntries.push({
              name: path.relative(subagentsDir, full),
              bytes: st.size,
              mtimeMs: st.mtimeMs,
            });
          }
        }
      }
    }
  }
  subEntries.sort((a, b) => b.bytes - a.bytes);
  for (const sub of subEntries.slice(0, 20)) {
    sampleEvents.push({
      seq: null,
      type: sub.name,
      timeCreated: Math.round(sub.mtimeMs),
      preview: `${(sub.bytes / 1024).toFixed(1)} KB subagent transcript`,
    });
  }

  const storagePaths: string[] = [found.jsonlPath];
  const sessionSubdir = path.join(found.projectDirPath, sessionId);
  if (fs.existsSync(sessionSubdir)) storagePaths.push(sessionSubdir);
  const fhDir = path.join(resolvedDir, "file-history", sessionId);
  if (fs.existsSync(fhDir)) storagePaths.push(fhDir);
  const envDir = path.join(resolvedDir, "session-env", sessionId);
  if (fs.existsSync(envDir)) storagePaths.push(envDir);
  if (linkedDesktop) {
    for (const rec of linkedDesktop) {
      if (fs.existsSync(rec.filePath)) storagePaths.push(rec.filePath);
    }
  }

  return {
    summary,
    messages,
    messagesTruncated: totalChatMessages > MAX_PEEK_MESSAGES,
    diffs: [],
    eventBreakdown,
    sampleEvents,
    storagePaths,
    rawSession: {
      sessionId,
      projectDir: found.projectDirName,
      cwd: summary.directory,
      gitBranch: summary.gitBranch,
      version: summary.version,
      model: summary.model,
      isActive: summary.isActive,
      bloatBytes: summary.bloatBytes,
      bytes: summary.bytes,
      storagePaths,
    },
  };
}

function copyIntoBackup(
  src: string,
  claudeDir: string,
  backupDir: string | null
): void {
  if (!backupDir || !fs.existsSync(src)) return;
  const rel = path.relative(claudeDir, src);
  const dest = path.join(backupDir, "claude-code", rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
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

function removeTarget(targetPath: string): { files: number; bytes: number } {
  const info = walkCountAndBytes(targetPath);
  if (info.files === 0 && !fs.existsSync(targetPath)) return { files: 0, bytes: 0 };
  fs.rmSync(targetPath, { recursive: true, force: true });
  return info;
}

function updateSessionsIndexAfterDelete(
  projectDirPath: string,
  removedIds: Set<string>,
  claudeDir: string,
  backupDir: string | null
): void {
  const indexPath = path.join(projectDirPath, "sessions-index.json");
  if (!fs.existsSync(indexPath)) return;
  try {
    const raw = fs.readFileSync(indexPath, "utf8");
    const parsed = safeJsonParse<{
      version?: number;
      entries?: ClaudeIndexEntry[];
    }>(raw);
    if (!parsed || !Array.isArray(parsed.entries)) return;
    const filtered = parsed.entries.filter(
      (e) => !e || !removedIds.has(e.sessionId)
    );
    if (filtered.length === parsed.entries.length) return;
    copyIntoBackup(indexPath, claudeDir, backupDir);
    const tmpPath = `${indexPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(
      tmpPath,
      JSON.stringify({ ...parsed, entries: filtered }, null, 2),
      "utf8"
    );
    fs.renameSync(tmpPath, indexPath);
  } catch {
    // non-fatal
  }
}

function filterHistoryJsonl(
  claudeDir: string,
  shouldRemove: (sessionId: string | undefined) => boolean,
  backupDir: string | null
): { removedLines: number; bytesBefore: number; bytesAfter: number } {
  const historyPath = path.join(claudeDir, "history.jsonl");
  const before = getFileSizeSafe(historyPath);
  if (!fs.existsSync(historyPath)) {
    return { removedLines: 0, bytesBefore: 0, bytesAfter: 0 };
  }

  const lines = fs.readFileSync(historyPath, "utf8").split("\n");
  const kept: string[] = [];
  let removedLines = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    const obj = safeJsonParse<{ sessionId?: string }>(line);
    if (shouldRemove(obj?.sessionId)) {
      removedLines += 1;
    } else {
      kept.push(line);
    }
  }

  if (removedLines === 0) {
    return { removedLines: 0, bytesBefore: before, bytesAfter: before };
  }

  copyIntoBackup(historyPath, claudeDir, backupDir);
  const tmpPath = `${historyPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(
    tmpPath,
    kept.length > 0 ? `${kept.join("\n")}\n` : "",
    "utf8"
  );
  fs.renameSync(tmpPath, historyPath);
  const after = getFileSizeSafe(historyPath);
  return { removedLines, bytesBefore: before, bytesAfter: after };
}

function copyDesktopIntoBackup(
  srcPath: string,
  rec: ClaudeDesktopSessionRecord,
  claudeDir: string,
  backupDir: string | null
): void {
  if (!backupDir || !fs.existsSync(srcPath)) return;
  if (rec.isColocated) {
    copyIntoBackup(srcPath, claudeDir, backupDir);
    return;
  }
  const rel = path.relative(rec.rootDir, srcPath);
  const safeApp = rec.appFolderName.replace(/[^a-zA-Z0-9._-]/g, "_") || "Claude";
  const dest = path.join(
    backupDir,
    "claude-desktop",
    safeApp,
    "claude-code-sessions",
    rel
  );
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(srcPath, dest, { recursive: true });
}

function scrubArchivedSessionsIdx(
  idxPath: string,
  removedSessionIds: Set<string>,
  rec: ClaudeDesktopSessionRecord,
  claudeDir: string,
  backupDir: string | null
): void {
  if (!idxPath || !fs.existsSync(idxPath) || removedSessionIds.size === 0) return;
  try {
    const parsed = safeJsonParse<Record<string, unknown>>(
      fs.readFileSync(idxPath, "utf8")
    );
    if (!parsed || !Array.isArray(parsed.archived)) return;
    const beforeLen = parsed.archived.length;
    const filtered = parsed.archived.filter(
      (id) => typeof id !== "string" || !removedSessionIds.has(id)
    );
    if (filtered.length === beforeLen) return;
    copyDesktopIntoBackup(idxPath, rec, claudeDir, backupDir);
    const tmpPath = `${idxPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(
      tmpPath,
      JSON.stringify({ ...parsed, archived: filtered }),
      "utf8"
    );
    fs.renameSync(tmpPath, idxPath);
  } catch {
    // non-fatal
  }
}

export function deleteClaudeSessions(
  claudeDir: string,
  sessionIds: string[],
  opts: {
    mode?: DeleteMode;
    createBackup?: boolean;
    cleanHistoryJsonl?: boolean;
    forceWhileRunning?: boolean;
    desktopSessionsDir?: string | null;
  } = {}
): {
  deletedIds: string[];
  filesRemoved: number;
  bytesFreed: number;
  backupPath: string | null;
  warnings: string[];
} {
  const resolvedDir = path.resolve(claudeDir);
  const mode: DeleteMode = opts.mode ?? "delete";
  const warnings: string[] = [];

  if (sessionIds.length === 0) {
    return {
      deletedIds: [],
      filesRemoved: 0,
      bytesFreed: 0,
      backupPath: null,
      warnings,
    };
  }

  const desktop = discoverClaudeDesktopSessions(
    resolvedDir,
    opts.desktopSessionsDir
  );
  if (!fs.existsSync(resolvedDir) && desktop.records.length === 0) {
    return {
      deletedIds: [],
      filesRemoved: 0,
      bytesFreed: 0,
      backupPath: null,
      warnings,
    };
  }

  const { activeSessionIds } = fs.existsSync(resolvedDir)
    ? detectRunningClaude(resolvedDir)
    : { activeSessionIds: new Set<string>() };
  const blockedIds = sessionIds.filter((id) => {
    if (activeSessionIds.has(id)) return true;
    const rec = desktop.bySessionId.get(id);
    return Boolean(
      rec && rec.cliSessionIds.some((cid) => activeSessionIds.has(cid))
    );
  });
  if (blockedIds.length > 0 && !opts.forceWhileRunning) {
    throw new Error(
      `Cannot ${mode === "prune_bloat" ? "prune" : "delete"} active Claude Code session${
        blockedIds.length > 1 ? "s" : ""
      } currently running (${blockedIds.join(", ")}). Close that Claude session first, or enable force override.`
    );
  }

  const backupPath =
    opts.createBackup !== false
      ? createBackupDir(
          resolvedDir,
          mode === "prune_bloat" ? "claude-prune" : "claude-delete"
        )
      : null;

  const deletedIds: string[] = [];
  let filesRemoved = 0;
  let bytesFreed = 0;
  const touchedProjectDirs = new Map<string, Set<string>>();
  const touchedArchivedIdx = new Map<
    string,
    { ids: Set<string>; rec: ClaudeDesktopSessionRecord }
  >();
  const removedDesktopPaths = new Set<string>();

  const removeDesktopRecord = (rec: ClaudeDesktopSessionRecord) => {
    if (removedDesktopPaths.has(rec.filePath)) return false;
    if (!fs.existsSync(rec.filePath)) return false;
    copyDesktopIntoBackup(rec.filePath, rec, resolvedDir, backupPath);
    const res = removeTarget(rec.filePath);
    filesRemoved += res.files;
    bytesFreed += res.bytes;
    removedDesktopPaths.add(rec.filePath);
    if (rec.indexPath) {
      const entry = touchedArchivedIdx.get(rec.indexPath) ?? {
        ids: new Set<string>(),
        rec,
      };
      entry.ids.add(rec.sessionId);
      touchedArchivedIdx.set(rec.indexPath, entry);
    }
    return true;
  };

  for (const id of Array.from(new Set(sessionIds))) {
    if (!isSafeSessionId(id)) {
      warnings.push(`Skipped invalid Claude session ID: ${id}`);
      continue;
    }
    const found = findClaudeSessionById(resolvedDir, id);
    if (!found) {
      const desktopRec = desktop.bySessionId.get(id);
      if (!desktopRec) {
        warnings.push(`Claude session not found: ${id}`);
        continue;
      }
      if (mode === "prune_bloat") {
        warnings.push(`No subagent/tool-result bloat found for ${id}`);
        continue;
      }
      if (removeDesktopRecord(desktopRec)) {
        deletedIds.push(id);
      }
      continue;
    }

    const sessionSubdir = path.join(found.projectDirPath, id);

    if (mode === "prune_bloat") {
      // Non-destructive bloat trim: remove subagents/, tool-results/, workflows/, and legacy root agent-*.jsonl
      // Keep main <uuid>.jsonl, custom-title.json, file-history/, and session-env/ intact!
      let prunedAny = false;
      for (const sub of ["subagents", "tool-results", "workflows"]) {
        const target = path.join(sessionSubdir, sub);
        if (fs.existsSync(target)) {
          copyIntoBackup(target, resolvedDir, backupPath);
          const res = removeTarget(target);
          filesRemoved += res.files;
          bytesFreed += res.bytes;
          prunedAny = true;
        }
      }
      for (const legacyAgent of found.legacyAgentFiles) {
        if (fs.existsSync(legacyAgent)) {
          copyIntoBackup(legacyAgent, resolvedDir, backupPath);
          const res = removeTarget(legacyAgent);
          filesRemoved += res.files;
          bytesFreed += res.bytes;
          prunedAny = true;
        }
      }
      // Clean empty sessionSubdir if nothing remains inside
      if (fs.existsSync(sessionSubdir) && safeReadDir(sessionSubdir).length === 0) {
        try {
          fs.rmdirSync(sessionSubdir);
        } catch {
          // ignore
        }
      }
      if (prunedAny) {
        deletedIds.push(id);
      } else {
        warnings.push(`No subagent/tool-result bloat found for ${id}`);
      }
      continue;
    }

    // Full per-session cleanup
    const targets: string[] = [
      found.jsonlPath,
      ...found.siblingFiles,
      ...found.legacyAgentFiles,
      sessionSubdir,
      path.join(resolvedDir, "file-history", id),
      path.join(resolvedDir, "session-env", id),
      path.join(resolvedDir, "tasks", id),
      path.join(resolvedDir, "debug", `${id}.txt`),
    ];

    // Match todos/<uuid>* files (e.g., <uuid>-agent-<agentId>.json)
    const todosDir = path.join(resolvedDir, "todos");
    for (const e of safeReadDir(todosDir)) {
      if (e.name.startsWith(id)) {
        targets.push(path.join(todosDir, e.name));
      }
    }

    for (const target of targets) {
      if (!fs.existsSync(target)) continue;
      copyIntoBackup(target, resolvedDir, backupPath);
      const res = removeTarget(target);
      filesRemoved += res.files;
      bytesFreed += res.bytes;
    }

    // Also remove linked Claude Desktop local_*.json record so deleted sessions don't stay stuck in Desktop UI
    const linkedDesktop = desktop.byCliId.get(id);
    if (linkedDesktop) {
      for (const rec of linkedDesktop) {
        if (rec.cliSessionId === id) {
          removeDesktopRecord(rec);
        }
      }
    }

    deletedIds.push(id);
    const set = touchedProjectDirs.get(found.projectDirPath) ?? new Set<string>();
    set.add(id);
    touchedProjectDirs.set(found.projectDirPath, set);
  }

  if (mode === "delete" && deletedIds.length > 0) {
    for (const [idxPath, { ids, rec }] of touchedArchivedIdx.entries()) {
      scrubArchivedSessionsIdx(idxPath, ids, rec, resolvedDir, backupPath);
    }
    // Update sessions-index.json if present & remove strictly empty project folders (NEVER touching memory/)
    for (const [projPath, removedSet] of touchedProjectDirs.entries()) {
      updateSessionsIndexAfterDelete(projPath, removedSet, resolvedDir, backupPath);
      if (safeReadDir(projPath).length === 0) {
        try {
          fs.rmdirSync(projPath);
        } catch {
          // ignore if non-empty (e.g., contains memory/)
        }
      }
    }

    if (opts.cleanHistoryJsonl) {
      const removedSet = new Set(deletedIds);
      const histRes = filterHistoryJsonl(
        resolvedDir,
        (sid) => Boolean(sid && removedSet.has(sid)),
        backupPath
      );
      bytesFreed += Math.max(0, histRes.bytesBefore - histRes.bytesAfter);
    }
  }

  if (deletedIds.length === 0) {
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

export function runClaudeMaintenance(
  claudeDir: string,
  req: MaintenanceRequest
): MaintenanceResult {
  const resolvedDir = path.resolve(claudeDir);
  if (!fs.existsSync(resolvedDir)) {
    throw new Error(`Claude Code directory not found at ${resolvedDir}`);
  }

  const scan = scanClaudeCode(resolvedDir);
  const liveSessionIds = new Set(scan.sessions.map((s) => s.id));

  if (req.action === "claude_purge_orphaned_env") {
    const envRoot = path.join(resolvedDir, "session-env");
    const orphans = safeReadDir(envRoot).filter((e) => !liveSessionIds.has(e.name));
    if (orphans.length === 0) {
      return {
        action: req.action,
        message: "No orphaned session-env/ directories found.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }
    const before = getDirectoryBytes(envRoot);
    const backupPath =
      req.createBackup === true
        ? createBackupDir(resolvedDir, "claude-orphan-env")
        : null;
    let removed = 0;
    let freed = 0;
    for (const e of orphans) {
      const full = path.join(envRoot, e.name);
      copyIntoBackup(full, resolvedDir, backupPath);
      const res = removeTarget(full);
      removed += 1;
      freed += res.bytes;
    }
    const after = getDirectoryBytes(envRoot);
    return {
      action: req.action,
      message: `Purged ${removed} orphaned session-env/ entries.`,
      bytesBefore: before,
      bytesAfter: after,
      bytesFreed: Math.max(freed, before - after),
      itemsRemoved: removed,
      backupPath,
    };
  }

  if (req.action === "claude_purge_orphaned_file_history") {
    const fhRoot = path.join(resolvedDir, "file-history");
    const orphans = safeReadDir(fhRoot).filter((e) => !liveSessionIds.has(e.name));
    if (orphans.length === 0) {
      return {
        action: req.action,
        message: "No orphaned file-history/ checkpoints found.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }
    const before = getDirectoryBytes(fhRoot);
    const backupPath =
      req.createBackup !== false
        ? createBackupDir(resolvedDir, "claude-orphan-file-history")
        : null;
    let removed = 0;
    let freed = 0;
    for (const e of orphans) {
      const full = path.join(fhRoot, e.name);
      copyIntoBackup(full, resolvedDir, backupPath);
      const res = removeTarget(full);
      removed += 1;
      freed += res.bytes;
    }
    const after = getDirectoryBytes(fhRoot);
    return {
      action: req.action,
      message: `Purged ${removed} orphaned file-history/ folders.`,
      bytesBefore: before,
      bytesAfter: after,
      bytesFreed: Math.max(freed, before - after),
      itemsRemoved: removed,
      backupPath,
    };
  }

  if (req.action === "claude_purge_orphaned_history") {
    const backupPath =
      req.createBackup !== false
        ? createBackupDir(resolvedDir, "claude-orphan-history")
        : null;
    const res = filterHistoryJsonl(
      resolvedDir,
      (sid) => Boolean(sid && !liveSessionIds.has(sid)),
      backupPath
    );
    if (res.removedLines === 0) {
      cleanupEmptyBackupDir(backupPath);
    }
    return {
      action: req.action,
      message:
        res.removedLines > 0
          ? `Pruned ${res.removedLines.toLocaleString()} orphaned prompt entries from history.jsonl.`
          : "No orphaned lines found in history.jsonl.",
      bytesBefore: res.bytesBefore,
      bytesAfter: res.bytesAfter,
      bytesFreed: Math.max(0, res.bytesBefore - res.bytesAfter),
      itemsRemoved: res.removedLines,
      backupPath: res.removedLines > 0 ? backupPath : null,
    };
  }

  if (req.action === "claude_purge_aux_caches") {
    const dirs = ["paste-cache", "shell-snapshots", "debug"];
    const before = dirs.reduce(
      (sum, d) => sum + getDirectoryBytes(path.join(resolvedDir, d)),
      0
    );
    let removed = 0;
    for (const d of dirs) {
      const fullDir = path.join(resolvedDir, d);
      for (const e of safeReadDir(fullDir)) {
        fs.rmSync(path.join(fullDir, e.name), { recursive: true, force: true });
        removed += 1;
      }
    }
    const after = dirs.reduce(
      (sum, d) => sum + getDirectoryBytes(path.join(resolvedDir, d)),
      0
    );
    return {
      action: req.action,
      message: `Cleared ${removed} cached items from paste-cache/, shell-snapshots/, and debug/.`,
      bytesBefore: before,
      bytesAfter: after,
      bytesFreed: Math.max(0, before - after),
      itemsRemoved: removed,
      backupPath: null,
    };
  }

  if (req.action === "claude_prune_all_bloat") {
    const activeSet = new Set(scan.overview.activeSessionIds);
    const eligibleIds = scan.sessions
      .filter(
        (s) =>
          (s.bloatBytes ?? 0) > 0 &&
          (req.forceWhileRunning || !activeSet.has(s.id))
      )
      .map((s) => s.id);
    if (eligibleIds.length === 0) {
      return {
        action: req.action,
        message: "No prunable subagent or tool-result bloat found.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }
    const before =
      scan.overview.subagentsBytes +
      scan.overview.toolResultsBytes +
      scan.overview.workflowsBytes;
    const res = deleteClaudeSessions(resolvedDir, eligibleIds, {
      mode: "prune_bloat",
      createBackup: req.createBackup,
      forceWhileRunning: req.forceWhileRunning,
    });
    const after = Math.max(0, before - res.bytesFreed);
    return {
      action: req.action,
      message: `Pruned subagent & tool-result bloat across ${res.deletedIds.length} Claude Code session${
        res.deletedIds.length === 1 ? "" : "s"
      } (main transcripts preserved).`,
      bytesBefore: before,
      bytesAfter: after,
      bytesFreed: res.bytesFreed,
      itemsRemoved: res.filesRemoved,
      backupPath: res.backupPath,
    };
  }

  throw new Error(`Unsupported Claude Code maintenance action: ${String(req.action)}`);
}
