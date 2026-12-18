import {
  ArrowLeftRight,
  Calendar,
  Clock,
  Copy,
  RotateCcw,
  Search,
} from "lucide-react";
import type {
  DateFilterMode,
  FilterParams,
  StorageSource,
} from "../../shared/types.js";
import {
  describeDateFilter,
  sourceLabel,
  toDateInputValue,
} from "../utils/format.js";

interface Props {
  filter: FilterParams;
  projects: string[];
  migratedLegacyCount: number;
  onChange: (next: FilterParams) => void;
  onReset: () => void;
}

const ALL_SOURCES: StorageSource[] = ["json-v1", "sqlite-v1", "sqlite-v2"];
const WITHIN_PRESETS = [1, 3, 7, 14, 30, 90];
const OLDER_PRESETS = [7, 14, 30, 60, 90, 180];

export function FilterBar({
  filter,
  projects,
  migratedLegacyCount,
  onChange,
  onReset,
}: Props) {
  const mode: DateFilterMode = filter.dateMode ?? "all";
  const dateField = filter.dateField ?? "timeUpdated";
  const selectedSources = filter.sources ?? [];

  const update = (patch: Partial<FilterParams>) => {
    onChange({ ...filter, ...patch });
  };

  const toggleSource = (src: StorageSource) => {
    const current = new Set(selectedSources);
    if (current.has(src)) current.delete(src);
    else current.add(src);
    update({ sources: Array.from(current) });
  };

  const setDateMode = (nextMode: DateFilterMode) => {
    if (nextMode === "within_days") {
      update({ dateMode: nextMode, days: filter.days ?? 7 });
    } else if (nextMode === "older_than_days") {
      update({ dateMode: nextMode, days: filter.days ?? 30 });
    } else if (nextMode === "between") {
      const now = new Date();
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      update({
        dateMode: nextMode,
        dateFrom: filter.dateFrom ?? toDateInputValue(startOfMonth),
        dateTo: filter.dateTo ?? toDateInputValue(now),
      });
    } else {
      update({ dateMode: "all", invertDateRange: false });
    }
  };

  const applyQuickRange = (preset: "this_month" | "last_month" | "dec_1_15") => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    if (preset === "this_month") {
      update({
        dateMode: "between",
        dateFrom: toDateInputValue(new Date(y, m, 1)),
        dateTo: toDateInputValue(now),
      });
    } else if (preset === "last_month") {
      update({
        dateMode: "between",
        dateFrom: toDateInputValue(new Date(y, m - 1, 1)),
        dateTo: toDateInputValue(new Date(y, m, 0)),
      });
    } else {
      update({
        dateMode: "between",
        dateFrom: `${y}-12-01`,
        dateTo: `${y}-12-15`,
      });
    }
  };

  const hasActiveFilters =
    mode !== "all" ||
    selectedSources.length > 0 ||
    Boolean(filter.search?.trim()) ||
    Boolean(filter.project) ||
    (filter.roleFilter && filter.roleFilter !== "all") ||
    (filter.archivedFilter && filter.archivedFilter !== "all") ||
    Boolean(filter.onlyLegacyDuplicates) ||
    Boolean(filter.minBytes);

  return (
    <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3.5">
      {/* Row 1: Date & Range Filtering */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400">
          <Calendar className="h-3.5 w-3.5 text-amber-400" />
          <span>Range</span>
        </div>

        {/* Mode segmented selector */}
        <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
          {(
            [
              ["all", "All time"],
              ["within_days", "Less than N days"],
              ["older_than_days", "Older than N days"],
              ["between", "Custom date range"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setDateMode(value)}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                mode === value
                  ? "bg-zinc-800 text-zinc-100 shadow-sm"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Timestamp field toggle */}
        <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-400">
          <Clock className="h-3 w-3" />
          <select
            aria-label="Timestamp field"
            value={dateField}
            onChange={(e) =>
              update({
                dateField: e.target.value as "timeUpdated" | "timeCreated",
              })
            }
            className="bg-transparent text-zinc-200 focus:outline-none"
          >
            <option value="timeUpdated" className="bg-zinc-900">
              Updated
            </option>
            <option value="timeCreated" className="bg-zinc-900">
              Created
            </option>
          </select>
        </div>

        {/* Invert range toggle */}
        {mode !== "all" && (
          <button
            type="button"
            onClick={() => update({ invertDateRange: !filter.invertDateRange })}
            title="Match sessions OUTSIDE the selected time window (keep matching range, select everything else)"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              filter.invertDateRange
                ? "border-rose-500/50 bg-rose-500/15 text-rose-200"
                : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
            }`}
          >
            <ArrowLeftRight className="h-3 w-3" />
            {filter.invertDateRange ? "Outside range" : "Inside range"}
          </button>
        )}

        <div className="ml-auto flex items-center gap-2">
          <span className="hidden rounded-md bg-zinc-950 px-2 py-1 font-mono text-[11px] text-zinc-400 md:inline">
            {describeDateFilter(filter)}
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Dynamic Date Range Controls */}
      {mode === "within_days" && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/70 px-3 py-2 text-xs">
          <span className="text-zinc-400">Match sessions within last:</span>
          <div className="flex flex-wrap gap-1">
            {WITHIN_PRESETS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => update({ days: d })}
                className={`rounded-md border px-2 py-0.5 font-mono transition ${
                  (filter.days ?? 7) === d
                    ? "border-amber-500/60 bg-amber-500/15 text-amber-200"
                    : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                }`}
              >
                &lt; {d}d
              </button>
            ))}
          </div>
          <label className="ml-2 inline-flex items-center gap-1.5 text-zinc-400">
            Custom:
            <input
              type="number"
              min={0}
              max={3650}
              value={filter.days ?? 7}
              onChange={(e) =>
                update({ days: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-16 rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-zinc-100 focus:border-amber-500 focus:outline-none"
            />
            <span>days</span>
          </label>
        </div>
      )}

      {mode === "older_than_days" && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/70 px-3 py-2 text-xs">
          <span className="text-zinc-400">Match sessions older than:</span>
          <div className="flex flex-wrap gap-1">
            {OLDER_PRESETS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => update({ days: d })}
                className={`rounded-md border px-2 py-0.5 font-mono transition ${
                  (filter.days ?? 30) === d
                    ? "border-amber-500/60 bg-amber-500/15 text-amber-200"
                    : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                }`}
              >
                &gt; {d}d
              </button>
            ))}
          </div>
          <label className="ml-2 inline-flex items-center gap-1.5 text-zinc-400">
            Custom:
            <input
              type="number"
              min={0}
              max={3650}
              value={filter.days ?? 30}
              onChange={(e) =>
                update({ days: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-16 rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-zinc-100 focus:border-amber-500 focus:outline-none"
            />
            <span>days</span>
          </label>
        </div>
      )}

      {mode === "between" && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-zinc-800/80 bg-zinc-950/70 px-3 py-2 text-xs">
          <label className="inline-flex items-center gap-1.5 text-zinc-400">
            <span>From</span>
            <input
              type="date"
              value={filter.dateFrom ?? ""}
              onChange={(e) => update({ dateFrom: e.target.value || null })}
              className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 font-mono text-zinc-100 focus:border-amber-500 focus:outline-none"
            />
          </label>
          <label className="inline-flex items-center gap-1.5 text-zinc-400">
            <span>To (inclusive)</span>
            <input
              type="date"
              value={filter.dateTo ?? ""}
              onChange={(e) => update({ dateTo: e.target.value || null })}
              className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 font-mono text-zinc-100 focus:border-amber-500 focus:outline-none"
            />
          </label>

          <div className="flex flex-wrap items-center gap-1 text-[11px]">
            <span className="text-zinc-500">Quick:</span>
            <button
              type="button"
              onClick={() => applyQuickRange("dec_1_15")}
              className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800"
            >
              Dec 1 – Dec 15
            </button>
            <button
              type="button"
              onClick={() => applyQuickRange("this_month")}
              className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800"
            >
              This month
            </button>
            <button
              type="button"
              onClick={() => applyQuickRange("last_month")}
              className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800"
            >
              Last month
            </button>
          </div>
        </div>
      )}

      {/* Row 2: Search, Storage Sources, Project, Hierarchy, Size, Duplicates */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            placeholder="Search title, session ID, slug, directory, model…"
            value={filter.search ?? ""}
            onChange={(e) => update({ search: e.target.value })}
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-1.5 pl-8 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-600 focus:outline-none"
          />
        </div>

        {/* Source multi-select pills */}
        <div className="flex items-center gap-1">
          {ALL_SOURCES.map((src) => {
            const active = selectedSources.includes(src);
            const activeStyle =
              src === "json-v1"
                ? "border-amber-500/60 bg-amber-500/15 text-amber-200"
                : src === "sqlite-v1"
                ? "border-sky-500/60 bg-sky-500/15 text-sky-200"
                : "border-emerald-500/60 bg-emerald-500/15 text-emerald-200";
            return (
              <button
                key={src}
                type="button"
                onClick={() => toggleSource(src)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  active
                    ? activeStyle
                    : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                }`}
              >
                {sourceLabel(src)}
              </button>
            );
          })}
        </div>

        {/* Project filter */}
        <select
          aria-label="Filter by project"
          value={filter.project ?? ""}
          onChange={(e) => update({ project: e.target.value || null })}
          className="max-w-[200px] rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-zinc-600 focus:outline-none"
        >
          <option value="" className="bg-zinc-900">
            All projects ({projects.length})
          </option>
          {projects.map((p) => (
            <option key={p} value={p} className="bg-zinc-900">
              {p}
            </option>
          ))}
        </select>

        {/* Role filter */}
        <select
          aria-label="Filter by hierarchy"
          value={filter.roleFilter ?? "all"}
          onChange={(e) =>
            update({
              roleFilter: e.target.value as "all" | "root" | "subagents",
            })
          }
          className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-zinc-600 focus:outline-none"
        >
          <option value="all" className="bg-zinc-900">
            Root + subagents
          </option>
          <option value="root" className="bg-zinc-900">
            Root sessions only
          </option>
          <option value="subagents" className="bg-zinc-900">
            Subagents only
          </option>
        </select>

        {/* Min size */}
        <select
          aria-label="Minimum size"
          value={String(filter.minBytes ?? "")}
          onChange={(e) =>
            update({
              minBytes: e.target.value ? Number(e.target.value) : null,
            })
          }
          className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-zinc-600 focus:outline-none"
        >
          <option value="" className="bg-zinc-900">
            Any size
          </option>
          <option value={String(100 * 1024)} className="bg-zinc-900">
            &gt;= 100 KB
          </option>
          <option value={String(1024 * 1024)} className="bg-zinc-900">
            &gt;= 1 MB
          </option>
          <option value={String(10 * 1024 * 1024)} className="bg-zinc-900">
            &gt;= 10 MB
          </option>
          <option value={String(50 * 1024 * 1024)} className="bg-zinc-900">
            &gt;= 50 MB
          </option>
        </select>

        {/* Migrated 1.x duplicate toggle */}
        {migratedLegacyCount > 0 && (
          <button
            type="button"
            onClick={() =>
              update({ onlyLegacyDuplicates: !filter.onlyLegacyDuplicates })
            }
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              filter.onlyLegacyDuplicates
                ? "border-violet-500/60 bg-violet-500/20 text-violet-200"
                : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-violet-500/40 hover:text-violet-200"
            }`}
          >
            <Copy className="h-3 w-3" />
            Migrated 1.x dupes ({migratedLegacyCount})
          </button>
        )}
      </div>
    </div>
  );
}
