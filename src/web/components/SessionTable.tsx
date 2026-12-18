import { useRef } from "react";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  CheckSquare,
  CornerDownRight,
  Eye,
  FileDiff,
  GitBranch,
  Square,
  Trash2,
} from "lucide-react";
import type { SessionSummary, SortField } from "../../shared/types.js";
import {
  formatBytes,
  formatDateTime,
  formatRelativeTime,
  shortenPath,
  sourceBadgeClasses,
  sourceLabel,
} from "../utils/format.js";

interface Props {
  sessions: SessionSummary[];
  totalCount: number;
  selectedKeys: Set<string>;
  activePeekKey: string | null;
  sortBy: SortField;
  sortDir: "asc" | "desc";
  onSort: (field: SortField) => void;
  onToggleSelect: (key: string, shiftKey: boolean, orderedKeys: string[]) => void;
  onSelectAllFiltered: () => void;
  onClearSelection: () => void;
  onInvertSelection: () => void;
  onPeek: (key: string) => void;
  onRequestDelete: () => void;
}

export function SessionTable({
  sessions,
  totalCount,
  selectedKeys,
  activePeekKey,
  sortBy,
  sortDir,
  onSort,
  onToggleSelect,
  onSelectAllFiltered,
  onClearSelection,
  onInvertSelection,
  onPeek,
  onRequestDelete,
}: Props) {
  const orderedKeys = sessions.map((s) => s.key);
  const filteredTotalBytes = sessions.reduce((acc, s) => acc + s.bytes.total, 0);

  let selectedInViewCount = 0;
  for (const s of sessions) {
    if (selectedKeys.has(s.key)) selectedInViewCount += 1;
  }
  const allInViewSelected =
    sessions.length > 0 && selectedInViewCount === sessions.length;

  // Estimate bytes for selected sessions visible in current list or overall
  const selectedCount = selectedKeys.size;
  const headerRef = useRef<HTMLDivElement>(null);

  const renderSortIcon = (field: SortField) => {
    if (sortBy !== field) return null;
    return sortDir === "asc" ? (
      <ArrowUp className="h-3 w-3 text-amber-400" />
    ) : (
      <ArrowDown className="h-3 w-3 text-amber-400" />
    );
  };

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/50">
      {/* Action / Bulk Selection Bar */}
      <div
        ref={headerRef}
        className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900/90 px-3.5 py-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center gap-2 text-zinc-300">
          <span className="font-medium">
            Showing <span className="font-mono text-zinc-100">{sessions.length}</span> of{" "}
            <span className="font-mono text-zinc-400">{totalCount}</span> sessions
          </span>
          <span className="text-zinc-600">·</span>
          <span className="font-mono text-zinc-400">
            {formatBytes(filteredTotalBytes)} matching
          </span>

          <div className="ml-2 flex items-center gap-1">
            <button
              type="button"
              onClick={allInViewSelected ? onClearSelection : onSelectAllFiltered}
              disabled={sessions.length === 0}
              className="rounded-md border border-zinc-700 bg-zinc-800 px-2 py-1 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-700 disabled:opacity-40"
            >
              {allInViewSelected
                ? "Unselect all"
                : `Select all matching (${sessions.length})`}
            </button>
            {sessions.length > 0 && (
              <button
                type="button"
                onClick={onInvertSelection}
                className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200"
              >
                Invert
              </button>
            )}
            {selectedCount > 0 && (
              <button
                type="button"
                onClick={onClearSelection}
                className="rounded-md px-2 py-1 text-[11px] text-zinc-400 hover:text-zinc-200"
              >
                Clear ({selectedCount})
              </button>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onRequestDelete}
          disabled={selectedCount === 0}
          className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Remove selected ({selectedCount})
        </button>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-zinc-800 bg-zinc-950/60 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              <th className="w-10 px-3 py-2.5">
                <button
                  type="button"
                  aria-label="Toggle select all visible"
                  onClick={
                    allInViewSelected ? onClearSelection : onSelectAllFiltered
                  }
                  className="text-zinc-400 hover:text-zinc-200"
                >
                  {allInViewSelected ? (
                    <CheckSquare className="h-4 w-4 text-amber-400" />
                  ) : (
                    <Square className="h-4 w-4" />
                  )}
                </button>
              </th>
              <th className="px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => onSort("title")}
                  className="inline-flex items-center gap-1 hover:text-zinc-300"
                >
                  Session {renderSortIcon("title")}
                </button>
              </th>
              <th className="w-28 px-3 py-2.5">Storage</th>
              <th className="w-28 px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => onSort("messageCount")}
                  className="inline-flex items-center gap-1 hover:text-zinc-300"
                >
                  Turns {renderSortIcon("messageCount")}
                </button>
              </th>
              <th className="w-36 px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => onSort("totalBytes")}
                  className="inline-flex items-center gap-1 hover:text-zinc-300"
                >
                  Size {renderSortIcon("totalBytes")}
                </button>
              </th>
              <th className="w-36 px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => onSort("timeUpdated")}
                  className="inline-flex items-center gap-1 hover:text-zinc-300"
                >
                  Updated {renderSortIcon("timeUpdated")}
                </button>
              </th>
              <th className="w-20 px-3 py-2.5 text-right">Peek</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-zinc-800/70">
            {sessions.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="px-4 py-12 text-center text-sm text-zinc-500"
                >
                  No sessions match the current filters.
                </td>
              </tr>
            ) : (
              sessions.map((s) => {
                const checked = selectedKeys.has(s.key);
                const peeking = activePeekKey === s.key;
                return (
                  <tr
                    key={s.key}
                    onClick={() => onPeek(s.key)}
                    className={`cursor-pointer transition ${
                      peeking
                        ? "bg-amber-500/10"
                        : checked
                        ? "bg-rose-500/[0.07] hover:bg-rose-500/[0.11]"
                        : "hover:bg-zinc-800/40"
                    }`}
                  >
                    <td
                      className="px-3 py-2.5 align-top"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleSelect(s.key, e.shiftKey, orderedKeys);
                      }}
                    >
                      <button
                        type="button"
                        aria-label={`Select ${s.title}`}
                        className="mt-0.5 text-zinc-400 hover:text-zinc-200"
                      >
                        {checked ? (
                          <CheckSquare className="h-4 w-4 text-rose-400" />
                        ) : (
                          <Square className="h-4 w-4" />
                        )}
                      </button>
                    </td>

                    <td className="max-w-md px-3 py-2.5 align-top">
                      <div className="flex items-start gap-1.5">
                        {s.isSubagent && (
                          <CornerDownRight
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-500"
                            aria-label="Subagent session"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-zinc-100">
                            {s.title}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-zinc-500">
                            <span>{s.id}</span>
                            {s.directory && (
                              <>
                                <span>·</span>
                                <span
                                  className="truncate text-zinc-400"
                                  title={s.directory}
                                >
                                  {shortenPath(s.directory)}
                                </span>
                              </>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            {s.isMigratedLegacy && (
                              <span className="rounded border border-violet-500/40 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-300">
                                Migrated to 2.x
                              </span>
                            )}
                            {!s.isMigratedLegacy &&
                              s.duplicateInSources.length > 0 && (
                                <span className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
                                  Also in{" "}
                                  {s.duplicateInSources
                                    .map(sourceLabel)
                                    .join(", ")}
                                </span>
                              )}
                            {s.childKeys.length > 0 && (
                              <span className="inline-flex items-center gap-0.5 rounded border border-zinc-700 bg-zinc-800/80 px-1.5 py-0.5 text-[10px] text-zinc-300">
                                <GitBranch className="h-2.5 w-2.5" />
                                {s.childKeys.length} subagent
                                {s.childKeys.length > 1 ? "s" : ""}
                              </span>
                            )}
                            {s.timeArchived !== null && (
                              <span className="inline-flex items-center gap-0.5 rounded border border-zinc-700 bg-zinc-800/80 px-1.5 py-0.5 text-[10px] text-zinc-400">
                                <Archive className="h-2.5 w-2.5" />
                                Archived
                              </span>
                            )}
                            {s.hasDiff && (
                              <span className="inline-flex items-center gap-0.5 rounded border border-zinc-700 bg-zinc-800/80 px-1.5 py-0.5 text-[10px] text-zinc-400">
                                <FileDiff className="h-2.5 w-2.5" />
                                Diffs
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="px-3 py-2.5 align-top">
                      <span
                        className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-medium ${sourceBadgeClasses(
                          s.source
                        )}`}
                      >
                        {sourceLabel(s.source)}
                      </span>
                      {s.version && (
                        <div className="mt-1 font-mono text-[10px] text-zinc-500">
                          v{s.version}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-2.5 align-top font-mono text-zinc-300">
                      <div>{s.messageCount} msgs</div>
                      <div className="text-[10px] text-zinc-500">
                        {s.eventCount > 0
                          ? `${s.eventCount} events`
                          : s.partCount > 0
                          ? `${s.partCount} parts`
                          : "—"}
                      </div>
                    </td>

                    <td className="px-3 py-2.5 align-top font-mono">
                      <div className="font-medium text-zinc-200">
                        {formatBytes(s.bytes.total)}
                      </div>
                      {s.bytes.events > 0 && (
                        <div className="text-[10px] text-amber-400/90">
                          {formatBytes(s.bytes.events)} events
                        </div>
                      )}
                    </td>

                    <td
                      className="px-3 py-2.5 align-top"
                      title={`Updated: ${formatDateTime(
                        s.timeUpdated
                      )}\nCreated: ${formatDateTime(s.timeCreated)}`}
                    >
                      <div className="text-zinc-200">
                        {formatRelativeTime(s.timeUpdated)}
                      </div>
                      <div className="font-mono text-[10px] text-zinc-500">
                        {formatDateTime(s.timeUpdated)}
                      </div>
                    </td>

                    <td className="px-3 py-2.5 text-right align-top">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onPeek(s.key);
                        }}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                          peeking
                            ? "border-amber-500/60 bg-amber-500/20 text-amber-200"
                            : "border-zinc-700 bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                        }`}
                      >
                        <Eye className="h-3 w-3" />
                        Peek
                      </button>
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
