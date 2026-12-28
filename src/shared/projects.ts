import type { AgentId, SessionSummary, StorageSource } from "./types.js";

export const UNASSIGNED_PROJECT_KEY = "__unassigned__";

export type ProjectSortField =
  | "totalBytes"
  | "sessionCount"
  | "timeUpdated"
  | "bloatBytes"
  | "name";

export interface ProjectSummary {
  /** Normalized project directory path, or UNASSIGNED_PROJECT_KEY when missing. */
  key: string;
  /** Short human-readable name (disambiguated with parent folder when colliding). */
  label: string;
  /** Normalized full path (or null for unassigned sessions). */
  path: string | null;
  /** Whether the directory currently exists on disk (null when non-path or unchecked). */
  directoryExists: boolean | null;
  /** Heuristic for temporary / scratch directories (e.g. /tmp, /var/folders). */
  isTempPath: boolean;
  agents: AgentId[];
  sources: StorageSource[];
  sessionCount: number;
  rootSessionCount: number;
  subagentCount: number;
  guardianCount: number;
  activeSessionCount: number;
  totalBytes: number;
  bloatBytes: number;
  visualizationsBytes: number;
  timeCreated: number;
  timeUpdated: number;
  sessionKeys: string[];
  claudeBloatSessionKeys: string[];
}

const AGENT_ORDER: Record<AgentId, number> = {
  opencode: 0,
  "claude-code": 1,
  codex: 2,
  "deepseek-harness": 3,
  cursor: 4,
  antigravity: 5,
  pi: 6,
};

/**
 * Normalize a project path by trimming whitespace and stripping trailing slashes
 * while preserving root paths (`/`, `C:\`, `C:/`).
 */
export function normalizeProjectPath(raw: string | null | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed === "/" || trimmed === "\\") return trimmed;
  if (/^[A-Za-z]:[\\/]+$/.test(trimmed)) return trimmed.slice(0, 3);
  const stripped = trimmed.replace(/[\\/]+$/, "");
  return stripped || trimmed;
}

export function isAbsoluteProjectPath(p: string): boolean {
  return p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p);
}

export function isTempProjectPath(p: string | null): boolean {
  if (!p) return false;
  const normalized = p.replace(/\\/g, "/").toLowerCase();
  return (
    normalized.startsWith("/tmp/") ||
    normalized === "/tmp" ||
    normalized.startsWith("/private/tmp/") ||
    normalized.startsWith("/var/folders/") ||
    normalized.startsWith("/private/var/folders/") ||
    normalized.includes("/appdata/local/temp/")
  );
}

export function getSessionProjectKey(
  session: Pick<SessionSummary, "directory" | "projectId">
): string {
  const dir = normalizeProjectPath(session.directory);
  if (dir) return dir;
  const pid = normalizeProjectPath(session.projectId);
  if (pid) return pid;
  return UNASSIGNED_PROJECT_KEY;
}

function splitPathSegments(p: string): string[] {
  return p.replace(/\\/g, "/").split("/").filter(Boolean);
}

/**
 * Group sessions by normalized project path and compute per-project size,
 * session counts, agent coverage, bloat/media totals, and missing-folder status.
 */
export function groupSessionsByProject(
  sessions: SessionSummary[],
  projectDirectoryExists?: Record<string, boolean>
): ProjectSummary[] {
  const map = new Map<
    string,
    {
      key: string;
      path: string | null;
      agents: Set<AgentId>;
      sources: Set<StorageSource>;
      sessionCount: number;
      rootSessionCount: number;
      subagentCount: number;
      guardianCount: number;
      activeSessionCount: number;
      totalBytes: number;
      bloatBytes: number;
      visualizationsBytes: number;
      timeCreated: number;
      timeUpdated: number;
      sessionKeys: string[];
      claudeBloatSessionKeys: string[];
    }
  >();

  for (const s of sessions) {
    const key = getSessionProjectKey(s);
    const isUnassigned = key === UNASSIGNED_PROJECT_KEY;
    let acc = map.get(key);
    if (!acc) {
      acc = {
        key,
        path: isUnassigned ? null : key,
        agents: new Set(),
        sources: new Set(),
        sessionCount: 0,
        rootSessionCount: 0,
        subagentCount: 0,
        guardianCount: 0,
        activeSessionCount: 0,
        totalBytes: 0,
        bloatBytes: 0,
        visualizationsBytes: 0,
        timeCreated: s.timeCreated,
        timeUpdated: s.timeUpdated,
        sessionKeys: [],
        claudeBloatSessionKeys: [],
      };
      map.set(key, acc);
    }

    acc.agents.add(s.agent);
    acc.sources.add(s.source);
    acc.sessionCount += 1;
    if (s.threadKind === "guardian_review") {
      acc.guardianCount += 1;
    } else if (s.isSubagent) {
      acc.subagentCount += 1;
    } else {
      acc.rootSessionCount += 1;
    }
    if (s.isActive) {
      acc.activeSessionCount += 1;
    }

    acc.totalBytes += s.bytes.total;
    const bloat = s.bloatBytes ?? 0;
    acc.bloatBytes += bloat;
    acc.visualizationsBytes += s.bytes.visualizations ?? 0;
    if (s.timeCreated > 0 && (acc.timeCreated === 0 || s.timeCreated < acc.timeCreated)) {
      acc.timeCreated = s.timeCreated;
    }
    if (s.timeUpdated > acc.timeUpdated) {
      acc.timeUpdated = s.timeUpdated;
    }
    acc.sessionKeys.push(s.key);
    if (s.agent === "claude-code" && bloat > 0) {
      acc.claudeBloatSessionKeys.push(s.key);
    }
  }

  // Compute clean display labels, disambiguating colliding basenames with parent folder
  const baseCounts = new Map<string, number>();
  for (const acc of map.values()) {
    if (!acc.path) continue;
    const segs = splitPathSegments(acc.path);
    const base = segs[segs.length - 1] ?? acc.path;
    baseCounts.set(base, (baseCounts.get(base) ?? 0) + 1);
  }

  const out: ProjectSummary[] = [];
  for (const acc of map.values()) {
    let label = "No project directory";
    if (acc.path) {
      const segs = splitPathSegments(acc.path);
      const base = segs[segs.length - 1] ?? acc.path;
      if ((baseCounts.get(base) ?? 0) > 1 && segs.length >= 2) {
        label = `${segs[segs.length - 2]}/${base}`;
      } else {
        label = base;
      }
    }

    let directoryExists: boolean | null = null;
    if (acc.path && projectDirectoryExists && acc.path in projectDirectoryExists) {
      directoryExists = projectDirectoryExists[acc.path];
    }

    out.push({
      key: acc.key,
      label,
      path: acc.path,
      directoryExists,
      isTempPath: isTempProjectPath(acc.path),
      agents: Array.from(acc.agents).sort(
        (a, b) => AGENT_ORDER[a] - AGENT_ORDER[b]
      ),
      sources: Array.from(acc.sources).sort(),
      sessionCount: acc.sessionCount,
      rootSessionCount: acc.rootSessionCount,
      subagentCount: acc.subagentCount,
      guardianCount: acc.guardianCount,
      activeSessionCount: acc.activeSessionCount,
      totalBytes: acc.totalBytes,
      bloatBytes: acc.bloatBytes,
      visualizationsBytes: acc.visualizationsBytes,
      timeCreated: acc.timeCreated,
      timeUpdated: acc.timeUpdated,
      sessionKeys: acc.sessionKeys,
      claudeBloatSessionKeys: acc.claudeBloatSessionKeys,
    });
  }

  return out;
}

export function sortProjects(
  projects: ProjectSummary[],
  sortBy: ProjectSortField = "totalBytes",
  sortDir: "asc" | "desc" = "desc"
): ProjectSummary[] {
  const mul = sortDir === "asc" ? 1 : -1;
  return [...projects].sort((a, b) => {
    let cmp = 0;
    switch (sortBy) {
      case "sessionCount":
        cmp = a.sessionCount - b.sessionCount;
        break;
      case "timeUpdated":
        cmp = a.timeUpdated - b.timeUpdated;
        break;
      case "bloatBytes":
        cmp =
          a.bloatBytes +
          a.visualizationsBytes -
          (b.bloatBytes + b.visualizationsBytes);
        break;
      case "name":
        cmp = a.label.localeCompare(b.label);
        break;
      case "totalBytes":
      default:
        cmp = a.totalBytes - b.totalBytes;
        break;
    }
    if (cmp !== 0) return cmp * mul;
    return a.key.localeCompare(b.key);
  });
}
