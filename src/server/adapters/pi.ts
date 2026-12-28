import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  isSafeSessionId,
  makeSessionKey,
  type EventTypeBreakdown,
  type MaintenanceAction,
  type MaintenanceResult,
  type PeekDiffEntry,
  type PeekMessage,
  type PeekPart,
  type PiOverview,
  type RunningProcessInfo,
  type SampleEventEntry,
  type SessionDetail,
  type SessionSummary,
} from "../../shared/types.js";
import {
  BACKUPS_DIR_NAME,
  LEGACY_BACKUPS_DIR_NAMES,
  createBackupDir,
  expandUserPath,
  getDirectoryBytesCached,
  getFileSizeSafe,
  listBackups,
  resolveDefaultPiDir,
} from "../safety.js";

const MAX_PEEK_MESSAGES = 250;
const MAX_PARSE_BYTES = 128 * 1024 * 1024;
const SKIP_DIR_NAMES = new Set<string>([
  BACKUPS_DIR_NAME,
  ...LEGACY_BACKUPS_DIR_NAMES,
]);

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

function safeLstat(filePath: string): fs.Stats | null {
  try {
    return fs.lstatSync(filePath);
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

function parseIsoMs(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  if (typeof raw !== "string" || !raw.trim()) return 0;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Fallback decoder for Pi encoded project directories (`--Users-dev-projects-app--`)
 * when a legacy session header omits `cwd`.
 */
function decodeEncodedCwdFallback(encodedDirName: string): string | null {
  if (!encodedDirName.startsWith("--") || !encodedDirName.endsWith("--")) {
    return null;
  }
  const inner = encodedDirName.slice(2, -2);
  if (!inner) return null;
  // Windows drive encoding (e.g. `C--Users-foo` -> `C:/Users/foo`)
  if (/^[A-Za-z]--/.test(inner)) {
    return `${inner[0]}:/${inner.slice(3).replace(/-/g, "/")}`;
  }
  return `/${inner.replace(/-/g, "/")}`;
}

/**
 * Normalize the configured Pi directory:
 * - Default is `$PI_CODING_AGENT_DIR` or `~/.pi/agent`.
 * - If a user passes `~/.pi` (containing `agent/` and no direct `sessions/` or `settings.json`),
 *   resolve transparently to `<dir>/agent`.
 */
export function normalizePiAgentDir(piDir: string): string {
  const resolved = path.resolve(piDir);
  const hasDirectAgentFiles =
    fs.existsSync(path.join(resolved, "sessions")) ||
    fs.existsSync(path.join(resolved, "settings.json")) ||
    fs.existsSync(path.join(resolved, "auth.json"));
  const nestedAgent = path.join(resolved, "agent");
  if (!hasDirectAgentFiles && fs.existsSync(nestedAgent)) {
    const st = safeStat(nestedAgent);
    if (st?.isDirectory()) return nestedAgent;
  }
  return resolved;
}

interface PiRoots {
  agentDir: string;
  defaultSessionsDir: string;
  customSessionsDir: string | null;
  scanRoots: string[];
}

function resolvePiRoots(piDir: string): PiRoots {
  const agentDir = normalizePiAgentDir(piDir);
  const defaultSessionsDir = path.join(agentDir, "sessions");
  let customSessionsDir: string | null = null;

  // Read `sessionDir` from `<agentDir>/settings.json` when present
  const settingsPath = path.join(agentDir, "settings.json");
  if (fs.existsSync(settingsPath)) {
    try {
      const parsed = safeJsonParse<Record<string, unknown>>(
        fs.readFileSync(settingsPath, "utf8")
      );
      if (typeof parsed?.sessionDir === "string" && parsed.sessionDir.trim()) {
        const raw = parsed.sessionDir.trim();
        customSessionsDir =
          raw.startsWith("~") || path.isAbsolute(raw)
            ? expandUserPath(raw)
            : path.resolve(agentDir, raw);
      }
    } catch {
      // ignore unreadable settings.json
    }
  }

  // Honor PI_CODING_AGENT_SESSION_DIR only when scanning the default agent dir
  const defaultAgentDir = path.resolve(resolveDefaultPiDir());
  const envSessionDir = process.env.PI_CODING_AGENT_SESSION_DIR?.trim();
  if (envSessionDir && agentDir === defaultAgentDir) {
    customSessionsDir = expandUserPath(envSessionDir);
  }

  const scanRoots: string[] = [];
  const addRoot = (dir: string | null) => {
    if (!dir) return;
    const resolved = path.resolve(dir);
    if (!scanRoots.includes(resolved) && fs.existsSync(resolved)) {
      scanRoots.push(resolved);
    }
  };

  addRoot(defaultSessionsDir);
  if (customSessionsDir && path.resolve(customSessionsDir) !== path.resolve(defaultSessionsDir)) {
    addRoot(customSessionsDir);
  }
  // If user pointed directly at a flat or encoded sessions folder (no `sessions/` subdir)
  if (!fs.existsSync(defaultSessionsDir) && fs.existsSync(agentDir)) {
    const directEntries = safeReadDir(agentDir);
    const looksLikeSessionsRoot = directEntries.some(
      (e) =>
        (e.isFile() && e.name.endsWith(".jsonl")) ||
        (e.isDirectory() && e.name.startsWith("--") && e.name.endsWith("--"))
    );
    if (looksLikeSessionsRoot) {
      addRoot(agentDir);
    }
  }

  return {
    agentDir,
    defaultSessionsDir,
    customSessionsDir,
    scanRoots,
  };
}

export function emptyPiOverview(dataDir?: string | null): PiOverview {
  const resolved =
    dataDir && dataDir.trim().length > 0
      ? normalizePiAgentDir(dataDir)
      : "";
  return {
    dataDir: resolved,
    sessionsDir: resolved ? path.join(resolved, "sessions") : "",
    exists: false,
    sessionCount: 0,
    projectDirCount: 0,
    emptyProjectDirCount: 0,
    branchedSessionCount: 0,
    compactedSessionCount: 0,
    forkedSessionCount: 0,
    sessionsDirBytes: 0,
    debugLogBytes: 0,
    packagesAndBinBytes: 0,
    activeSessionIds: [],
    runningProcesses: [],
    backups: [],
  };
}

export function detectRunningPi(): RunningProcessInfo[] {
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
      // Do not skip process.ppid in case TrajPrune is launched from inside Pi
      if (!Number.isFinite(pid) || pid === ownPid) continue;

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

      const tokens = cmd.split(/\s+/);
      const firstToken = tokens[0] ?? "";
      const base = path.basename(firstToken).toLowerCase();
      const secondToken = tokens[1] ?? "";
      const secondBase = path.basename(secondToken).toLowerCase();

      const isPiDirect = base === "pi" || base === "pi.exe";
      const isPiPackage =
        lower.includes("pi-coding-agent/") ||
        lower.includes("pi-coding-agent\\");
      const isRuntimeRunningPiBin =
        (base === "node" || base === "bun") &&
        (secondBase === "pi" || secondBase === "pi.js");

      if (isPiDirect || isPiPackage || isRuntimeRunningPiBin) {
        matches.push({
          pid,
          command: cmd.slice(0, 180),
          agent: "pi",
        });
      }
    }

    return matches;
  } catch {
    return [];
  }
}

interface DiscoveredPiFile {
  filePath: string;
  rootDir: string;
  encodedDirName: string | null;
  size: number;
  mtimeMs: number;
  birthtimeMs: number;
}

function isDirEffectivelyEmpty(dirPath: string): boolean {
  const entries = safeReadDir(dirPath);
  if (entries.length === 0) return true;
  return entries.every((e) => e.isFile() && e.name === ".DS_Store");
}

function discoverPiSessionFiles(roots: PiRoots): {
  files: DiscoveredPiFile[];
  projectDirCount: number;
  emptyProjectDirs: string[];
} {
  const files: DiscoveredPiFile[] = [];
  const seenPaths = new Set<string>();
  const emptyProjectDirs: string[] = [];
  let projectDirCount = 0;

  for (const rootDir of roots.scanRoots) {
    const isDefaultSessions =
      path.resolve(rootDir) === path.resolve(roots.defaultSessionsDir);

    for (const entry of safeReadDir(rootDir)) {
      if (SKIP_DIR_NAMES.has(entry.name)) continue;
      const fullPath = path.join(rootDir, entry.name);

      if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        const resolved = path.resolve(fullPath);
        if (seenPaths.has(resolved)) continue;
        const st = safeStat(resolved);
        if (!st) continue;
        seenPaths.add(resolved);
        files.push({
          filePath: resolved,
          rootDir,
          encodedDirName: null,
          size: st.size,
          mtimeMs: Math.round(st.mtimeMs),
          birthtimeMs: Math.round(st.birthtimeMs || st.mtimeMs),
        });
      } else if (entry.isDirectory()) {
        const isEncodedProjDir =
          entry.name.startsWith("--") && entry.name.endsWith("--");
        if (!isDefaultSessions && !isEncodedProjDir) continue;
        if (isDefaultSessions) projectDirCount += 1;

        let jsonlCount = 0;
        for (const child of safeReadDir(fullPath)) {
          if (!child.isFile() || !child.name.endsWith(".jsonl")) continue;
          const childPath = path.resolve(path.join(fullPath, child.name));
          if (seenPaths.has(childPath)) continue;
          const st = safeStat(childPath);
          if (!st) continue;
          seenPaths.add(childPath);
          jsonlCount += 1;
          files.push({
            filePath: childPath,
            rootDir,
            encodedDirName: entry.name,
            size: st.size,
            mtimeMs: Math.round(st.mtimeMs),
            birthtimeMs: Math.round(st.birthtimeMs || st.mtimeMs),
          });
        }

        if (jsonlCount === 0 && isDirEffectivelyEmpty(fullPath)) {
          emptyProjectDirs.push(fullPath);
        }
      }
    }
  }

  return { files, projectDirCount, emptyProjectDirs };
}

function extractTextFromPiContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const blk of content) {
    if (typeof blk === "string") {
      if (blk.trim()) parts.push(blk);
    } else if (blk && typeof blk === "object") {
      const b = blk as Record<string, unknown>;
      if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
        parts.push(b.text);
      } else if (b.type === "image") {
        const mime =
          typeof b.mimeType === "string" ? b.mimeType : "image";
        const approxKb =
          typeof b.data === "string"
            ? Math.max(1, Math.round((b.data.length * 0.75) / 1024))
            : null;
        parts.push(
          approxKb ? `[image: ${mime}, ~${approxKb} KB]` : `[image: ${mime}]`
        );
      }
    }
  }
  return parts.join("\n");
}

interface UsageTotals {
  input: number;
  output: number;
  reasoning: number;
  cost: number;
  hasAnyTokens: boolean;
  hasAnyCost: boolean;
}

function accumulateUsage(totals: UsageTotals, rawUsage: unknown): void {
  if (!rawUsage || typeof rawUsage !== "object") return;
  const u = rawUsage as Record<string, unknown>;
  const input = Number(u.input ?? 0);
  const cacheRead = Number(u.cacheRead ?? 0);
  const cacheWrite = Number(u.cacheWrite ?? 0);
  const output = Number(u.output ?? 0);
  const reasoning = Number(u.reasoning ?? 0);

  if (
    Number.isFinite(input) &&
    Number.isFinite(cacheRead) &&
    Number.isFinite(cacheWrite) &&
    input + cacheRead + cacheWrite > 0
  ) {
    totals.input += input + cacheRead + cacheWrite;
    totals.hasAnyTokens = true;
  }
  if (Number.isFinite(output) && output > 0) {
    // Per Pi's message-types.md, `reasoning` is already included in `output`.
    totals.output += output;
    totals.hasAnyTokens = true;
  }
  if (Number.isFinite(reasoning) && reasoning > 0) {
    totals.reasoning += reasoning;
    totals.hasAnyTokens = true;
  }

  const costObj =
    u.cost && typeof u.cost === "object"
      ? (u.cost as Record<string, unknown>)
      : null;
  const totalCost = Number(costObj?.total ?? 0);
  if (Number.isFinite(totalCost) && totalCost > 0) {
    totals.cost += totalCost;
    totals.hasAnyCost = true;
  }
}

interface ParsedPiSessionMeta {
  id: string;
  version: number;
  cwd: string | null;
  parentSession: string | null;
  title: string;
  model: string | null;
  thinkingLevel: string | null;
  timeCreated: number;
  timeUpdated: number;
  messageCount: number;
  partCount: number;
  entryCount: number;
  branchCount: number;
  compactionCount: number;
  labelCount: number;
  hasDiff: boolean;
  bytesMessages: number;
  bytesParts: number;
  bytesMeta: number;
  tokensInput: number | null;
  tokensOutput: number | null;
  tokensReasoning: number | null;
  cost: number | null;
}

function parsePiSessionFileSummary(
  file: DiscoveredPiFile
): ParsedPiSessionMeta | null {
  if (file.size === 0 || file.size > MAX_PARSE_BYTES) return null;
  let text: string;
  try {
    text = fs.readFileSync(file.filePath, "utf8");
  } catch {
    return null;
  }

  let header: Record<string, unknown> | null = null;
  let sessionName: string | null = null;
  let firstUserText: string | null = null;
  let latestModel: string | null = null;
  let latestThinkingLevel: string | null = null;
  let lastActivityMs = 0;

  let messageCount = 0;
  let partCount = 0;
  let entryCount = 0;
  let compactionCount = 0;
  let labelCount = 0;
  let hasDiff = false;
  let bytesMessages = 0;
  let bytesParts = 0;
  let bytesMeta = 0;

  const entryIds = new Set<string>();
  const parentRefCounts = new Map<string, number>();
  let rootEntryCount = 0;

  const usageTotals: UsageTotals = {
    input: 0,
    output: 0,
    reasoning: 0,
    cost: 0,
    hasAnyTokens: false,
    hasAnyCost: false,
  };

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const entry = safeJsonParse<Record<string, unknown>>(line);
    if (!entry) continue;

    const lineBytes = Buffer.byteLength(line, "utf8") + 1;

    if (!header) {
      if (entry.type !== "session" || typeof entry.id !== "string") {
        return null;
      }
      header = entry;
      bytesMeta += lineBytes;
      continue;
    }

    entryCount += 1;
    const eid = typeof entry.id === "string" ? entry.id : "";
    if (eid) {
      entryIds.add(eid);
      const pid = typeof entry.parentId === "string" ? entry.parentId : null;
      if (pid === null) {
        rootEntryCount += 1;
      } else {
        parentRefCounts.set(pid, (parentRefCounts.get(pid) ?? 0) + 1);
      }
    }

    const entryTs = parseIsoMs(entry.timestamp);
    const evType = String(entry.type ?? "");

    if (evType === "session_info") {
      bytesMeta += lineBytes;
      const rawName = typeof entry.name === "string" ? entry.name.trim() : "";
      sessionName = rawName || null;
      continue;
    }

    if (evType === "model_change") {
      bytesMeta += lineBytes;
      const provider = typeof entry.provider === "string" ? entry.provider : "";
      const modelId = typeof entry.modelId === "string" ? entry.modelId : "";
      if (modelId) {
        latestModel = provider ? `${provider}/${modelId}` : modelId;
      }
      continue;
    }

    if (evType === "thinking_level_change") {
      bytesMeta += lineBytes;
      if (typeof entry.thinkingLevel === "string" && entry.thinkingLevel) {
        latestThinkingLevel = entry.thinkingLevel;
      }
      continue;
    }

    if (evType === "usage") {
      bytesMeta += lineBytes;
      accumulateUsage(usageTotals, entry.usage);
      continue;
    }

    if (evType === "compaction") {
      bytesMeta += lineBytes;
      compactionCount += 1;
      accumulateUsage(usageTotals, entry.usage);
      if (entryTs > lastActivityMs) lastActivityMs = entryTs;
      continue;
    }

    if (evType === "branch_summary") {
      bytesMeta += lineBytes;
      accumulateUsage(usageTotals, entry.usage);
      if (entryTs > lastActivityMs) lastActivityMs = entryTs;
      continue;
    }

    if (evType === "label") {
      bytesMeta += lineBytes;
      if (typeof entry.label === "string" && entry.label.trim()) {
        labelCount += 1;
      }
      continue;
    }

    if (evType === "custom_message") {
      bytesMessages += lineBytes;
      messageCount += 1;
      partCount += 1;
      if (entryTs > lastActivityMs) lastActivityMs = entryTs;
      continue;
    }

    if (evType === "message") {
      const msg =
        entry.message && typeof entry.message === "object"
          ? (entry.message as Record<string, unknown>)
          : null;
      if (!msg) {
        bytesMeta += lineBytes;
        continue;
      }

      const role = String(msg.role ?? "");
      const msgTs = parseIsoMs(msg.timestamp) || entryTs;

      if (role === "system") {
        bytesParts += lineBytes;
        continue;
      }

      if (role === "toolResult") {
        bytesParts += lineBytes;
        partCount += 1;
        accumulateUsage(usageTotals, msg.usage);
        if (
          msg.details &&
          typeof msg.details === "object" &&
          typeof (msg.details as Record<string, unknown>).diff === "string"
        ) {
          hasDiff = true;
        }
        continue;
      }

      if (role === "user") {
        bytesMessages += lineBytes;
        messageCount += 1;
        partCount += Array.isArray(msg.content) ? msg.content.length : 1;
        if (msgTs > lastActivityMs) lastActivityMs = msgTs;
        if (!firstUserText) {
          const txt = extractTextFromPiContent(msg.content).trim();
          if (txt) firstUserText = txt;
        }
        continue;
      }

      if (role === "assistant") {
        bytesMessages += lineBytes;
        messageCount += 1;
        if (msgTs > lastActivityMs) lastActivityMs = msgTs;
        const provider = typeof msg.provider === "string" ? msg.provider : "";
        const model =
          typeof msg.model === "string"
            ? msg.model
            : typeof msg.responseModel === "string"
            ? msg.responseModel
            : "";
        if (model) {
          latestModel = provider ? `${provider}/${model}` : model;
        }
        if (typeof msg.thinkingLevel === "string" && msg.thinkingLevel) {
          latestThinkingLevel = msg.thinkingLevel;
        }
        accumulateUsage(usageTotals, msg.usage);

        if (Array.isArray(msg.content)) {
          partCount += msg.content.length;
          for (const blk of msg.content) {
            if (
              blk &&
              typeof blk === "object" &&
              (blk as Record<string, unknown>).type === "toolCall"
            ) {
              const name = String(
                (blk as Record<string, unknown>).name ?? ""
              ).toLowerCase();
              if (name === "edit") hasDiff = true;
            }
          }
        }
        continue;
      }

      if (role === "bashExecution") {
        bytesMessages += lineBytes;
        messageCount += 1;
        partCount += 1;
        if (msgTs > lastActivityMs) lastActivityMs = msgTs;
        continue;
      }

      if (role === "custom" || role === "hookMessage") {
        bytesMessages += lineBytes;
        messageCount += 1;
        partCount += 1;
        if (msgTs > lastActivityMs) lastActivityMs = msgTs;
        continue;
      }

      bytesMeta += lineBytes;
      continue;
    }

    bytesMeta += lineBytes;
  }

  if (!header) return null;
  const id = String(header.id ?? "").trim();
  if (!isSafeSessionId(id)) return null;

  const version =
    typeof header.version === "number" && Number.isFinite(header.version)
      ? header.version
      : 1;
  const rawCwd = typeof header.cwd === "string" ? header.cwd.trim() : "";
  const cwd =
    rawCwd ||
    (file.encodedDirName ? decodeEncodedCwdFallback(file.encodedDirName) : null);
  const parentSession =
    typeof header.parentSession === "string" && header.parentSession.trim()
      ? header.parentSession.trim()
      : null;

  // Compute branch count: number of leaf entries in v2/v3 trees (minimum 1)
  let branchCount = 1;
  if (version >= 2 && entryIds.size > 0) {
    let leaves = 0;
    for (const eid of entryIds) {
      if (!parentRefCounts.has(eid)) leaves += 1;
    }
    branchCount = Math.max(1, leaves, rootEntryCount > 1 ? rootEntryCount : 1);
  }

  const headerCreatedMs = parseIsoMs(header.timestamp);
  const timeUpdated = Math.max(headerCreatedMs, lastActivityMs, file.mtimeMs);
  const candidateCreated =
    headerCreatedMs > 0
      ? headerCreatedMs
      : file.birthtimeMs > 0 && file.birthtimeMs <= timeUpdated
      ? file.birthtimeMs
      : timeUpdated;
  const timeCreated = Math.min(candidateCreated, timeUpdated);

  const title = cleanTitle(
    sessionName || firstUserText,
    `Pi Session ${id.slice(0, 8)}`
  );

  return {
    id,
    version,
    cwd,
    parentSession,
    title,
    model: latestModel,
    thinkingLevel: latestThinkingLevel,
    timeCreated,
    timeUpdated,
    messageCount,
    partCount,
    entryCount,
    branchCount,
    compactionCount,
    labelCount,
    hasDiff,
    bytesMessages,
    bytesParts,
    bytesMeta,
    tokensInput: usageTotals.hasAnyTokens ? usageTotals.input : null,
    tokensOutput: usageTotals.hasAnyTokens ? usageTotals.output : null,
    tokensReasoning:
      usageTotals.reasoning > 0 ? usageTotals.reasoning : null,
    cost: usageTotals.hasAnyCost ? usageTotals.cost : null,
  };
}

function getPiDebugLogFiles(agentDir: string): Array<{ filePath: string; bytes: number }> {
  const out: Array<{ filePath: string; bytes: number }> = [];
  for (const e of safeReadDir(agentDir)) {
    if (!e.isFile()) continue;
    if (e.name === "pi-debug.log" || e.name.startsWith("pi-debug.log.")) {
      const fp = path.join(agentDir, e.name);
      const sz = getFileSizeSafe(fp);
      if (sz > 0) out.push({ filePath: fp, bytes: sz });
    }
  }
  return out;
}

export function scanPi(piDir: string): {
  overview: PiOverview;
  sessions: SessionSummary[];
} {
  const roots = resolvePiRoots(piDir);
  if (!fs.existsSync(roots.agentDir) && roots.scanRoots.length === 0) {
    return { overview: emptyPiOverview(piDir), sessions: [] };
  }

  const discovered = discoverPiSessionFiles(roots);
  const runningProcesses = detectRunningPi();
  const debugLogs = getPiDebugLogFiles(roots.agentDir);
  const debugLogBytes = debugLogs.reduce((sum, f) => sum + f.bytes, 0);

  const protectedDirs = ["git", "npm", "bin", "extensions", "skills", "prompts", "themes"];
  let packagesAndBinBytes = 0;
  for (const name of protectedDirs) {
    const p = path.join(roots.agentDir, name);
    if (fs.existsSync(p)) {
      packagesAndBinBytes += getDirectoryBytesCached(p, 120_000);
    }
  }

  const hasMarkerFiles =
    fs.existsSync(roots.defaultSessionsDir) ||
    fs.existsSync(path.join(roots.agentDir, "settings.json")) ||
    fs.existsSync(path.join(roots.agentDir, "auth.json")) ||
    fs.existsSync(path.join(roots.agentDir, "models-store.json")) ||
    discovered.files.length > 0 ||
    debugLogBytes > 0;

  if (!hasMarkerFiles) {
    return { overview: emptyPiOverview(roots.agentDir), sessions: [] };
  }

  const envSessionId = process.env.PI_SESSION_ID?.trim() || "";
  const envSessionFile = process.env.PI_SESSION_FILE?.trim()
    ? path.resolve(process.env.PI_SESSION_FILE.trim())
    : "";
  const nowMs = Date.now();

  const sessions: SessionSummary[] = [];
  const seenIds = new Set<string>();
  const activeSessionIds: string[] = [];

  let sessionsDirBytes = 0;
  let branchedSessionCount = 0;
  let compactedSessionCount = 0;
  let forkedSessionCount = 0;

  // Sort newest first so if duplicate IDs somehow exist, newest wins
  const sortedFiles = [...discovered.files].sort(
    (a, b) => b.mtimeMs - a.mtimeMs || b.size - a.size
  );

  for (const file of sortedFiles) {
    const meta = parsePiSessionFileSummary(file);
    if (!meta) continue;
    if (seenIds.has(meta.id)) continue;
    seenIds.add(meta.id);

    sessionsDirBytes += file.size;
    if (meta.branchCount > 1) branchedSessionCount += 1;
    if (meta.compactionCount > 0) compactedSessionCount += 1;
    if (meta.parentSession) forkedSessionCount += 1;

    const isHotWhileRunning =
      runningProcesses.length > 0 && nowMs - file.mtimeMs < 2 * 60 * 1000;
    const isActive =
      (Boolean(envSessionId) && envSessionId === meta.id) ||
      (Boolean(envSessionFile) && envSessionFile === file.filePath) ||
      isHotWhileRunning;
    if (isActive) activeSessionIds.push(meta.id);

    const hintParts: string[] = [];
    if (meta.parentSession) hintParts.push("fork");
    if (meta.branchCount > 1) hintParts.push(`${meta.branchCount} branches`);
    if (meta.compactionCount > 0) {
      hintParts.push(
        `${meta.compactionCount} compact${meta.compactionCount > 1 ? "s" : ""}`
      );
    }
    if (hintParts.length === 0 && meta.thinkingLevel && meta.thinkingLevel !== "off") {
      hintParts.push(`think:${meta.thinkingLevel}`);
    }
    const originator = hintParts.length > 0 ? hintParts.join(" · ") : "jsonl tree";

    // Reconcile category bytes cleanly against exact disk size
    const accounted = meta.bytesMessages + meta.bytesParts;
    const metaBytes = Math.max(0, file.size - accounted);

    sessions.push({
      key: makeSessionKey("pi-jsonl", meta.id),
      id: meta.id,
      agent: "pi",
      source: "pi-jsonl",
      title: meta.title,
      slug: null,
      projectId: meta.cwd,
      directory: meta.cwd,
      parentId: null,
      parentKey: null,
      childKeys: [],
      isSubagent: false,
      threadKind: meta.parentSession ? "fork" : "user",
      originator,
      isActive,
      version: String(meta.version),
      model: meta.model,
      timeCreated: meta.timeCreated,
      timeUpdated: meta.timeUpdated,
      timeArchived: null,
      messageCount: meta.messageCount,
      partCount: meta.partCount,
      eventCount: meta.entryCount,
      hasDiff: meta.hasDiff,
      bytes: {
        session: file.size,
        messages: Math.min(file.size, meta.bytesMessages),
        parts: Math.min(Math.max(0, file.size - meta.bytesMessages), meta.bytesParts),
        events: metaBytes,
        diffs: 0,
        total: file.size,
      },
      cost: meta.cost,
      tokensInput: meta.tokensInput,
      tokensOutput: meta.tokensOutput,
      tokensReasoning: meta.tokensReasoning,
      duplicateInSources: [],
      isMigratedLegacy: false,
    });
  }

  const overview: PiOverview = {
    dataDir: roots.agentDir,
    sessionsDir: roots.customSessionsDir ?? roots.defaultSessionsDir,
    exists: true,
    sessionCount: sessions.length,
    projectDirCount: discovered.projectDirCount,
    emptyProjectDirCount: discovered.emptyProjectDirs.length,
    branchedSessionCount,
    compactedSessionCount,
    forkedSessionCount,
    sessionsDirBytes,
    debugLogBytes,
    packagesAndBinBytes,
    activeSessionIds,
    runningProcesses,
    backups: listBackups(roots.agentDir, "pi"),
  };

  return { overview, sessions };
}

function findPiSessionFileById(
  roots: PiRoots,
  sessionId: string
): DiscoveredPiFile | null {
  const discovered = discoverPiSessionFiles(roots);
  const sorted = [...discovered.files].sort(
    (a, b) => b.mtimeMs - a.mtimeMs || b.size - a.size
  );

  // Fast pass: check filename suffix `_<sessionId>.jsonl` first, then fall back to header scan
  const exactSuffix = `_${sessionId}.jsonl`;
  const exactName = `${sessionId}.jsonl`;
  const prioritized = [
    ...sorted.filter((f) => {
      const base = path.basename(f.filePath);
      return base.endsWith(exactSuffix) || base === exactName;
    }),
    ...sorted.filter((f) => {
      const base = path.basename(f.filePath);
      return !base.endsWith(exactSuffix) && base !== exactName;
    }),
  ];

  for (const file of prioritized) {
    if (file.size === 0 || file.size > MAX_PARSE_BYTES) continue;
    try {
      const fd = fs.openSync(file.filePath, "r");
      try {
        const buf = Buffer.allocUnsafe(Math.min(file.size, 8192));
        const n = fs.readSync(fd, buf, 0, buf.length, 0);
        const head = buf.subarray(0, n).toString("utf8");
        for (const rawLine of head.split("\n")) {
          const line = rawLine.trim();
          if (!line) continue;
          const parsed = safeJsonParse<Record<string, unknown>>(line);
          if (!parsed) continue;
          if (parsed.type === "session" && parsed.id === sessionId) {
            return file;
          }
          break;
        }
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Walk Pi's active branch from the latest entry back to the root via `parentId`.
 * For v1 linear sessions (missing `id`/`parentId`), returns all entries in file order.
 */
function resolveActiveBranchEntries(
  entries: Array<Record<string, unknown>>,
  version: number
): Array<Record<string, unknown>> {
  if (entries.length === 0) return [];
  if (version < 2) return entries;

  const byId = new Map<string, Record<string, unknown>>();
  for (const e of entries) {
    if (typeof e.id === "string" && e.id) {
      byId.set(e.id, e);
    }
  }
  if (byId.size === 0) return entries;

  const leaf = entries[entries.length - 1];
  const leafId = typeof leaf.id === "string" ? leaf.id : "";
  if (!leafId || !byId.has(leafId)) return entries;

  const branch: Array<Record<string, unknown>> = [];
  const visited = new Set<string>();
  let cur: Record<string, unknown> | undefined = leaf;
  while (cur) {
    const cid = typeof cur.id === "string" ? cur.id : "";
    if (cid) {
      if (visited.has(cid)) break;
      visited.add(cid);
    }
    branch.push(cur);
    const pid: string | null =
      typeof cur.parentId === "string" ? cur.parentId : null;
    cur = pid ? byId.get(pid) : undefined;
  }
  branch.reverse();
  return branch;
}

export function peekPiSession(
  piDir: string,
  sessionId: string
): SessionDetail | null {
  if (!isSafeSessionId(sessionId)) return null;
  const roots = resolvePiRoots(piDir);
  if (!fs.existsSync(roots.agentDir) && roots.scanRoots.length === 0) return null;

  const file = findPiSessionFileById(roots, sessionId);
  if (!file) return null;

  const { sessions } = scanPi(piDir);
  const summary = sessions.find((s) => s.id === sessionId);
  if (!summary) return null;

  let text: string;
  try {
    text = fs.readFileSync(file.filePath, "utf8");
  } catch {
    return null;
  }

  let header: Record<string, unknown> | null = null;
  const allEntries: Array<Record<string, unknown>> = [];
  const typeStats = new Map<string, { count: number; bytes: number }>();
  const labelsByTarget = new Map<string, string>();
  let compactionCount = 0;
  let branchSummaryCount = 0;

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const entry = safeJsonParse<Record<string, unknown>>(line);
    if (!entry) continue;

    const lineBytes = Buffer.byteLength(line, "utf8") + 1;
    const evType = String(entry.type ?? "unknown");
    const st = typeStats.get(evType) ?? { count: 0, bytes: 0 };
    st.count += 1;
    st.bytes += lineBytes;
    typeStats.set(evType, st);

    if (!header && evType === "session") {
      header = entry;
      continue;
    }

    allEntries.push(entry);
    if (evType === "compaction") compactionCount += 1;
    if (evType === "branch_summary") branchSummaryCount += 1;
    if (evType === "label" && typeof entry.targetId === "string") {
      if (typeof entry.label === "string" && entry.label.trim()) {
        labelsByTarget.set(entry.targetId, entry.label.trim());
      } else {
        labelsByTarget.delete(entry.targetId);
      }
    }
  }

  const version =
    typeof header?.version === "number" ? header.version : 1;
  const activeBranch = resolveActiveBranchEntries(allEntries, version);
  const abandonedCount = Math.max(0, allEntries.length - activeBranch.length);

  const messages: PeekMessage[] = [];
  const diffs: PeekDiffEntry[] = [];
  const toolByCallId = new Map<string, PeekPart>();
  let totalMessages = 0;
  let seq = 0;

  for (const entry of activeBranch) {
    const evType = String(entry.type ?? "");
    const eid = typeof entry.id === "string" ? entry.id : `e-${seq + 1}`;
    const entryTs = parseIsoMs(entry.timestamp) || null;

    if (evType === "compaction") {
      seq += 1;
      totalMessages += 1;
      const tokensBefore = Number(entry.tokensBefore ?? 0);
      const summaryText =
        typeof entry.summary === "string" ? entry.summary : "(compaction)";
      messages.push({
        id: eid,
        role: "system",
        seq,
        timeCreated: entryTs,
        model: null,
        parts: [
          {
            id: `${eid}:compaction`,
            type: "text",
            text: `[Compaction · ${tokensBefore.toLocaleString()} tokens summarized]\n${summaryText}`,
            raw: entry,
          },
        ],
        raw: entry,
      });
      continue;
    }

    if (evType === "branch_summary") {
      seq += 1;
      totalMessages += 1;
      const summaryText =
        typeof entry.summary === "string" ? entry.summary : "(branch summary)";
      messages.push({
        id: eid,
        role: "system",
        seq,
        timeCreated: entryTs,
        model: null,
        parts: [
          {
            id: `${eid}:branch`,
            type: "text",
            text: `[Branch summary from ${String(entry.fromId ?? "root")}]\n${summaryText}`,
            raw: entry,
          },
        ],
        raw: entry,
      });
      continue;
    }

    if (evType === "custom_message") {
      const customText = extractTextFromPiContent(entry.content);
      if (!customText.trim()) continue;
      seq += 1;
      totalMessages += 1;
      const cType =
        typeof entry.customType === "string" ? entry.customType : "extension";
      messages.push({
        id: eid,
        role: "system",
        seq,
        timeCreated: entryTs,
        model: null,
        parts: [
          {
            id: `${eid}:custom`,
            type: "text",
            text: `[${cType}] ${customText}`,
            raw: entry,
          },
        ],
        raw: entry,
      });
      continue;
    }

    if (evType !== "message") continue;
    const msg =
      entry.message && typeof entry.message === "object"
        ? (entry.message as Record<string, unknown>)
        : null;
    if (!msg) continue;

    const role = String(msg.role ?? "");
    const msgTs = parseIsoMs(msg.timestamp) || entryTs;

    if (role === "system") continue;

    if (role === "user") {
      const txt = extractTextFromPiContent(msg.content);
      if (!txt.trim()) continue;
      seq += 1;
      totalMessages += 1;
      messages.push({
        id: eid,
        role: "user",
        seq,
        timeCreated: msgTs,
        model: null,
        parts: [{ id: `${eid}:0`, type: "text", text: txt, raw: msg }],
        raw: entry,
      });
      continue;
    }

    if (role === "bashExecution") {
      const cmd = typeof msg.command === "string" ? msg.command : "";
      const out = typeof msg.output === "string" ? msg.output : "";
      const exitCode =
        typeof msg.exitCode === "number" ? msg.exitCode : undefined;
      seq += 1;
      totalMessages += 1;
      messages.push({
        id: eid,
        role: "user",
        seq,
        timeCreated: msgTs,
        model: null,
        parts: [
          {
            id: `${eid}:bash`,
            type: "tool",
            toolName: "! bash",
            toolStatus: msg.cancelled
              ? "cancelled"
              : exitCode !== undefined && exitCode !== 0
              ? `exit ${exitCode}`
              : "completed",
            toolInput: { command: cmd },
            toolOutput: out,
            raw: msg,
          },
        ],
        raw: entry,
      });
      continue;
    }

    if (role === "custom" || role === "hookMessage") {
      const txt = extractTextFromPiContent(msg.content);
      if (!txt.trim()) continue;
      seq += 1;
      totalMessages += 1;
      const cType =
        typeof msg.customType === "string" ? msg.customType : "custom";
      messages.push({
        id: eid,
        role: "system",
        seq,
        timeCreated: msgTs,
        model: null,
        parts: [
          {
            id: `${eid}:0`,
            type: "text",
            text: `[${cType}] ${txt}`,
            raw: msg,
          },
        ],
        raw: entry,
      });
      continue;
    }

    if (role === "assistant") {
      const provider = typeof msg.provider === "string" ? msg.provider : "";
      const modelName =
        typeof msg.model === "string"
          ? msg.model
          : typeof msg.responseModel === "string"
          ? msg.responseModel
          : "";
      const fullModel = modelName
        ? provider
          ? `${provider}/${modelName}`
          : modelName
        : null;

      const content = Array.isArray(msg.content) ? msg.content : [];
      const parts: PeekPart[] = [];

      content.forEach((blk, idx) => {
        if (!blk || typeof blk !== "object") return;
        const b = blk as Record<string, unknown>;
        const bType = String(b.type ?? "");

        if (bType === "thinking") {
          const thinkingText =
            typeof b.thinking === "string" && b.thinking.trim()
              ? b.thinking
              : b.redacted
              ? "(redacted thinking block)"
              : "";
          if (thinkingText) {
            parts.push({
              id: `${eid}:${idx}`,
              type: "reasoning",
              text: thinkingText,
              raw: b,
            });
          }
        } else if (
          bType === "text" &&
          typeof b.text === "string" &&
          b.text.trim()
        ) {
          parts.push({
            id: `${eid}:${idx}`,
            type: "text",
            text: b.text,
            raw: b,
          });
        } else if (bType === "toolCall") {
          const callId = typeof b.id === "string" ? b.id : "";
          const toolName = typeof b.name === "string" ? b.name : "tool";
          const args =
            b.arguments && typeof b.arguments === "object"
              ? (b.arguments as Record<string, unknown>)
              : undefined;
          const part: PeekPart = {
            id: `${eid}:${idx}`,
            type: "tool",
            toolName,
            toolStatus: "called",
            toolInput: args ?? b.arguments,
            raw: b,
          };
          if (callId) toolByCallId.set(callId, part);
          parts.push(part);

          // Extract file diffs from Pi's built-in `edit` tool calls
          if (toolName.toLowerCase() === "edit" && args) {
            const filePath =
              typeof args.path === "string"
                ? args.path
                : typeof args.file_path === "string"
                ? args.file_path
                : null;
            if (filePath) {
              const oldText =
                typeof args.oldText === "string" ? args.oldText : null;
              const newText =
                typeof args.newText === "string" ? args.newText : null;
              if (oldText !== null || newText !== null) {
                diffs.push({
                  file: filePath,
                  additions: newText ? newText.split("\n").length : undefined,
                  deletions: oldText ? oldText.split("\n").length : undefined,
                  before: oldText,
                  after: newText,
                });
              }
            }
          }
        }
      });

      if (parts.length === 0 && typeof msg.errorMessage === "string" && msg.errorMessage) {
        parts.push({
          id: `${eid}:err`,
          type: "text",
          text: `[${String(msg.stopReason ?? "error")}] ${msg.errorMessage}`,
          raw: msg,
        });
      }

      if (parts.length > 0) {
        seq += 1;
        totalMessages += 1;
        messages.push({
          id: eid,
          role: "assistant",
          seq,
          timeCreated: msgTs,
          model: fullModel,
          parts,
          raw: entry,
        });
      }
      continue;
    }

    if (role === "toolResult") {
      const callId = typeof msg.toolCallId === "string" ? msg.toolCallId : "";
      const outText = extractTextFromPiContent(msg.content);
      const status = msg.isError ? "error" : "completed";
      const existing = callId ? toolByCallId.get(callId) : undefined;
      if (existing) {
        existing.toolStatus = status;
        existing.toolOutput = outText;
      } else if (outText.trim()) {
        seq += 1;
        totalMessages += 1;
        messages.push({
          id: eid,
          role: "tool",
          seq,
          timeCreated: msgTs,
          model: null,
          parts: [
            {
              id: `${eid}:0`,
              type: "tool",
              toolName:
                typeof msg.toolName === "string" ? msg.toolName : "tool",
              toolStatus: status,
              toolOutput: outText,
              raw: msg,
            },
          ],
          raw: entry,
        });
      }
    }
  }

  const messagesTruncated = totalMessages > MAX_PEEK_MESSAGES;
  const finalMessages = messagesTruncated
    ? messages.slice(messages.length - MAX_PEEK_MESSAGES)
    : messages;

  const eventBreakdown: EventTypeBreakdown[] = Array.from(typeStats.entries())
    .map(([type, stat]) => ({ type, count: stat.count, bytes: stat.bytes }))
    .sort((a, b) => b.bytes - a.bytes);

  const sampleEvents: SampleEventEntry[] = [
    {
      seq: 1,
      type: `session (v${version})`,
      timeCreated: summary.timeCreated || null,
      preview: `${path.basename(file.filePath)} · ${(file.size / 1024).toFixed(1)} KB`,
    },
    {
      seq: 2,
      type: "tree",
      timeCreated: summary.timeUpdated || null,
      preview:
        abandonedCount > 0
          ? `${activeBranch.length} active-branch entries · ${abandonedCount} entries on alternate/abandoned branches (${allEntries.length} total)`
          : `${activeBranch.length} linear entries on active branch`,
    },
  ];

  if (typeof header?.parentSession === "string" && header.parentSession) {
    sampleEvents.push({
      seq: sampleEvents.length + 1,
      type: "parentSession",
      timeCreated: summary.timeCreated || null,
      preview: `Forked/cloned from ${header.parentSession}`,
    });
  }
  if (compactionCount > 0 || branchSummaryCount > 0) {
    sampleEvents.push({
      seq: sampleEvents.length + 1,
      type: "summaries",
      timeCreated: null,
      preview: `${compactionCount} compaction${compactionCount === 1 ? "" : "s"} · ${branchSummaryCount} branch summar${branchSummaryCount === 1 ? "y" : "ies"}`,
    });
  }
  if (labelsByTarget.size > 0) {
    const labelList = Array.from(labelsByTarget.values()).slice(0, 6).join(", ");
    sampleEvents.push({
      seq: sampleEvents.length + 1,
      type: "labels",
      timeCreated: null,
      preview: `${labelsByTarget.size} bookmark${labelsByTarget.size === 1 ? "" : "s"}: ${labelList}`,
    });
  }

  return {
    summary,
    messages: finalMessages,
    messagesTruncated,
    diffs,
    eventBreakdown,
    sampleEvents,
    storagePaths: [file.filePath],
    rawSession: {
      header,
      filePath: file.filePath,
      activeBranchEntries: activeBranch.length,
      totalEntries: allEntries.length,
      abandonedBranchEntries: abandonedCount,
      compactionCount,
      branchSummaryCount,
      labels: Object.fromEntries(labelsByTarget.entries()),
    },
  };
}

export function deletePiSessions(
  piDir: string,
  sessionIds: string[],
  options: {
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
  const roots = resolvePiRoots(piDir);
  const warnings: string[] = [];

  if (!fs.existsSync(roots.agentDir) && roots.scanRoots.length === 0) {
    return {
      deletedIds: [],
      filesRemoved: 0,
      bytesFreed: 0,
      backupPath: null,
      warnings: ["Pi agent directory does not exist."],
    };
  }

  const running = detectRunningPi();
  if (running.length > 0 && !options.forceWhileRunning) {
    throw new Error(
      `Pi agent appears to be running (PID ${running
        .map((p) => p.pid)
        .join(", ")}). Close Pi before deleting sessions, or enable force override.`
    );
  }

  const scan = scanPi(piDir);
  const activeSet = new Set(scan.overview.activeSessionIds);

  const uniqueIds = Array.from(new Set(sessionIds));
  const targets: Array<{ id: string; file: DiscoveredPiFile }> = [];

  for (const id of uniqueIds) {
    if (!isSafeSessionId(id)) {
      warnings.push(`Skipped invalid Pi session ID: ${id}`);
      continue;
    }
    if (activeSet.has(id) && !options.forceWhileRunning) {
      throw new Error(
        `Pi session ${id} appears to be active. Close Pi before deleting it, or enable force override.`
      );
    }
    const found = findPiSessionFileById(roots, id);
    if (!found) {
      warnings.push(`Pi session not found: ${id}`);
      continue;
    }
    targets.push({ id, file: found });
  }

  if (targets.length === 0) {
    return {
      deletedIds: [],
      filesRemoved: 0,
      bytesFreed: 0,
      backupPath: null,
      warnings,
    };
  }

  let backupPath: string | null = null;
  if (options.createBackup !== false) {
    backupPath = createBackupDir(roots.agentDir, "pi-delete");
  }

  const deletedIds: string[] = [];
  let filesRemoved = 0;
  let bytesFreed = 0;
  const touchedDirs = new Set<string>();

  for (const { id, file } of targets) {
    if (!isWithinDir(file.filePath, file.rootDir)) {
      warnings.push(`Skipped out-of-root Pi session file: ${file.filePath}`);
      continue;
    }
    const lst = safeLstat(file.filePath);
    if (!lst || lst.isSymbolicLink() || !lst.isFile()) {
      warnings.push(`Skipped non-regular Pi session file: ${file.filePath}`);
      continue;
    }

    if (backupPath) {
      const rel = path.relative(file.rootDir, file.filePath);
      const dest = path.join(backupPath, "sessions", rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(file.filePath, dest);
    }

    const sz = lst.size;
    fs.rmSync(file.filePath, { force: true });
    deletedIds.push(id);
    filesRemoved += 1;
    bytesFreed += sz;

    const parentDir = path.dirname(file.filePath);
    if (path.resolve(parentDir) !== path.resolve(file.rootDir)) {
      touchedDirs.add(parentDir);
    }
  }

  // Clean up now-empty encoded project folders under sessions/
  for (const dir of touchedDirs) {
    if (isDirEffectivelyEmpty(dir)) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore if busy
      }
    }
  }

  return {
    deletedIds,
    filesRemoved,
    bytesFreed,
    backupPath,
    warnings,
  };
}

export function runPiMaintenance(
  piDir: string,
  req: {
    action: MaintenanceAction;
    createBackup?: boolean;
    forceWhileRunning?: boolean;
  }
): MaintenanceResult {
  const roots = resolvePiRoots(piDir);
  if (!fs.existsSync(roots.agentDir)) {
    throw new Error(`Pi agent directory not found: ${roots.agentDir}`);
  }

  if (req.action === "pi_purge_empty_dirs") {
    const discovered = discoverPiSessionFiles(roots);
    if (discovered.emptyProjectDirs.length === 0) {
      return {
        action: "pi_purge_empty_dirs",
        message: "No empty Pi project session directories found.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }

    let removed = 0;
    for (const dir of discovered.emptyProjectDirs) {
      if (
        !isWithinDir(dir, roots.defaultSessionsDir) ||
        path.resolve(dir) === path.resolve(roots.defaultSessionsDir)
      ) {
        continue;
      }
      if (!isDirEffectivelyEmpty(dir)) continue;
      fs.rmSync(dir, { recursive: true, force: true });
      removed += 1;
    }

    return {
      action: "pi_purge_empty_dirs",
      message: `Removed ${removed} empty Pi project session director${
        removed === 1 ? "y" : "ies"
      }.`,
      bytesBefore: 0,
      bytesAfter: 0,
      bytesFreed: 0,
      itemsRemoved: removed,
      backupPath: null,
    };
  }

  if (req.action === "pi_purge_debug_log") {
    const logs = getPiDebugLogFiles(roots.agentDir);
    const before = logs.reduce((sum, f) => sum + f.bytes, 0);
    if (logs.length === 0) {
      return {
        action: "pi_purge_debug_log",
        message: "No Pi debug logs found.",
        bytesBefore: 0,
        bytesAfter: 0,
        bytesFreed: 0,
        itemsRemoved: 0,
        backupPath: null,
      };
    }

    let removed = 0;
    for (const log of logs) {
      if (!isWithinDir(log.filePath, roots.agentDir)) continue;
      const lst = safeLstat(log.filePath);
      if (!lst || lst.isSymbolicLink()) continue;
      fs.rmSync(log.filePath, { force: true });
      removed += 1;
    }

    const after = getPiDebugLogFiles(roots.agentDir).reduce(
      (sum, f) => sum + f.bytes,
      0
    );
    return {
      action: "pi_purge_debug_log",
      message: `Cleared ${removed} Pi debug log file${
        removed === 1 ? "" : "s"
      }.`,
      bytesBefore: before,
      bytesAfter: after,
      bytesFreed: Math.max(0, before - after),
      itemsRemoved: removed,
      backupPath: null,
    };
  }

  throw new Error(`Unsupported Pi maintenance action: ${String(req.action)}`);
}
