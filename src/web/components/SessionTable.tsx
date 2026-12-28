import { useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bot,
  ChevronLeft,
  ChevronRight,
  CornerDownRight,
  Eye,
  FileDiff,
  FolderOpen,
  GitBranch,
  Inbox,
  Keyboard,
  RotateCcw,
  Shield,
  Trash2,
} from "lucide-react";
import {
  getPreviewRangeKeys,
  type AnchorMode,
} from "../../shared/selection.js";
import type { SessionSummary, SortField } from "../../shared/types.js";
import { AGENT_META } from "../utils/agents.js";
import {
  formatBytes,
  formatDateTime,
  formatRelativeTime,
  shortenPath,
  sourceBadgeClasses,
  sourceLabel,
} from "../utils/format.js";
import { CheckboxBox } from "./UiPrimitives.js";

interface Props {
  sessions: SessionSummary[];
  totalCount: number;
  hasActiveFilters?: boolean;
  filterKey?: string;
  selectedKeys: Set<string>;
  selectedBytes: number;
  anchorKey: string | null;
  focusKey: string | null;
  anchorMode: AnchorMode;
  shiftHeld: boolean;
  activePeekKey: string | null;
  compact?: boolean;
  sortBy: SortField;
  sortDir: "asc" | "desc";
  onSort: (field: SortField) => void;
  onToggleSelect: (key: string, shiftKey: boolean, orderedKeys: string[]) => void;
  onRowClick: (
    key: string,
    modifiers: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean },
    orderedKeys: string[]
  ) => void;
  onSelectAllFiltered: () => void;
  onSelectPage?: (pageKeys: string[]) => void;
  onUnselectAllFiltered: () => void;
  onClearSelection: () => void;
  onInvertSelection: () => void;
  onInspectHiddenSelection?: () => void;
  onResetFilters?: () => void;
  onOpenPaths?: () => void;
  onOpenShortcuts?: () => void;
  onPeek: (key: string) => void;
  onRequestDelete: () => void;
}

function formatCompactId(id: string): string {
  if (id.length <= 16) return id;
  const cleaned = id.replace(/^session-/, "");
  return cleaned.length > 12 ? `${cleaned.slice(0, 8)}…` : cleaned;
}

export function SessionTable({
  sessions,
  totalCount,
  hasActiveFilters = false,
  filterKey,
  selectedKeys,
  selectedBytes,
  anchorKey,
  focusKey,
  anchorMode,
  shiftHeld,
  activePeekKey,
  compact = false,
  sortBy,
  sortDir,
  onSort,
  onToggleSelect,
  onRowClick,
  onSelectAllFiltered,
  onSelectPage,
  onUnselectAllFiltered,
  onClearSelection,
  onInvertSelection,
  onInspectHiddenSelection,
  onResetFilters,
  onOpenPaths,
  onOpenShortcuts,
  onPeek,
  onRequestDelete,
}: Props) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const rowRefs = useRef<Map<string, HTMLTableRowElement>>(new Map());

  const orderedKeys = useMemo(() => sessions.map((s) => s.key), [sessions]);
  const filteredTotalBytes = useMemo(
    () => sessions.reduce((acc, s) => acc + s.bytes.total, 0),
    [sessions]
  );

  const totalPages = Math.max(1, Math.ceil(sessions.length / pageSize));
  const safePage = Math.min(page, totalPages);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  // Reset pagination to page 1 whenever active agent tab or filters change
  useEffect(() => {
    setPage(1);
  }, [filterKey]);

  // Keep keyboard-focused row visible across pagination & scroll into view
  useEffect(() => {
    if (!focusKey) return;
    const idx = orderedKeys.indexOf(focusKey);
    if (idx === -1) return;
    const targetPage = Math.floor(idx / pageSize) + 1;
    if (targetPage !== page) {
      setPage(targetPage);
    }
    const raf = window.requestAnimationFrame(() => {
      rowRefs.current.get(focusKey)?.scrollIntoView({ block: "nearest" });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [focusKey, orderedKeys, pageSize]);

  const effectiveAnchor = anchorKey ?? focusKey ?? activePeekKey;
  const previewRangeKeys = useMemo(() => {
    if (!shiftHeld || !hoveredKey || !effectiveAnchor) return new Set<string>();
    return getPreviewRangeKeys(effectiveAnchor, hoveredKey, orderedKeys);
  }, [shiftHeld, hoveredKey, effectiveAnchor, orderedKeys]);

  const pageStartIdx = (safePage - 1) * pageSize;
  const visibleSessions = useMemo(
    () => sessions.slice(pageStartIdx, pageStartIdx + pageSize),
    [sessions, pageStartIdx, pageSize]
  );

  let selectedInViewCount = 0;
  for (const s of sessions) {
    if (selectedKeys.has(s.key)) selectedInViewCount += 1;
  }
  const allInViewSelected =
    sessions.length > 0 && selectedInViewCount === sessions.length;
  const someInViewSelected =
    selectedInViewCount > 0 && selectedInViewCount < sessions.length;

  const headerCheckboxState: "unchecked" | "checked" | "indeterminate" =
    allInViewSelected
      ? "checked"
      : someInViewSelected
      ? "indeterminate"
      : "unchecked";

  const selectedCount = selectedKeys.size;
  const selectedOutsideView = Math.max(0, selectedCount - selectedInViewCount);
  const headerRef = useRef<HTMLDivElement>(null);

  const renderSortIcon = (field: SortField) => {
    if (sortBy !== field) {
      return (
        <ArrowUpDown className="h-3 w-3 opacity-30 transition group-hover:opacity-80" />
      );
    }
    return sortDir === "asc" ? (
      <ArrowUp className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
    ) : (
      <ArrowDown className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
    );
  };

  const colCount = compact ? 4 : 7;

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-900/50 dark:shadow-none">
      {/* Action / Bulk Selection Bar */}
      <div
        ref={headerRef}
        className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-200 bg-zinc-50/90 px-4 py-2.5 text-[13px] dark:border-zinc-800 dark:bg-zinc-900/90"
      >
        <div className="flex flex-wrap items-center gap-2 text-zinc-700 dark:text-zinc-300">
          <span className="font-medium tabular-nums">
            Showing{" "}
            <span className="font-mono text-zinc-900 dark:text-zinc-50">
              {sessions.length === 0
                ? "0"
                : sessions.length > pageSize
                ? `${(pageStartIdx + 1).toLocaleString()}–${Math.min(
                    pageStartIdx + pageSize,
                    sessions.length
                  ).toLocaleString()} of ${sessions.length.toLocaleString()}`
                : sessions.length.toLocaleString()}
            </span>{" "}
            <span className="text-zinc-500 dark:text-zinc-400">
              ({totalCount.toLocaleString()} total)
            </span>
          </span>
          <span className="text-zinc-300 dark:text-zinc-700">·</span>
          <span className="font-mono text-xs tabular-nums text-zinc-600 dark:text-zinc-400">
            {formatBytes(filteredTotalBytes)} matching
          </span>

          <div className="ml-1 flex items-center gap-1.5">
            <button
              type="button"
              onClick={
                allInViewSelected ? onUnselectAllFiltered : onSelectAllFiltered
              }
              disabled={sessions.length === 0}
              className="rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 active:scale-[0.98] disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              {allInViewSelected
                ? selectedOutsideView > 0
                  ? "Unselect visible"
                  : "Unselect all"
                : `Select all (${sessions.length.toLocaleString()})`}
            </button>
            {sessions.length > pageSize && onSelectPage && (
              <button
                type="button"
                onClick={() => onSelectPage(visibleSessions.map((s) => s.key))}
                className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-600 transition hover:border-zinc-300 hover:text-zinc-900 active:scale-[0.98] dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
              >
                Select page ({visibleSessions.length})
              </button>
            )}
            {sessions.length > 0 && (
              <button
                type="button"
                onClick={onInvertSelection}
                className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-600 transition hover:border-zinc-300 hover:text-zinc-900 active:scale-[0.98] dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
              >
                Invert
              </button>
            )}
            {selectedCount > 0 && (
              <button
                type="button"
                onClick={onClearSelection}
                className="rounded-md px-2 py-1 text-xs text-zinc-500 transition hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
              >
                {selectedOutsideView > 0 ? "Clear all" : "Clear"} (
                {selectedCount.toLocaleString()})
              </button>
            )}
            {previewRangeKeys.size > 0 && (
              <span className="animate-occ-fade rounded-md border border-rose-300/80 bg-rose-50 px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-200">
                Shift {anchorMode === "deselect" ? "unselect" : "select"}:{" "}
                {previewRangeKeys.size.toLocaleString()} row
                {previewRangeKeys.size === 1 ? "" : "s"}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedOutsideView > 0 && (
            <button
              type="button"
              onClick={onInspectHiddenSelection}
              title={`Click to review all ${selectedCount.toLocaleString()} selected sessions (including ${selectedOutsideView.toLocaleString()} outside current tab/filter)`}
              className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 font-mono text-[11px] font-medium tabular-nums text-amber-800 transition hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300 dark:hover:bg-amber-500/25"
            >
              +{selectedOutsideView.toLocaleString()} off-view · Review
            </button>
          )}
          <button
            type="button"
            onClick={onRequestDelete}
            disabled={selectedCount === 0}
            className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 text-[13px] font-semibold tabular-nums text-white shadow-xs transition hover:bg-rose-500 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-zinc-200 disabled:text-zinc-400 disabled:shadow-none dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>
              Clean selected ({selectedCount.toLocaleString()}
              {selectedCount > 0 ? ` · ${formatBytes(selectedBytes)}` : ""})
            </span>
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table
          className={`w-full border-collapse text-left ${
            compact ? "table-fixed" : ""
          }`}
        >
          <thead>
            <tr className="border-b border-zinc-200 bg-zinc-50/80 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
              <th className="w-10 px-3.5 py-2.5">
                <button
                  type="button"
                  aria-label="Toggle select all matching"
                  onClick={
                    allInViewSelected
                      ? onUnselectAllFiltered
                      : onSelectAllFiltered
                  }
                  className="group flex items-center"
                >
                  <CheckboxBox state={headerCheckboxState} />
                </button>
              </th>
              <th className="px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => onSort("title")}
                  className="group inline-flex items-center gap-1.5 transition hover:text-zinc-900 dark:hover:text-zinc-100"
                >
                  Session {renderSortIcon("title")}
                </button>
              </th>
              <th className={compact ? "w-24 px-2.5 py-2.5" : "w-28 px-3 py-2.5"}>
                Storage
              </th>
              {!compact && (
                <th className="w-28 px-3 py-2.5">
                  <button
                    type="button"
                    onClick={() => onSort("messageCount")}
                    className="group inline-flex items-center gap-1.5 transition hover:text-zinc-900 dark:hover:text-zinc-100"
                  >
                    Turns {renderSortIcon("messageCount")}
                  </button>
                </th>
              )}
              <th className={compact ? "w-28 px-2.5 py-2.5 text-right" : "w-32 px-3 py-2.5"}>
                <button
                  type="button"
                  onClick={() => onSort("totalBytes")}
                  className="group inline-flex items-center gap-1.5 transition hover:text-zinc-900 dark:hover:text-zinc-100"
                >
                  Size {renderSortIcon("totalBytes")}
                </button>
              </th>
              {!compact && (
                <th className="w-36 px-3 py-2.5">
                  <button
                    type="button"
                    onClick={() => onSort("timeUpdated")}
                    className="group inline-flex items-center gap-1.5 transition hover:text-zinc-900 dark:hover:text-zinc-100"
                  >
                    Updated {renderSortIcon("timeUpdated")}
                  </button>
                </th>
              )}
              {!compact && (
                <th className="w-20 px-3.5 py-2.5 text-right">Peek</th>
              )}
            </tr>
          </thead>

          <tbody
            onMouseLeave={() => setHoveredKey(null)}
            className={`divide-y divide-zinc-200/75 dark:divide-zinc-800/70 ${
              shiftHeld ? "select-none" : ""
            }`}
          >
            {sessions.length === 0 ? (
              <tr>
                <td colSpan={colCount} className="px-4 py-14 text-center">
                  <div className="mx-auto flex max-w-sm flex-col items-center gap-2 text-zinc-500">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500">
                      <Inbox className="h-5 w-5" />
                    </div>
                    <div className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                      {hasActiveFilters && totalCount > 0
                        ? `No sessions match current filters (${totalCount.toLocaleString()} hidden)`
                        : "No sessions stored for this view"}
                    </div>
                    <p className="text-xs text-zinc-500">
                      {hasActiveFilters && totalCount > 0
                        ? "Clear one or more active filters to bring hidden sessions back into view."
                        : "If this agent stores data in a custom directory, point TrajPrune to it via Storage Paths."}
                    </p>
                    <div className="mt-1.5 flex items-center gap-2">
                      {hasActiveFilters && onResetFilters && (
                        <button
                          type="button"
                          onClick={onResetFilters}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Reset filters
                        </button>
                      )}
                      {totalCount === 0 && onOpenPaths && (
                        <button
                          type="button"
                          onClick={onOpenPaths}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          Configure storage paths
                        </button>
                      )}
                    </div>
                  </div>
                </td>
              </tr>
            ) : (
              visibleSessions.map((s) => {
                const checked = selectedKeys.has(s.key);
                const peeking = activePeekKey === s.key;
                const focused = focusKey === s.key;
                const inPreview = previewRangeKeys.has(s.key);
                const isAnchor = shiftHeld && effectiveAnchor === s.key;
                return (
                  <tr
                    key={s.key}
                    ref={(el) => {
                      if (el) rowRefs.current.set(s.key, el);
                      else rowRefs.current.delete(s.key);
                    }}
                    aria-selected={checked}
                    onMouseEnter={() => setHoveredKey(s.key)}
                    onMouseDown={(e) => {
                      if (e.shiftKey || e.metaKey || e.ctrlKey) {
                        e.preventDefault();
                      }
                    }}
                    onClick={(e) =>
                      onRowClick(
                        s.key,
                        {
                          shiftKey: e.shiftKey,
                          metaKey: e.metaKey,
                          ctrlKey: e.ctrlKey,
                        },
                        orderedKeys
                      )
                    }
                    className={`group cursor-pointer transition-colors ${
                      peeking
                        ? "bg-amber-50/90 shadow-[inset_3px_0_0_0_rgb(245_158_11)] dark:bg-amber-500/10 dark:shadow-[inset_3px_0_0_0_rgb(251_191_36)]"
                        : inPreview && anchorMode === "deselect"
                        ? "bg-zinc-100/90 shadow-[inset_3px_0_0_0_rgb(161_161_170)] dark:bg-zinc-800/70 dark:shadow-[inset_3px_0_0_0_rgb(113_113_122)]"
                        : inPreview
                        ? "bg-rose-50/95 shadow-[inset_3px_0_0_0_rgb(244_63_94)] dark:bg-rose-500/15 dark:shadow-[inset_3px_0_0_0_rgb(251_113_133)]"
                        : checked
                        ? "bg-rose-50/80 hover:bg-rose-50 dark:bg-rose-500/[0.07] dark:hover:bg-rose-500/[0.11]"
                        : "hover:bg-zinc-50/90 dark:hover:bg-zinc-800/45"
                    } ${
                      focused && !peeking
                        ? "ring-1 ring-inset ring-amber-400/70 dark:ring-amber-400/50"
                        : ""
                    }`}
                  >
                    <td
                      className="px-3.5 py-3 align-top"
                      onMouseDown={(e) => {
                        if (e.shiftKey || e.metaKey || e.ctrlKey) {
                          e.preventDefault();
                        }
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleSelect(s.key, e.shiftKey, orderedKeys);
                      }}
                    >
                      <button
                        type="button"
                        aria-label={`Select ${s.title}`}
                        title={
                          isAnchor
                            ? "Range anchor — Shift+Click another row to extend"
                            : "Click to select · Shift+Click for range"
                        }
                        className={`mt-0.5 flex items-center rounded-[5px] ${
                          isAnchor
                            ? "ring-2 ring-amber-500/60 ring-offset-1 ring-offset-white dark:ring-offset-zinc-950"
                            : ""
                        }`}
                      >
                        <CheckboxBox state={checked ? "checked" : "unchecked"} />
                      </button>
                    </td>

                    <td
                      className={`${
                        compact ? "max-w-md" : "max-w-xl"
                      } px-3 py-3 align-top`}
                    >
                      <div className="flex items-start gap-1.5">
                        {s.isSubagent && (
                          <CornerDownRight
                            className="mt-1 h-3.5 w-3.5 shrink-0 text-zinc-400 dark:text-zinc-500"
                            aria-label="Subagent session"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div
                            title={s.title}
                            className="truncate text-[13.5px] font-medium leading-snug text-zinc-900 dark:text-zinc-100"
                          >
                            {s.title}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11.5px] text-zinc-500">
                            <span className="shrink-0" title={s.id}>
                              {formatCompactId(s.id)}
                            </span>
                            {s.directory && (
                              <>
                                <span>·</span>
                                <span
                                  className="truncate text-zinc-600 dark:text-zinc-400"
                                  title={s.directory}
                                >
                                  {shortenPath(s.directory)}
                                </span>
                              </>
                            )}
                            {s.model && !compact && (
                              <>
                                <span>·</span>
                                <span
                                  className="max-w-[170px] truncate text-zinc-500 dark:text-zinc-400"
                                  title={s.model}
                                >
                                  {s.model.includes("/")
                                    ? s.model.split("/").pop()
                                    : s.model}
                                </span>
                              </>
                            )}
                          </div>
                          {(s.isActive ||
                            s.gitBranch ||
                            s.threadKind === "guardian_review" ||
                            s.threadKind === "fork" ||
                            ((s.agent === "codex" ||
                              s.agent === "deepseek-harness" ||
                              s.agent === "cursor" ||
                              s.agent === "antigravity") &&
                              s.isSubagent &&
                              s.threadKind !== "guardian_review") ||
                            s.isMigratedLegacy ||
                            s.duplicateInSources.length > 0 ||
                            s.childKeys.length > 0 ||
                            (s.subagentFileCount ?? 0) > 0 ||
                            s.timeArchived !== null ||
                            s.hasDiff) && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              {s.isActive && (
                                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300">
                                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                                  Live
                                </span>
                              )}
                              {s.threadKind === "fork" && (
                                <span className="inline-flex items-center gap-1 rounded-md border border-pink-300 bg-pink-50 px-1.5 py-0.5 text-[11px] font-medium text-pink-700 dark:border-pink-500/40 dark:bg-pink-500/15 dark:text-pink-300">
                                  <GitBranch className="h-3 w-3" />
                                  Forked
                                </span>
                              )}
                              {s.threadKind === "guardian_review" && (
                                <span className="inline-flex items-center gap-1 rounded-md border border-violet-300 bg-violet-50 px-1.5 py-0.5 text-[11px] font-medium text-violet-700 dark:border-violet-500/40 dark:bg-violet-500/15 dark:text-violet-300">
                                  <Shield className="h-3 w-3" />
                                  Guardian
                                </span>
                              )}
                              {(s.agent === "codex" ||
                                s.agent === "deepseek-harness" ||
                                s.agent === "cursor" ||
                                s.agent === "antigravity") &&
                                s.isSubagent &&
                                s.threadKind !== "guardian_review" && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300">
                                    <Bot className="h-3 w-3" />
                                    Subagent
                                    {s.agentNickname
                                      ? ` · ${s.agentNickname}`
                                      : ""}
                                  </span>
                                )}
                              {s.gitBranch && (
                                <span className="inline-flex max-w-[180px] items-center gap-1 truncate rounded-md border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300">
                                  <GitBranch className="h-3 w-3 shrink-0" />
                                  <span className="truncate">{s.gitBranch}</span>
                                </span>
                              )}
                              {s.isMigratedLegacy && (
                                <span className="rounded-md border border-violet-300 bg-violet-50 px-1.5 py-0.5 text-[11px] font-medium text-violet-700 dark:border-violet-500/40 dark:bg-violet-500/15 dark:text-violet-300">
                                  {s.agent === "cursor"
                                    ? "Migrated to Grok"
                                    : "Migrated to 2.x"}
                                </span>
                              )}
                              {!s.isMigratedLegacy &&
                                s.duplicateInSources.length > 0 && (
                                  <span className="rounded-md border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400">
                                    Also in{" "}
                                    {s.duplicateInSources
                                      .map(sourceLabel)
                                      .join(", ")}
                                  </span>
                                )}
                              {s.childKeys.length > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300">
                                  <GitBranch className="h-3 w-3" />
                                  {s.childKeys.length} subagent
                                  {s.childKeys.length > 1 ? "s" : ""}
                                </span>
                              )}
                              {(s.subagentFileCount ?? 0) > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-md border border-orange-200 bg-orange-50 px-1.5 py-0.5 text-[11px] font-medium text-orange-800 dark:border-orange-500/35 dark:bg-orange-500/15 dark:text-orange-300">
                                  <Bot className="h-3 w-3" />
                                  {s.subagentFileCount!.toLocaleString()} subagent
                                  {s.subagentFileCount! > 1 ? "s" : ""}
                                </span>
                              )}
                              {s.timeArchived !== null && (
                                <span className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-400">
                                  <Archive className="h-3 w-3" />
                                  Archived
                                </span>
                              )}
                              {s.hasDiff && (
                                <span className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-400">
                                  <FileDiff className="h-3 w-3" />
                                  Diffs
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>

                    <td className="px-3 py-3 align-top">
                      {(() => {
                        const AgentIcon = AGENT_META[s.agent].icon;
                        return (
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${sourceBadgeClasses(
                              s.source
                            )}`}
                          >
                            <AgentIcon className="h-3 w-3 shrink-0" />
                            {sourceLabel(s.source)}
                          </span>
                        );
                      })()}
                      {s.version && (
                        <div className="mt-1 font-mono text-[11px] tabular-nums text-zinc-500">
                          {/^\d/.test(s.version) ? `v${s.version}` : s.version}
                        </div>
                      )}
                    </td>

                    {!compact && (
                      <td className="px-3 py-3 align-top font-mono text-[13px] tabular-nums text-zinc-700 dark:text-zinc-300">
                        <div>
                          {s.agent === "claude-code" && s.messageCount === 0
                            ? "JSONL"
                            : s.agent === "codex"
                            ? s.messageCount > 0
                              ? `${s.messageCount.toLocaleString()} turns`
                              : "Rollout"
                            : s.agent === "deepseek-harness"
                            ? s.messageCount > 0
                              ? `${s.messageCount.toLocaleString()} turns`
                              : "JSONL"
                            : s.source === "cursor-grok" && s.messageCount === 0
                            ? "SQLite"
                            : s.source === "cursor-cli"
                            ? `${s.messageCount.toLocaleString()} blobs`
                            : s.agent === "antigravity"
                            ? `${s.messageCount.toLocaleString()} steps`
                            : s.agent === "pi"
                            ? `${s.messageCount.toLocaleString()} turns`
                            : `${s.messageCount.toLocaleString()} msgs`}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-zinc-500">
                          {s.agent === "claude-code"
                            ? (s.toolResultFileCount ?? 0) > 0
                              ? `${s.toolResultFileCount!.toLocaleString()} tool dumps`
                              : (s.subagentFileCount ?? 0) > 0
                              ? `${s.subagentFileCount!.toLocaleString()} subagents`
                              : "main only"
                            : s.agent === "codex"
                            ? s.originator ||
                              (s.isCompressed ? "zstd rollout" : "jsonl rollout")
                            : s.agent === "deepseek-harness"
                            ? s.partCount > 0
                              ? `${s.partCount.toLocaleString()} steps`
                              : s.originator || "zstd jsonl"
                            : s.agent === "cursor"
                            ? s.source === "cursor-grok"
                              ? s.originator || "agent-host"
                              : s.source === "cursor-vscdb"
                              ? `${s.partCount.toLocaleString()} bubbles`
                              : "store.db"
                            : s.agent === "antigravity"
                            ? s.agentNickname ||
                              (s.version === "pb" ? "legacy pb" : "sqlite + brain")
                            : s.agent === "pi"
                            ? s.originator || "jsonl tree"
                            : s.eventCount > 0
                            ? `${s.eventCount.toLocaleString()} events`
                            : s.partCount > 0
                            ? `${s.partCount.toLocaleString()} parts`
                            : "—"}
                        </div>
                      </td>
                    )}

                    <td
                      className={`py-3 align-top font-mono text-[13px] tabular-nums ${
                        compact ? "px-2.5 text-right" : "px-3"
                      }`}
                    >
                      <div className="font-medium text-zinc-900 dark:text-zinc-100">
                        {formatBytes(s.bytes.total)}
                      </div>
                      {compact ? (
                        <div className="mt-0.5 text-[11px] text-zinc-500">
                          {formatRelativeTime(s.timeUpdated)}
                        </div>
                      ) : s.agent === "claude-code" && (s.bloatBytes ?? 0) > 0 ? (
                        <div className="mt-0.5 text-[11px] text-orange-700 dark:text-orange-400/90">
                          {formatBytes(s.bloatBytes!)} bloat
                        </div>
                      ) : s.agent === "deepseek-harness" &&
                        (s.bloatBytes ?? 0) > 0 ? (
                        <div className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-400/90">
                          {formatBytes(s.bloatBytes!)} old gen
                        </div>
                      ) : s.agent === "antigravity" &&
                        (s.bloatBytes ?? 0) > 0 ? (
                        <div className="mt-0.5 text-[11px] text-teal-700 dark:text-teal-400/90">
                          {formatBytes(s.bloatBytes!)} step logs
                        </div>
                      ) : s.agent === "codex" &&
                        (s.bytes.visualizations ?? 0) > 0 ? (
                        <div className="mt-0.5 text-[11px] text-indigo-700 dark:text-indigo-400/90">
                          +{formatBytes(s.bytes.visualizations!)} media
                        </div>
                      ) : s.agent === "pi" ? (
                        s.eventCount > 0 && (
                          <div className="mt-0.5 text-[11px] text-zinc-500">
                            {s.eventCount.toLocaleString()} entries
                          </div>
                        )
                      ) : (
                        s.bytes.events > 0 && (
                          <div className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-400/90">
                            {formatBytes(s.bytes.events)} events
                          </div>
                        )
                      )}
                    </td>

                    {!compact && (
                      <td
                        className="px-3 py-3 align-top"
                        title={`Updated: ${formatDateTime(
                          s.timeUpdated
                        )}\nCreated: ${formatDateTime(s.timeCreated)}`}
                      >
                        <div className="text-[13px] font-medium tabular-nums text-zinc-800 dark:text-zinc-200">
                          {formatRelativeTime(s.timeUpdated)}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-500">
                          {formatDateTime(s.timeUpdated)}
                        </div>
                      </td>
                    )}

                    {!compact && (
                      <td className="px-3.5 py-3 text-right align-top">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onPeek(s.key);
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition active:scale-[0.97] ${
                            peeking
                              ? "border-amber-400 bg-amber-100 text-amber-900 dark:border-amber-500/60 dark:bg-amber-500/20 dark:text-amber-200"
                              : "border-zinc-300 bg-white text-zinc-700 opacity-85 group-hover:opacity-100 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                          }`}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Peek
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Footer: Selection Shortcuts + Pagination */}
      {sessions.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-zinc-200 bg-zinc-50/90 px-4 py-2.5 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-400">
          <div className="flex flex-wrap items-center gap-3">
            {sessions.length > 50 && (
              <div className="flex items-center gap-2">
                <span>Rows:</span>
                <select
                  aria-label="Rows per page"
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  className="rounded-md border border-zinc-300 bg-white px-2 py-1 font-mono text-xs tabular-nums text-zinc-800 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
                >
                  <option value={50} className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">50</option>
                  <option value={100} className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">100</option>
                  <option value={250} className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">250</option>
                </select>
              </div>
            )}
            <div className="hidden flex-wrap items-center gap-2 text-[11px] text-zinc-500 sm:flex">
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded border border-zinc-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400">
                  Shift
                </kbd>
                <span>+ Click / ↑↓ range</span>
              </span>
              <span className="text-zinc-300 dark:text-zinc-700">·</span>
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded border border-zinc-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400">
                  Space
                </kbd>
                <span>toggle</span>
              </span>
              <span className="text-zinc-300 dark:text-zinc-700">·</span>
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded border border-zinc-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400">
                  x
                </kbd>
                <span>mark &amp; next</span>
              </span>
              <span className="text-zinc-300 dark:text-zinc-700">·</span>
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded border border-zinc-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400">
                  /
                </kbd>
                <span>search</span>
              </span>
              {onOpenShortcuts && (
                <>
                  <span className="text-zinc-300 dark:text-zinc-700">·</span>
                  <button
                    type="button"
                    onClick={onOpenShortcuts}
                    className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-zinc-600 transition hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                  >
                    <Keyboard className="h-3 w-3" />
                    <span>All shortcuts</span>
                    <kbd className="rounded border border-zinc-300 bg-white px-1 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400">
                      ?
                    </kbd>
                  </button>
                </>
              )}
            </div>
          </div>

          {sessions.length > 50 && (
            <div className="flex items-center gap-1.5">
              <span className="mr-1.5 font-mono text-xs tabular-nums text-zinc-600 dark:text-zinc-400">
                Page {safePage.toLocaleString()} / {totalPages.toLocaleString()}
              </span>
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage(1)}
                className="rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                First
              </button>
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-0.5 rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-0.5 rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage(totalPages)}
                className="rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                Last
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
