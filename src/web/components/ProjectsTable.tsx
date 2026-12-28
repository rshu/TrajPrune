import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ExternalLink,
  Folder,
  FolderX,
  Scissors,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { ProjectSortField, ProjectSummary } from "../../shared/projects.js";
import { sortProjects } from "../../shared/projects.js";
import {
  clearSelectionState,
  createSelectionState,
  deselectKeysInView,
  getPreviewRangeKeys,
  pruneSelectionState,
  selectKeysInView,
  selectRangeTo,
  toggleSingleSelection,
  type SelectionState,
} from "../../shared/selection.js";
import type { AgentId, DeleteMode } from "../../shared/types.js";
import { AGENT_META } from "../utils/agents.js";
import {
  formatBytes,
  formatDateTime,
  formatRelativeTime,
  shortenPath,
} from "../utils/format.js";
import { CheckboxBox } from "./UiPrimitives.js";

type ProjectScopeFilter = "all" | "missing" | "bloat";

interface Props {
  projects: ProjectSummary[];
  activeProjectFilter: string | null;
  hasActiveFilters: boolean;
  shiftHeld: boolean;
  onInspectProject: (projectKey: string) => void;
  onCleanSessions: (sessionKeys: string[], mode: DeleteMode) => void;
}

function agentPillClass(agent: AgentId): string {
  return AGENT_META[agent].pillClass;
}

function agentShortLabel(agent: AgentId): string {
  return AGENT_META[agent].shortLabel;
}

export function ProjectsTable({
  projects,
  activeProjectFilter,
  hasActiveFilters,
  shiftHeld,
  onInspectProject,
  onCleanSessions,
}: Props) {
  const [scopeFilter, setScopeFilter] = useState<ProjectScopeFilter>("all");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<ProjectSortField>("totalBytes");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [selection, setSelection] = useState<SelectionState>(() =>
    createSelectionState()
  );
  const [hoverKey, setHoverKey] = useState<string | null>(null);

  // Prune selections whenever the underlying project list changes (e.g. after deletion or tab switch)
  useEffect(() => {
    const valid = new Set(projects.map((p) => p.key));
    setSelection((prev) => pruneSelectionState(prev, valid));
  }, [projects]);

  const missingCount = useMemo(
    () => projects.filter((p) => p.directoryExists === false).length,
    [projects]
  );

  const bloatProjectCount = useMemo(
    () =>
      projects.filter((p) => p.bloatBytes > 0 || p.visualizationsBytes > 0)
        .length,
    [projects]
  );

  const visibleProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = projects.filter((p) => {
      if (scopeFilter === "missing" && p.directoryExists !== false) {
        return false;
      }
      if (
        scopeFilter === "bloat" &&
        p.bloatBytes <= 0 &&
        p.visualizationsBytes <= 0
      ) {
        return false;
      }
      if (q) {
        const hay = `${p.label} ${p.path ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortProjects(filtered, sortBy, sortDir);
  }, [projects, scopeFilter, search, sortBy, sortDir]);

  const orderedVisibleKeys = useMemo(
    () => visibleProjects.map((p) => p.key),
    [visibleProjects]
  );

  const maxProjectBytes = useMemo(
    () =>
      visibleProjects.reduce((max, p) => Math.max(max, p.totalBytes), 0) || 1,
    [visibleProjects]
  );

  const totals = useMemo(() => {
    let sessions = 0;
    let bytes = 0;
    for (const p of visibleProjects) {
      sessions += p.sessionCount;
      bytes += p.totalBytes;
    }
    return { sessions, bytes };
  }, [visibleProjects]);

  const byKey = useMemo(
    () => new Map(projects.map((p) => [p.key, p])),
    [projects]
  );

  const selectedSummary = useMemo(() => {
    const sessionKeys: string[] = [];
    const claudeBloatKeys: string[] = [];
    let totalBytes = 0;
    let totalBloatBytes = 0;
    let projectCount = 0;

    for (const k of selection.selected) {
      const p = byKey.get(k);
      if (!p) continue;
      projectCount += 1;
      totalBytes += p.totalBytes;
      totalBloatBytes += p.bloatBytes;
      sessionKeys.push(...p.sessionKeys);
      claudeBloatKeys.push(...p.claudeBloatSessionKeys);
    }

    return {
      projectCount,
      sessionKeys,
      claudeBloatKeys,
      totalBytes,
      totalBloatBytes,
    };
  }, [selection.selected, byKey]);

  const selectedVisibleCount = useMemo(
    () => orderedVisibleKeys.filter((k) => selection.selected.has(k)).length,
    [orderedVisibleKeys, selection.selected]
  );
  const allVisibleSelected =
    orderedVisibleKeys.length > 0 &&
    selectedVisibleCount === orderedVisibleKeys.length;
  const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected;

  const previewRange = useMemo(() => {
    if (!shiftHeld || !hoverKey) return new Set<string>();
    const anchor = selection.anchorKey ?? selection.focusKey;
    return getPreviewRangeKeys(anchor, hoverKey, orderedVisibleKeys);
  }, [shiftHeld, hoverKey, selection.anchorKey, selection.focusKey, orderedVisibleKeys]);

  const handleToggleProject = (key: string, shiftKey: boolean) => {
    setSelection((prev) =>
      shiftKey
        ? selectRangeTo(prev, key, orderedVisibleKeys, prev.focusKey)
        : toggleSingleSelection(prev, key)
    );
  };

  const toggleSort = (field: ProjectSortField) => {
    if (sortBy === field) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(field);
      setSortDir(field === "name" ? "asc" : "desc");
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-900/50 dark:shadow-none">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/90 bg-zinc-50/70 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900/80">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-zinc-200 bg-white p-0.5 text-xs dark:border-zinc-800 dark:bg-zinc-950">
            <button
              type="button"
              onClick={() => setScopeFilter("all")}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                scopeFilter === "all"
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                  : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              All ({projects.length})
            </button>
            <button
              type="button"
              onClick={() => setScopeFilter("missing")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                scopeFilter === "missing"
                  ? "bg-amber-600 text-white dark:bg-amber-500 dark:text-zinc-950"
                  : missingCount > 0
                  ? "text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-500/10"
                  : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-500 dark:hover:text-zinc-200"
              }`}
            >
              <FolderX className="h-3 w-3" />
              Missing folders ({missingCount})
            </button>
            <button
              type="button"
              onClick={() => setScopeFilter("bloat")}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                scopeFilter === "bloat"
                  ? "bg-orange-600 text-white dark:bg-orange-500 dark:text-zinc-950"
                  : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              With bloat &amp; media ({bloatProjectCount})
            </button>
          </div>

          {hasActiveFilters && (
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-300/80 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-300">
              Scoped by active filters
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter projects..."
              aria-label="Filter projects by name or path"
              className="h-8 w-48 rounded-lg border border-zinc-300 bg-white pl-8 pr-7 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-amber-500/70 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500 sm:w-56"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear project search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="relative inline-flex items-center">
            <select
              aria-label="Sort projects"
              value={sortBy}
              onChange={(e) => {
                const field = e.target.value as ProjectSortField;
                setSortBy(field);
                setSortDir(field === "name" ? "asc" : "desc");
              }}
              className="h-8 appearance-none rounded-lg border border-zinc-300 bg-white pl-2.5 pr-7 text-xs font-medium text-zinc-700 focus:border-amber-500/70 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200"
            >
              <option value="totalBytes">Sort: Size</option>
              <option value="sessionCount">Sort: Sessions</option>
              <option value="bloatBytes">Sort: Bloat &amp; Media</option>
              <option value="timeUpdated">Sort: Last Activity</option>
              <option value="name">Sort: Name</option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-zinc-400" />
          </div>

          <button
            type="button"
            onClick={() => setSortDir((d) => (d === "desc" ? "asc" : "desc"))}
            title={sortDir === "desc" ? "Descending" : "Ascending"}
            aria-label="Toggle sort direction"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-300 bg-white text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            {sortDir === "desc" ? (
              <ArrowDown className="h-3.5 w-3.5" />
            ) : (
              <ArrowUp className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Bulk Selection Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 bg-white px-4 py-2.5 text-xs dark:border-zinc-800/80 dark:bg-zinc-950/40">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
            {visibleProjects.length} project
            {visibleProjects.length === 1 ? "" : "s"} ·{" "}
            {totals.sessions.toLocaleString()} sessions ·{" "}
            <strong className="font-semibold text-zinc-900 dark:text-zinc-100">
              {formatBytes(totals.bytes)}
            </strong>
          </span>

          {visibleProjects.length > 0 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setSelection((prev) =>
                    allVisibleSelected
                      ? deselectKeysInView(prev, orderedVisibleKeys)
                      : selectKeysInView(prev, orderedVisibleKeys)
                  )
                }
                className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                {allVisibleSelected ? "Unselect visible" : "Select visible"}
              </button>
              {selectedSummary.projectCount > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setSelection((prev) => clearSelectionState(prev))
                  }
                  className="rounded-md px-2 py-0.5 text-[11px] font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                >
                  Clear ({selectedSummary.projectCount})
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedSummary.projectCount > 0 ? (
            <>
              <span className="font-mono text-[11px] tabular-nums text-zinc-600 dark:text-zinc-300">
                Selected:{" "}
                <strong className="text-zinc-900 dark:text-zinc-100">
                  {selectedSummary.projectCount} project
                  {selectedSummary.projectCount === 1 ? "" : "s"}
                </strong>{" "}
                ({selectedSummary.sessionKeys.length.toLocaleString()} sessions ·{" "}
                {formatBytes(selectedSummary.totalBytes)})
              </span>

              {selectedSummary.claudeBloatKeys.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onCleanSessions(
                      selectedSummary.claudeBloatKeys,
                      "prune_bloat"
                    )
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-orange-300 bg-orange-50 px-3 text-xs font-semibold text-orange-800 transition hover:bg-orange-100 active:scale-[0.98] dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-200 dark:hover:bg-orange-500/25"
                >
                  <Scissors className="h-3.5 w-3.5" />
                  Prune Bloat ({formatBytes(selectedSummary.totalBloatBytes)})
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  onCleanSessions(selectedSummary.sessionKeys, "delete")
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white shadow-xs transition hover:bg-rose-500 active:scale-[0.98]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clean Selected ({selectedSummary.projectCount})
              </button>
            </>
          ) : (
            <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
              Tip: Select projects (Shift+Click for range) or use row actions to
              clean by project
            </span>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-zinc-200/90 bg-zinc-50/50 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/40 dark:text-zinc-400">
              <th className="w-10 px-4 py-2.5">
                <button
                  type="button"
                  aria-label="Select all visible projects"
                  onClick={() =>
                    setSelection((prev) =>
                      allVisibleSelected
                        ? deselectKeysInView(prev, orderedVisibleKeys)
                        : selectKeysInView(prev, orderedVisibleKeys)
                    )
                  }
                  className="group flex items-center"
                >
                  <CheckboxBox
                    state={
                      allVisibleSelected
                        ? "checked"
                        : someVisibleSelected
                        ? "indeterminate"
                        : "unchecked"
                    }
                  />
                </button>
              </th>
              <th className="px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => toggleSort("name")}
                  className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-100"
                >
                  Project
                  {sortBy === "name" &&
                    (sortDir === "asc" ? (
                      <ArrowUp className="h-3 w-3" />
                    ) : (
                      <ArrowDown className="h-3 w-3" />
                    ))}
                </button>
              </th>
              <th className="px-3 py-2.5">Agents</th>
              <th className="px-3 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort("sessionCount")}
                  className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-100"
                >
                  Sessions
                  {sortBy === "sessionCount" &&
                    (sortDir === "asc" ? (
                      <ArrowUp className="h-3 w-3" />
                    ) : (
                      <ArrowDown className="h-3 w-3" />
                    ))}
                </button>
              </th>
              <th className="min-w-[155px] px-3 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort("totalBytes")}
                  className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-100"
                >
                  Size
                  {sortBy === "totalBytes" &&
                    (sortDir === "asc" ? (
                      <ArrowUp className="h-3 w-3" />
                    ) : (
                      <ArrowDown className="h-3 w-3" />
                    ))}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort("timeUpdated")}
                  className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-100"
                >
                  Updated
                  {sortBy === "timeUpdated" &&
                    (sortDir === "asc" ? (
                      <ArrowUp className="h-3 w-3" />
                    ) : (
                      <ArrowDown className="h-3 w-3" />
                    ))}
                </button>
              </th>
              <th className="px-4 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
            {visibleProjects.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="px-6 py-12 text-center text-sm text-zinc-500 dark:text-zinc-400"
                >
                  {scopeFilter === "missing"
                    ? "All projects currently exist on disk."
                    : scopeFilter === "bloat"
                    ? "No projects have reclaimable Claude bloat or Codex media."
                    : "No projects match the current filter."}
                </td>
              </tr>
            ) : (
              visibleProjects.map((p) => {
                const checked = selection.selected.has(p.key);
                const inPreview = previewRange.has(p.key);
                const barPct = Math.max(
                  2,
                  Math.min(100, Math.round((p.totalBytes / maxProjectBytes) * 100))
                );
                const isPinned = activeProjectFilter === p.key;

                return (
                  <tr
                    key={p.key}
                    onMouseEnter={() => setHoverKey(p.key)}
                    onMouseLeave={() =>
                      setHoverKey((cur) => (cur === p.key ? null : cur))
                    }
                    onMouseDown={(e) => {
                      if (e.shiftKey) e.preventDefault();
                    }}
                    onClick={(e) => {
                      const target = e.target as HTMLElement;
                      if (target.closest("button") || target.closest("input")) {
                        return;
                      }
                      if (e.shiftKey || e.metaKey || e.ctrlKey) {
                        handleToggleProject(p.key, e.shiftKey);
                        return;
                      }
                      onInspectProject(p.key);
                    }}
                    className={`group cursor-pointer transition-colors ${
                      checked
                        ? "bg-rose-50/80 hover:bg-rose-50 dark:bg-rose-500/[0.07] dark:hover:bg-rose-500/[0.11]"
                        : inPreview
                        ? "bg-rose-50/90 dark:bg-rose-500/15"
                        : "hover:bg-zinc-50/90 dark:hover:bg-zinc-800/40"
                    }`}
                  >
                    <td
                      className="px-4 py-3 align-middle"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleProject(p.key, e.shiftKey);
                      }}
                    >
                      <button
                        type="button"
                        aria-label={`Select project ${p.label}`}
                        className="group flex items-center"
                      >
                        <CheckboxBox state={checked ? "checked" : "unchecked"} />
                      </button>
                    </td>

                    <td className="max-w-md px-3 py-3 align-middle">
                      <div className="flex items-start gap-2.5">
                        <span
                          className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                            p.directoryExists === false
                              ? "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400"
                              : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                          }`}
                        >
                          {p.directoryExists === false ? (
                            <FolderX className="h-3.5 w-3.5" />
                          ) : (
                            <Folder className="h-3.5 w-3.5" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              title={p.path ?? "No project directory"}
                              className="truncate font-semibold text-zinc-900 dark:text-zinc-100"
                            >
                              {p.label}
                            </span>
                            {p.directoryExists === false && (
                              <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300">
                                Missing on disk
                              </span>
                            )}
                            {p.isTempPath && (
                              <span className="rounded border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400">
                                Temp
                              </span>
                            )}
                            {p.activeSessionCount > 0 && (
                              <span className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300">
                                <AlertTriangle className="h-2.5 w-2.5" />
                                {p.activeSessionCount} live
                              </span>
                            )}
                            {isPinned && (
                              <span className="rounded border border-indigo-300 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300">
                                Active filter
                              </span>
                            )}
                          </div>
                          <div
                            title={p.path ?? undefined}
                            className="mt-0.5 truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400"
                          >
                            {p.path ? shortenPath(p.path) : "(no directory metadata)"}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="px-3 py-3 align-middle">
                      <div className="flex flex-wrap items-center gap-1">
                        {p.agents.map((a) => {
                          const AgentIcon = AGENT_META[a].icon;
                          return (
                            <span
                              key={a}
                              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${agentPillClass(
                                a
                              )}`}
                            >
                              <AgentIcon className="h-2.5 w-2.5 shrink-0" />
                              {agentShortLabel(a)}
                            </span>
                          );
                        })}
                      </div>
                    </td>

                    <td className="px-3 py-3 text-right align-middle font-mono tabular-nums">
                      <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                        {p.sessionCount.toLocaleString()}
                      </div>
                      {(p.subagentCount > 0 || p.guardianCount > 0) && (
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {[
                            p.rootSessionCount > 0
                              ? `${p.rootSessionCount} main`
                              : null,
                            p.subagentCount > 0 ? `${p.subagentCount} sub` : null,
                            p.guardianCount > 0
                              ? `${p.guardianCount} guard`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-3 text-right align-middle font-mono tabular-nums">
                      <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                        {formatBytes(p.totalBytes)}
                      </div>
                      <div className="mt-1 ml-auto h-1.5 w-24 overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800">
                        <div
                          className="h-full rounded-full bg-amber-500/80 dark:bg-amber-400/80"
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                      {(p.bloatBytes > 0 || p.visualizationsBytes > 0) && (
                        <div className="mt-0.5 text-[10px] text-orange-700 dark:text-orange-300">
                          {[
                            p.bloatBytes > 0
                              ? `${formatBytes(p.bloatBytes)} bloat`
                              : null,
                            p.visualizationsBytes > 0
                              ? `${formatBytes(p.visualizationsBytes)} media`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      )}
                    </td>

                    <td
                      className="whitespace-nowrap px-3 py-3 text-right align-middle font-mono text-xs tabular-nums text-zinc-600 dark:text-zinc-400"
                      title={formatDateTime(p.timeUpdated)}
                    >
                      {formatRelativeTime(p.timeUpdated)}
                    </td>

                    <td className="whitespace-nowrap px-4 py-3 text-right align-middle">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onInspectProject(p.key)}
                          title="Inspect sessions in this project"
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                        >
                          <ExternalLink className="h-3 w-3" />
                          Sessions
                        </button>
                        <span
                          aria-hidden="true"
                          className="mx-0.5 h-4 w-px bg-zinc-200 dark:bg-zinc-800"
                        />
                        {p.bloatBytes > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              onCleanSessions(
                                p.claudeBloatSessionKeys,
                                "prune_bloat"
                              )
                            }
                            title={`Prune ${formatBytes(
                              p.bloatBytes
                            )} of Claude Code subagent & tool-result bloat`}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-orange-300 bg-orange-50 px-2 text-xs font-medium text-orange-800 transition hover:bg-orange-100 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-200 dark:hover:bg-orange-500/25"
                          >
                            <Scissors className="h-3 w-3" />
                            Prune
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            onCleanSessions(p.sessionKeys, "delete")
                          }
                          title={`Clean ${p.sessionCount} session${
                            p.sessionCount === 1 ? "" : "s"
                          } in ${p.label}`}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-300 bg-rose-50 px-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-200 dark:hover:bg-rose-500/25"
                        >
                          <Trash2 className="h-3 w-3" />
                          Clean
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
