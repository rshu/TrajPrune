import {
  getSessionProjectKey,
  normalizeProjectPath,
  UNASSIGNED_PROJECT_KEY,
} from "./projects.js";
import type { FilterParams, SessionSummary } from "./types.js";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Parse a user-provided date/datetime string into a local-time Unix ms boundary.
 * Date-only inputs ("YYYY-MM-DD") expand to start-of-day (00:00:00.000) for `start`
 * and end-of-day (23:59:59.999) for `end` so ranges like Dec 1 – Dec 15 are inclusive.
 */
export function parseDateBoundary(
  value: string | null | undefined,
  bound: "start" | "end"
): number | null {
  if (!value || !value.trim()) return null;
  const trimmed = value.trim();

  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]) - 1;
    const day = Number(dateOnly[3]);
    const dt =
      bound === "start"
        ? new Date(year, month, day, 0, 0, 0, 0)
        : new Date(year, month, day, 23, 59, 59, 999);
    return Number.isNaN(dt.getTime()) ? null : dt.getTime();
  }

  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return null;
  return parsed;
}

export function resolveDateWindow(
  params: FilterParams
): { minMs: number | null; maxMs: number | null } {
  const mode = params.dateMode ?? "all";
  const nowMs = params.nowMs ?? Date.now();

  if (mode === "all") {
    return { minMs: null, maxMs: null };
  }

  if (mode === "within_days") {
    const days = Math.max(0, Number(params.days ?? 7));
    return { minMs: nowMs - days * MS_PER_DAY, maxMs: nowMs };
  }

  if (mode === "older_than_days") {
    const days = Math.max(0, Number(params.days ?? 30));
    return { minMs: null, maxMs: nowMs - days * MS_PER_DAY };
  }

  const minMs = parseDateBoundary(params.dateFrom, "start");
  const maxMs = parseDateBoundary(params.dateTo, "end");
  return { minMs, maxMs };
}

export function matchesDateFilter(
  timestampMs: number,
  params: FilterParams
): boolean {
  const mode = params.dateMode ?? "all";
  if (mode === "all") return true;

  const { minMs, maxMs } = resolveDateWindow(params);
  if (minMs === null && maxMs === null) return true;

  let inside = true;
  if (minMs !== null && timestampMs < minMs) inside = false;
  if (maxMs !== null && timestampMs > maxMs) inside = false;

  return params.invertDateRange ? !inside : inside;
}

export function filterSessions(
  sessions: SessionSummary[],
  params: FilterParams
): SessionSummary[] {
  const agentSet =
    params.agents && params.agents.length > 0 ? new Set(params.agents) : null;
  const sourceSet =
    params.sources && params.sources.length > 0
      ? new Set(params.sources)
      : null;
  const dateField = params.dateField ?? "timeUpdated";
  const search = params.search?.trim().toLowerCase() ?? "";
  const rawProject = params.project?.trim() ?? "";
  const project =
    rawProject === UNASSIGNED_PROJECT_KEY
      ? UNASSIGNED_PROJECT_KEY
      : normalizeProjectPath(rawProject);

  const filtered = sessions.filter((s) => {
    if (agentSet && !agentSet.has(s.agent)) return false;
    if (sourceSet && !sourceSet.has(s.source)) return false;

    const ts = dateField === "timeCreated" ? s.timeCreated : s.timeUpdated;
    if (!matchesDateFilter(ts, params)) return false;

    if (project) {
      if (project === UNASSIGNED_PROJECT_KEY) {
        if (getSessionProjectKey(s) !== UNASSIGNED_PROJECT_KEY) return false;
      } else {
        const matchKey = getSessionProjectKey(s) === project;
        const matchDir = normalizeProjectPath(s.directory) === project;
        const matchProj = normalizeProjectPath(s.projectId) === project;
        if (!matchKey && !matchDir && !matchProj) return false;
      }
    }

    if (params.roleFilter === "root" && s.isSubagent) return false;
    if (
      params.roleFilter === "subagents" &&
      (!s.isSubagent || s.threadKind === "guardian_review")
    ) {
      return false;
    }
    if (
      params.roleFilter === "guardian" &&
      s.threadKind !== "guardian_review"
    ) {
      return false;
    }

    if (params.archivedFilter === "active" && s.timeArchived !== null) {
      return false;
    }
    if (params.archivedFilter === "archived" && s.timeArchived === null) {
      return false;
    }

    if (params.onlyLegacyDuplicates && !s.isMigratedLegacy) return false;

    if (
      params.minBytes !== null &&
      params.minBytes !== undefined &&
      s.bytes.total < params.minBytes
    ) {
      return false;
    }
    if (
      params.maxBytes !== null &&
      params.maxBytes !== undefined &&
      s.bytes.total > params.maxBytes
    ) {
      return false;
    }

    if (search) {
      const haystack = [
        s.title,
        s.id,
        s.slug ?? "",
        s.directory ?? "",
        s.projectId ?? "",
        s.gitBranch ?? "",
        s.model ?? "",
        s.agentNickname ?? "",
        s.threadKind ?? "",
        s.originator ?? "",
        s.agent,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(search)) return false;
    }

    return true;
  });

  const sortBy = params.sortBy ?? "timeUpdated";
  const sortDir = params.sortDir ?? "desc";
  const mul = sortDir === "asc" ? 1 : -1;

  filtered.sort((a, b) => {
    let cmp = 0;
    switch (sortBy) {
      case "timeCreated":
        cmp = a.timeCreated - b.timeCreated;
        break;
      case "totalBytes":
        cmp = a.bytes.total - b.bytes.total;
        break;
      case "messageCount":
        cmp = a.messageCount - b.messageCount;
        break;
      case "eventBytes":
        cmp = a.bytes.events - b.bytes.events;
        break;
      case "title":
        cmp = a.title.localeCompare(b.title);
        break;
      case "timeUpdated":
      default:
        cmp = a.timeUpdated - b.timeUpdated;
        break;
    }
    if (cmp !== 0) return cmp * mul;
    return a.key.localeCompare(b.key);
  });

  return filtered;
}
