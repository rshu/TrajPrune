import fs from "node:fs";
import path from "node:path";
import {
  isSafeSessionId,
  makeSessionKey,
  type PeekMessage,
  type PeekPart,
  type SessionDetail,
  type SessionSummary,
} from "../../shared/types.js";
import { normalizeEpochMs, safeJsonParse } from "../sqlite-driver.js";
import {
  extractModelLabel,
  normalizeDiffs,
  normalizePart,
} from "./part-parser.js";

interface DiscoveredJsonSession {
  id: string;
  projectId: string | null;
  filePath: string;
  fileSize: number;
  mtimeMs: number;
  birthtimeMs: number;
}

function safeStat(filePath: string): fs.Stats | null {
  try {
    return fs.statSync(filePath);
  } catch {
    return null;
  }
}

function safeReadDir(dirPath: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
}

function readJsonFile<T = Record<string, unknown>>(filePath: string): T | null {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return safeJsonParse<T>(raw);
  } catch {
    return null;
  }
}

function dirByteSummary(dirPath: string): { fileCount: number; bytes: number; jsonStems: string[] } {
  const entries = safeReadDir(dirPath);
  let fileCount = 0;
  let bytes = 0;
  const jsonStems: string[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const full = path.join(dirPath, entry.name);
    const st = safeStat(full);
    if (!st) continue;
    fileCount += 1;
    bytes += st.size;
    if (entry.name.endsWith(".json")) {
      jsonStems.push(entry.name.slice(0, -5));
    }
  }
  return { fileCount, bytes, jsonStems };
}

function loadProjectMap(storageDir: string): Map<string, string> {
  const projectDir = path.join(storageDir, "project");
  const map = new Map<string, string>();
  for (const entry of safeReadDir(projectDir)) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const data = readJsonFile<Record<string, unknown>>(
      path.join(projectDir, entry.name)
    );
    if (!data) continue;
    const id =
      (typeof data.id === "string" && data.id) || entry.name.slice(0, -5);
    const dir =
      (typeof data.worktree === "string" && data.worktree) ||
      (typeof data.directory === "string" && data.directory) ||
      (typeof data.path === "string" && data.path) ||
      null;
    if (dir) map.set(id, dir);
  }
  return map;
}

function discoverSessionFiles(storageDir: string): DiscoveredJsonSession[] {
  const sessionRoot = path.join(storageDir, "session");
  if (!fs.existsSync(sessionRoot)) return [];

  const found: DiscoveredJsonSession[] = [];
  for (const entry of safeReadDir(sessionRoot)) {
    const full = path.join(sessionRoot, entry.name);
    if (entry.isDirectory()) {
      const projectDirName = entry.name;
      for (const child of safeReadDir(full)) {
        if (!child.isFile() || !child.name.endsWith(".json")) continue;
        const childPath = path.join(full, child.name);
        const st = safeStat(childPath);
        if (!st) continue;
        found.push({
          id: child.name.slice(0, -5),
          projectId: projectDirName,
          filePath: childPath,
          fileSize: st.size,
          mtimeMs: st.mtimeMs,
          birthtimeMs: st.birthtimeMs || st.mtimeMs,
        });
      }
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      const st = safeStat(full);
      if (!st) continue;
      found.push({
        id: entry.name.slice(0, -5),
        projectId: null,
        filePath: full,
        fileSize: st.size,
        mtimeMs: st.mtimeMs,
        birthtimeMs: st.birthtimeMs || st.mtimeMs,
      });
    }
  }
  return found;
}

function findSessionFile(storageDir: string, sessionId: string): string | null {
  if (!isSafeSessionId(sessionId)) return null;
  const sessionRoot = path.join(storageDir, "session");
  if (!fs.existsSync(sessionRoot)) return null;

  const flat = path.join(sessionRoot, `${sessionId}.json`);
  if (fs.existsSync(flat)) return flat;

  for (const entry of safeReadDir(sessionRoot)) {
    if (!entry.isDirectory()) continue;
    const nested = path.join(sessionRoot, entry.name, `${sessionId}.json`);
    if (fs.existsSync(nested)) return nested;
  }
  return null;
}

export function hasJsonV1Session(dataDir: string, sessionId: string): boolean {
  const storageDir = path.join(dataDir, "storage");
  return findSessionFile(storageDir, sessionId) !== null;
}

export function getJsonV1Summary(
  dataDir: string,
  sessionId: string
): SessionSummary | null {
  const storageDir = path.join(dataDir, "storage");
  const sessionFile = findSessionFile(storageDir, sessionId);
  if (!sessionFile) return null;
  const st = safeStat(sessionFile);
  if (!st) return null;

  const sessionRoot = path.join(storageDir, "session");
  const parentDir = path.dirname(sessionFile);
  const projectDirName =
    parentDir !== sessionRoot ? path.basename(parentDir) : null;
  const projectMap = loadProjectMap(storageDir);

  return buildJsonSummary(
    storageDir,
    {
      id: sessionId,
      projectId: projectDirName,
      filePath: sessionFile,
      fileSize: st.size,
      mtimeMs: st.mtimeMs,
      birthtimeMs: st.birthtimeMs || st.mtimeMs,
    },
    projectMap
  );
}

function buildJsonSummary(
  storageDir: string,
  item: DiscoveredJsonSession,
  projectMap: Map<string, string>
): SessionSummary {
  const raw = readJsonFile<Record<string, unknown>>(item.filePath) ?? {};
  const id = typeof raw.id === "string" && raw.id ? raw.id : item.id;
  const projectId =
    (typeof raw.projectID === "string" && raw.projectID) ||
    (typeof raw.projectId === "string" && raw.projectId) ||
    (typeof raw.project_id === "string" && raw.project_id) ||
    item.projectId;
  const parentId =
    (typeof raw.parentID === "string" && raw.parentID) ||
    (typeof raw.parentId === "string" && raw.parentId) ||
    (typeof raw.parent_id === "string" && raw.parent_id) ||
    null;
  const directory =
    (typeof raw.directory === "string" && raw.directory) ||
    (typeof raw.path === "string" && raw.path) ||
    (projectId ? projectMap.get(projectId) ?? null : null);
  const title =
    (typeof raw.title === "string" && raw.title.trim()) ||
    (typeof raw.slug === "string" && raw.slug.trim()) ||
    id;
  const slug = typeof raw.slug === "string" ? raw.slug : null;
  const version = typeof raw.version === "string" ? raw.version : null;

  const timeObj =
    raw.time && typeof raw.time === "object"
      ? (raw.time as Record<string, unknown>)
      : null;
  const timeCreated = normalizeEpochMs(
    timeObj?.created ?? raw.timeCreated ?? raw.time_created ?? raw.createdAt,
    Math.round(item.birthtimeMs)
  );
  const timeUpdated = normalizeEpochMs(
    timeObj?.updated ?? raw.timeUpdated ?? raw.time_updated ?? raw.updatedAt,
    Math.max(timeCreated, Math.round(item.mtimeMs))
  );
  const rawArchived =
    timeObj?.archived ?? raw.timeArchived ?? raw.time_archived ?? null;
  const timeArchived =
    rawArchived !== null && rawArchived !== undefined
      ? normalizeEpochMs(rawArchived, 0) || null
      : null;

  // Message & part size aggregation via fast directory stat
  const msgDir = path.join(storageDir, "message", id);
  const msgInfo = dirByteSummary(msgDir);

  let partCount = 0;
  let partBytes = 0;
  const countedPartDirs = new Set<string>();
  for (const msgId of msgInfo.jsonStems) {
    const partDir = path.join(storageDir, "part", msgId);
    if (countedPartDirs.has(partDir)) continue;
    countedPartDirs.add(partDir);
    const pInfo = dirByteSummary(partDir);
    partCount += pInfo.fileCount;
    partBytes += pInfo.bytes;
  }
  // Also check session-keyed part dir fallback
  const sessionPartDir = path.join(storageDir, "part", id);
  if (!countedPartDirs.has(sessionPartDir)) {
    const spInfo = dirByteSummary(sessionPartDir);
    partCount += spInfo.fileCount;
    partBytes += spInfo.bytes;
  }

  const diffPath = path.join(storageDir, "session_diff", `${id}.json`);
  const diffStat = safeStat(diffPath);
  const diffBytes = diffStat ? diffStat.size : 0;

  const totalBytes = item.fileSize + msgInfo.bytes + partBytes + diffBytes;

  return {
    key: makeSessionKey("json-v1", id),
    id,
    agent: "opencode",
    source: "json-v1",
    title,
    slug,
    projectId,
    directory,
    parentId,
    parentKey: parentId ? makeSessionKey("json-v1", parentId) : null,
    childKeys: [],
    isSubagent: parentId !== null,
    version,
    model: extractModelLabel(raw.model),
    timeCreated,
    timeUpdated,
    timeArchived,
    messageCount: msgInfo.fileCount,
    partCount,
    eventCount: 0,
    hasDiff: diffStat !== null,
    bytes: {
      session: item.fileSize,
      messages: msgInfo.bytes,
      parts: partBytes,
      events: 0,
      diffs: diffBytes,
      total: totalBytes,
    },
    cost: typeof raw.cost === "number" ? raw.cost : null,
    tokensInput: null,
    tokensOutput: null,
    tokensReasoning: null,
    duplicateInSources: [],
    isMigratedLegacy: false,
  };
}

export function scanJsonV1(dataDir: string): {
  available: boolean;
  sessions: SessionSummary[];
} {
  const storageDir = path.join(dataDir, "storage");
  const sessionRoot = path.join(storageDir, "session");
  if (!fs.existsSync(sessionRoot)) {
    return { available: false, sessions: [] };
  }

  const projectMap = loadProjectMap(storageDir);
  const discovered = discoverSessionFiles(storageDir);
  const sessions: SessionSummary[] = discovered.map((item) =>
    buildJsonSummary(storageDir, item, projectMap)
  );

  return { available: true, sessions };
}

export function peekJsonV1Session(
  dataDir: string,
  summary: SessionSummary
): SessionDetail | null {
  const storageDir = path.join(dataDir, "storage");
  const sessionFile = findSessionFile(storageDir, summary.id);
  if (!sessionFile) return null;

  const rawSession = readJsonFile(sessionFile) ?? {};
  const storagePaths: string[] = [sessionFile];

  const msgDir = path.join(storageDir, "message", summary.id);
  const messages: PeekMessage[] = [];

  if (fs.existsSync(msgDir)) {
    storagePaths.push(msgDir);
    const msgFiles = safeReadDir(msgDir)
      .filter((e) => e.isFile() && e.name.endsWith(".json"))
      .map((e) => path.join(msgDir, e.name));

    for (const mf of msgFiles) {
      const mData = readJsonFile<Record<string, unknown>>(mf) ?? {};
      const msgId =
        (typeof mData.id === "string" && mData.id) ||
        path.basename(mf, ".json");
      const role =
        (typeof mData.role === "string" && mData.role) || "unknown";
      const timeObj =
        mData.time && typeof mData.time === "object"
          ? (mData.time as Record<string, unknown>)
          : null;
      const timeCreated = normalizeEpochMs(
        timeObj?.created ?? mData.timeCreated ?? mData.time_created,
        0
      );
      const model =
        extractModelLabel(mData.model) ??
        extractModelLabel({
          providerID: mData.providerID,
          modelID: mData.modelID,
        });

      const parts: PeekPart[] = [];
      const partDir = path.join(storageDir, "part", msgId);
      if (fs.existsSync(partDir)) {
        const partFiles = safeReadDir(partDir)
          .filter((e) => e.isFile() && e.name.endsWith(".json"))
          .sort((a, b) => a.name.localeCompare(b.name));
        for (const pf of partFiles) {
          const pData = readJsonFile(path.join(partDir, pf.name));
          if (pData !== null) {
            parts.push(normalizePart(pf.name.slice(0, -5), pData));
          }
        }
      }

      if (parts.length === 0 && typeof mData.content === "string") {
        parts.push({
          id: `${msgId}:content`,
          type: "text",
          text: mData.content,
          raw: mData,
        });
      }

      messages.push({
        id: msgId,
        role,
        seq: null,
        timeCreated: timeCreated || null,
        model,
        parts,
        raw: mData,
      });
    }
  }

  messages.sort((a, b) => {
    const ta = a.timeCreated ?? 0;
    const tb = b.timeCreated ?? 0;
    if (ta !== tb) return ta - tb;
    return a.id.localeCompare(b.id);
  });

  const diffPath = path.join(storageDir, "session_diff", `${summary.id}.json`);
  const diffs = fs.existsSync(diffPath)
    ? normalizeDiffs(readJsonFile(diffPath))
    : [];
  if (fs.existsSync(diffPath)) storagePaths.push(diffPath);

  return {
    summary,
    messages,
    diffs,
    eventBreakdown: [],
    sampleEvents: [],
    storagePaths,
    rawSession,
  };
}

function copyIfBackup(src: string, storageDir: string, backupDir: string | null) {
  if (!backupDir) return;
  const rel = path.relative(storageDir, src);
  const dest = path.join(backupDir, "json-v1-storage", rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
}

function removeFileOrDir(targetPath: string): { files: number; bytes: number } {
  const st = safeStat(targetPath);
  if (!st) return { files: 0, bytes: 0 };

  if (st.isFile()) {
    fs.unlinkSync(targetPath);
    return { files: 1, bytes: st.size };
  }

  let files = 0;
  let bytes = 0;
  const stack = [targetPath];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const entry of safeReadDir(current)) {
      const full = path.join(current, entry.name);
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
  fs.rmSync(targetPath, { recursive: true, force: true });
  return { files, bytes };
}

export function deleteJsonV1Sessions(
  dataDir: string,
  sessionIds: string[],
  backupDir: string | null
): { deletedIds: string[]; filesRemoved: number; bytesFreed: number } {
  const storageDir = path.join(dataDir, "storage");
  const deletedIds: string[] = [];
  let filesRemoved = 0;
  let bytesFreed = 0;

  for (const id of sessionIds) {
    if (!isSafeSessionId(id)) continue;
    const sessionFile = findSessionFile(storageDir, id);
    const msgDir = path.join(storageDir, "message", id);
    const diffFile = path.join(storageDir, "session_diff", `${id}.json`);
    const sessionPartDir = path.join(storageDir, "part", id);

    const anyExists =
      sessionFile !== null ||
      fs.existsSync(msgDir) ||
      fs.existsSync(diffFile) ||
      fs.existsSync(sessionPartDir);
    if (!anyExists) continue;

    // Collect message IDs before removing message directory
    const messageIds = fs.existsSync(msgDir)
      ? dirByteSummary(msgDir).jsonStems
      : [];

    for (const msgId of messageIds) {
      const partDir = path.join(storageDir, "part", msgId);
      if (fs.existsSync(partDir)) {
        copyIfBackup(partDir, storageDir, backupDir);
        const res = removeFileOrDir(partDir);
        filesRemoved += res.files;
        bytesFreed += res.bytes;
      }
    }

    if (fs.existsSync(sessionPartDir)) {
      copyIfBackup(sessionPartDir, storageDir, backupDir);
      const res = removeFileOrDir(sessionPartDir);
      filesRemoved += res.files;
      bytesFreed += res.bytes;
    }

    if (fs.existsSync(msgDir)) {
      copyIfBackup(msgDir, storageDir, backupDir);
      const res = removeFileOrDir(msgDir);
      filesRemoved += res.files;
      bytesFreed += res.bytes;
    }

    if (fs.existsSync(diffFile)) {
      copyIfBackup(diffFile, storageDir, backupDir);
      const res = removeFileOrDir(diffFile);
      filesRemoved += res.files;
      bytesFreed += res.bytes;
    }

    if (sessionFile && fs.existsSync(sessionFile)) {
      copyIfBackup(sessionFile, storageDir, backupDir);
      const parentDir = path.dirname(sessionFile);
      const res = removeFileOrDir(sessionFile);
      filesRemoved += res.files;
      bytesFreed += res.bytes;

      // Remove empty project folder under storage/session/
      if (
        parentDir !== path.join(storageDir, "session") &&
        safeReadDir(parentDir).length === 0
      ) {
        try {
          fs.rmdirSync(parentDir);
        } catch {
          // ignore if not empty
        }
      }
    }

    deletedIds.push(id);
  }

  return { deletedIds, filesRemoved, bytesFreed };
}
