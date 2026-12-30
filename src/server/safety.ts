import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  AgentId,
  BackupEntry,
  DeleteBackupsResult,
  RunningProcessInfo,
} from "../shared/types.js";
import { openSqlite } from "./sqlite-driver.js";

export const BACKUPS_DIR_NAME = ".trajprune-backups";
export const LEGACY_BACKUPS_DIR_NAME = ".opencode-cleaner-backups";
export const LEGACY_BACKUPS_DIR_NAMES = [
  ".agent-cleaner-backups",
  ".opencode-cleaner-backups",
] as const;

export function resolveDefaultDataDir(): string {
  if (process.platform === "win32") {
    const localAppData =
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(localAppData, "opencode");
  }
  const xdg = process.env.XDG_DATA_HOME;
  if (xdg && xdg.trim().length > 0) {
    return path.join(xdg.trim(), "opencode");
  }
  return path.join(os.homedir(), ".local", "share", "opencode");
}

export function resolveDefaultClaudeDir(): string {
  const custom = process.env.CLAUDE_CONFIG_DIR;
  if (custom && custom.trim().length > 0) {
    return expandUserPath(custom);
  }
  return path.join(os.homedir(), ".claude");
}

export function resolveClaudeAppSupportBaseDir(): string {
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support");
  }
  if (process.platform === "win32") {
    return (
      process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming")
    );
  }
  const xdg = process.env.XDG_CONFIG_HOME;
  if (xdg && xdg.trim().length > 0) {
    return xdg.trim();
  }
  return path.join(os.homedir(), ".config");
}

export function resolveDefaultClaudeDesktopSessionsDir(): string {
  const custom = process.env.CLAUDE_DESKTOP_SESSIONS_DIR;
  if (custom && custom.trim().length > 0) {
    return expandUserPath(custom);
  }
  return path.join(
    resolveClaudeAppSupportBaseDir(),
    "Claude",
    "claude-code-sessions"
  );
}

/**
 * Discovers all Claude Desktop `claude-code-sessions` directories across
 * standard and variant profiles (e.g., `Claude`, `Claude-3p`).
 */
export function resolveDefaultClaudeDesktopSessionsDirs(): Array<{
  appFolderName: string;
  rootDir: string;
}> {
  const custom = process.env.CLAUDE_DESKTOP_SESSIONS_DIR;
  if (custom && custom.trim().length > 0) {
    const resolved = expandUserPath(custom);
    return [
      {
        appFolderName: path.basename(path.dirname(resolved)) || "Claude",
        rootDir: resolved,
      },
    ];
  }

  const baseDir = resolveClaudeAppSupportBaseDir();
  const found: Array<{ appFolderName: string; rootDir: string }> = [];
  if (fs.existsSync(baseDir)) {
    try {
      for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (!/^claude(?:$|-|_)/i.test(entry.name)) continue;
        const sessionsDir = path.join(
          baseDir,
          entry.name,
          "claude-code-sessions"
        );
        if (fs.existsSync(sessionsDir)) {
          found.push({ appFolderName: entry.name, rootDir: sessionsDir });
        }
      }
    } catch {
      // ignore unreadable baseDir
    }
  }

  found.sort((a, b) => {
    if (a.appFolderName === "Claude" && b.appFolderName !== "Claude") return -1;
    if (b.appFolderName === "Claude" && a.appFolderName !== "Claude") return 1;
    return a.appFolderName.localeCompare(b.appFolderName);
  });
  return found;
}

export function resolveDefaultCodexDir(): string {
  const custom = process.env.CODEX_HOME;
  if (custom && custom.trim().length > 0) {
    return expandUserPath(custom);
  }
  return path.join(os.homedir(), ".codex");
}

export function resolveDefaultDeepSeekDir(): string {
  const custom = process.env.DSH_HOME || process.env.DEEPSEEK_HARNESS_HOME;
  if (custom && custom.trim().length > 0) {
    return expandUserPath(custom);
  }
  return path.join(os.homedir(), ".dsh");
}

export function resolveDefaultCursorDir(): string {
  const custom = process.env.CURSOR_PROJECTS_DIR
    ? path.dirname(expandUserPath(process.env.CURSOR_PROJECTS_DIR))
    : process.env.CURSOR_HOME;
  if (custom && custom.trim().length > 0) {
    return expandUserPath(custom);
  }
  return path.join(os.homedir(), ".cursor");
}

export function resolveDefaultCursorAppDir(): string {
  if (process.env.CURSOR_USER_DATA_DIR?.trim()) {
    const u = expandUserPath(process.env.CURSOR_USER_DATA_DIR);
    return path.basename(u) === "User" ? path.dirname(u) : u;
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "Cursor");
  }
  if (process.platform === "win32") {
    const appData =
      process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    return path.join(appData, "Cursor");
  }
  const xdg = process.env.XDG_CONFIG_HOME;
  if (xdg && xdg.trim().length > 0) {
    return path.join(xdg.trim(), "Cursor");
  }
  return path.join(os.homedir(), ".config", "Cursor");
}

export function resolveDefaultGrokDir(): string {
  const custom = process.env.GROK_HOME;
  if (custom && custom.trim().length > 0) {
    return expandUserPath(custom);
  }
  return path.join(os.homedir(), ".grok");
}

export function resolveDefaultAntigravityDir(): string {
  const custom = process.env.ANTIGRAVITY_HOME || process.env.AGY_DATA_DIR;
  if (custom && custom.trim().length > 0) {
    return expandUserPath(custom);
  }
  return path.join(os.homedir(), ".gemini", "antigravity");
}

export function resolveDefaultPiDir(): string {
  const custom = process.env.PI_CODING_AGENT_DIR;
  if (custom && custom.trim().length > 0) {
    return expandUserPath(custom);
  }
  return path.join(os.homedir(), ".pi", "agent");
}

const OPENCODE_DB_FILE_RE = /^opencode(?:-[a-zA-Z0-9._-]+)?\.db$/;

export function isOpenCodeDbFilename(fileName: string): boolean {
  return OPENCODE_DB_FILE_RE.test(fileName);
}

export function resolveDbPath(dataDir: string): string {
  const defaultDir = path.resolve(resolveDefaultDataDir());
  const targetDir = path.resolve(dataDir);
  if (
    targetDir === defaultDir &&
    process.env.OPENCODE_DB &&
    process.env.OPENCODE_DB.trim().length > 0
  ) {
    return path.resolve(process.env.OPENCODE_DB.trim());
  }
  return path.join(targetDir, "opencode.db");
}

/**
 * Discovers all OpenCode SQLite databases inside `dataDir`: the default
 * `opencode.db` plus channel databases like `opencode-local.db` or
 * `opencode-beta.db`. Respects an explicit `OPENCODE_DB` override when
 * targeting the default OpenCode data directory.
 */
export function resolveOpenCodeDbPaths(dataDir: string): string[] {
  const defaultDir = path.resolve(resolveDefaultDataDir());
  const targetDir = path.resolve(dataDir);
  if (
    targetDir === defaultDir &&
    process.env.OPENCODE_DB &&
    process.env.OPENCODE_DB.trim().length > 0
  ) {
    return [path.resolve(process.env.OPENCODE_DB.trim())];
  }

  const found: string[] = [];
  if (fs.existsSync(targetDir)) {
    try {
      for (const entry of fs.readdirSync(targetDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        if (!isOpenCodeDbFilename(entry.name)) continue;
        found.push(path.join(targetDir, entry.name));
      }
    } catch {
      // ignore unreadable dir
    }
  }

  if (found.length === 0) {
    return [path.join(targetDir, "opencode.db")];
  }

  // Keep primary `opencode.db` first, followed by sorted channel DBs
  found.sort((a, b) => {
    const ba = path.basename(a);
    const bb = path.basename(b);
    if (ba === "opencode.db" && bb !== "opencode.db") return -1;
    if (bb === "opencode.db" && ba !== "opencode.db") return 1;
    return ba.localeCompare(bb);
  });
  return found;
}

export function expandUserPath(input: string): string {
  const trimmed = input.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

export function getDirectoryBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  const stack = [dirPath];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          // skip unreadable file
        }
      }
    }
  }
  return total;
}

const dirBytesCache = new Map<
  string,
  { bytes: number; mtimeMs: number; expiresAt: number }
>();

export function getDirectoryBytesCached(
  dirPath: string,
  ttlMs = 60_000
): number {
  let mtimeMs = 0;
  try {
    mtimeMs = fs.statSync(dirPath).mtimeMs;
  } catch {
    return 0;
  }
  const now = Date.now();
  const cached = dirBytesCache.get(dirPath);
  if (cached && cached.mtimeMs === mtimeMs && cached.expiresAt > now) {
    return cached.bytes;
  }
  const bytes = getDirectoryBytes(dirPath);
  dirBytesCache.set(dirPath, { bytes, mtimeMs, expiresAt: now + ttlMs });
  return bytes;
}

export function getFileSizeSafe(filePath: string): number {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

export async function getDbFileStats(dbPath: string): Promise<{
  exists: boolean;
  fileBytes: number;
  walBytes: number;
  freelistBytes: number;
}> {
  if (!fs.existsSync(dbPath)) {
    return { exists: false, fileBytes: 0, walBytes: 0, freelistBytes: 0 };
  }
  const fileBytes = getFileSizeSafe(dbPath);
  const walBytes =
    getFileSizeSafe(`${dbPath}-wal`) + getFileSizeSafe(`${dbPath}-shm`);

  let freelistBytes = 0;
  try {
    const db = await openSqlite(dbPath, { readonly: true });
    try {
      const ps = db.get<{ page_size: number }>("PRAGMA page_size;");
      const fl = db.get<{ freelist_count: number }>("PRAGMA freelist_count;");
      freelistBytes =
        Number(ps?.page_size ?? 0) * Number(fl?.freelist_count ?? 0);
    } finally {
      db.close();
    }
  } catch {
    freelistBytes = 0;
  }

  return { exists: true, fileBytes, walBytes, freelistBytes };
}

export function detectRunningOpencode(): RunningProcessInfo[] {
  if (process.platform === "win32") {
    return [];
  }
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
      const spaceIdx = line.indexOf(" ");
      if (spaceIdx <= 0) continue;
      const pid = Number(line.slice(0, spaceIdx));
      const cmd = line.slice(spaceIdx + 1).trim();
      if (!Number.isFinite(pid) || pid === ownPid || pid === parentPid) continue;

      const lower = cmd.toLowerCase();
      // Exclude our own tool, editors/shells merely referencing directories, etc.
      if (
        lower.includes("trajprune") ||
        lower.includes("opencode-cleaner") ||
        lower.includes("agent-cleaner")
      ) {
        continue;
      }
      if (lower.includes("vitest") || lower.includes("esbuild")) continue;

      // Match actual opencode binary or desktop app invocation
      const firstToken = cmd.split(/\s+/)[0] ?? "";
      const base = path.basename(firstToken).toLowerCase();
      const isOpencodeBinary =
        base === "opencode" ||
        base === "opencode-cli" ||
        base === "opencode.exe" ||
        lower.includes("/opencode.app/") ||
        /(^|\s)(\S*\/)?opencode(\s|$)/.test(cmd);

      if (isOpencodeBinary) {
        matches.push({ pid, command: cmd.slice(0, 180), agent: "opencode" });
      }
    }
    return matches;
  } catch {
    return [];
  }
}

export function createBackupDir(dataDir: string, label = "cleanup"): string {
  const stamp = new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .replace("T", "_")
    .slice(0, 19);
  const backupsRoot = path.join(dataDir, BACKUPS_DIR_NAME);
  let dir = path.join(backupsRoot, `${stamp}_${label}`);
  let suffix = 1;
  while (fs.existsSync(dir)) {
    dir = path.join(backupsRoot, `${stamp}_${label}_${suffix++}`);
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export async function backupSqliteDb(
  dbPath: string,
  backupDir: string
): Promise<string | null> {
  if (!fs.existsSync(dbPath)) return null;
  const dest = path.join(backupDir, path.basename(dbPath));

  // Prefer VACUUM INTO so WAL contents are folded cleanly into a single self-contained snapshot
  try {
    const db = await openSqlite(dbPath, { readonly: true });
    try {
      const escaped = dest.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escaped}';`);
      return dest;
    } finally {
      db.close();
    }
  } catch {
    // Fallback: direct file copy (+ WAL/SHM if present)
    fs.copyFileSync(dbPath, dest);
    if (fs.existsSync(`${dbPath}-wal`)) {
      fs.copyFileSync(`${dbPath}-wal`, `${dest}-wal`);
    }
    if (fs.existsSync(`${dbPath}-shm`)) {
      fs.copyFileSync(`${dbPath}-shm`, `${dest}-shm`);
    }
    return dest;
  }
}

export function listBackups(
  dataDir: string,
  agent: AgentId = "opencode"
): BackupEntry[] {
  const rootNames = [BACKUPS_DIR_NAME, ...LEGACY_BACKUPS_DIR_NAMES];
  const out: BackupEntry[] = [];

  for (const rootName of rootNames) {
    const backupsRoot = path.join(dataDir, rootName);
    if (!fs.existsSync(backupsRoot)) continue;

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(backupsRoot, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = path.join(backupsRoot, entry.name);
      let createdAt = 0;
      try {
        const st = fs.statSync(full);
        createdAt = Math.round(st.birthtimeMs || st.mtimeMs);
      } catch {
        createdAt = 0;
      }
      out.push({
        name: entry.name,
        path: full,
        createdAt,
        bytes: getDirectoryBytes(full),
        agent,
        rootName,
      });
    }
  }

  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export function deleteBackups(
  dataDir: string,
  names: string[]
): DeleteBackupsResult {
  const roots = [
    path.resolve(dataDir, BACKUPS_DIR_NAME),
    ...LEGACY_BACKUPS_DIR_NAMES.map((dir) => path.resolve(dataDir, dir)),
  ];
  const deletedNames: string[] = [];
  const warnings: string[] = [];
  let bytesFreed = 0;

  const uniqueNames = Array.from(new Set(names));
  for (const rawName of uniqueNames) {
    const name = typeof rawName === "string" ? rawName.trim() : "";
    if (
      !name ||
      name === "." ||
      name === ".." ||
      name.includes("/") ||
      name.includes("\\") ||
      name.includes("\0") ||
      path.basename(name) !== name
    ) {
      warnings.push(`Skipped invalid backup name: ${String(rawName)}`);
      continue;
    }

    let removedThis = false;
    for (const backupsRoot of roots) {
      if (!fs.existsSync(backupsRoot)) continue;
      const target = path.resolve(backupsRoot, name);
      if (!target.startsWith(backupsRoot + path.sep)) continue;

      let lstat: fs.Stats;
      try {
        lstat = fs.lstatSync(target);
      } catch {
        continue;
      }

      if (lstat.isSymbolicLink()) {
        warnings.push(`Skipped symlink backup entry: ${name}`);
        removedThis = true;
        break;
      }

      const size = lstat.isDirectory() ? getDirectoryBytes(target) : lstat.size;
      fs.rmSync(target, { recursive: true, force: true });
      deletedNames.push(name);
      bytesFreed += size;
      removedThis = true;
      break;
    }

    if (!removedThis) {
      warnings.push(`Backup not found: ${name}`);
    }
  }

  // Remove empty backup root directories cleanly
  for (const backupsRoot of roots) {
    try {
      if (
        fs.existsSync(backupsRoot) &&
        fs.readdirSync(backupsRoot).length === 0
      ) {
        fs.rmdirSync(backupsRoot);
      }
    } catch {
      // ignore if non-empty or already removed
    }
  }

  return { deletedNames, bytesFreed, warnings };
}

export async function vacuumDatabase(dbPath: string): Promise<{
  bytesBefore: number;
  bytesAfter: number;
}> {
  const before =
    getFileSizeSafe(dbPath) +
    getFileSizeSafe(`${dbPath}-wal`) +
    getFileSizeSafe(`${dbPath}-shm`);

  if (!fs.existsSync(dbPath)) {
    return { bytesBefore: before, bytesAfter: before };
  }

  const db = await openSqlite(dbPath, { readonly: false });
  try {
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // ignore if not in WAL mode
    }
    db.exec("VACUUM;");
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // ignore
    }
  } finally {
    db.close();
  }

  const after =
    getFileSizeSafe(dbPath) +
    getFileSizeSafe(`${dbPath}-wal`) +
    getFileSizeSafe(`${dbPath}-shm`);

  return { bytesBefore: before, bytesAfter: after };
}
