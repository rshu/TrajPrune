import { useEffect, useState, type KeyboardEvent, type RefObject } from "react";
import {
  ArrowLeftRight,
  Calendar,
  CheckSquare,
  ChevronDown,
  Clock,
  Copy,
  Flame,
  HardDrive,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import type { ProjectSummary } from "../../shared/projects.js";
import type {
  AgentId,
  DateFilterMode,
  FilterParams,
  SourceStats,
  StorageSource,
} from "../../shared/types.js";
import {
  describeDateFilter,
  formatBytes,
  sourceLabel,
  toDateInputValue,
} from "../utils/format.js";
import { HelpTip } from "./UiPrimitives.js";

interface Props {
  activeAgent: "all" | AgentId;
  filter: FilterParams;
  projects: ProjectSummary[];
  sourcesStats?: Record<StorageSource, SourceStats>;
  migratedLegacyCount: number;
  codexGuardianCount: number;
  hasCodexJsonl: boolean;
  selectedCount: number;
  onlySelected: boolean;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  onToggleOnlySelected: () => void;
  onChange: (next: FilterParams) => void;
  onReset: () => void;
}

const OPENCODE_SOURCES: StorageSource[] = ["json-v1", "sqlite-v1", "sqlite-v2"];
const CODEX_SOURCES: StorageSource[] = ["codex-sqlite", "codex-jsonl"];
const CURSOR_SOURCES: StorageSource[] = [
  "cursor-grok",
  "cursor-vscdb",
  "cursor-cli",
];
const WITHIN_PRESETS = [1, 3, 7, 14, 30, 90];
const OLDER_PRESETS = [7, 14, 30, 60, 90, 180];

export function FilterBar({
  activeAgent,
  filter,
  projects,
  sourcesStats,
  migratedLegacyCount,
  codexGuardianCount,
  hasCodexJsonl,
  selectedCount,
  onlySelected,
  searchInputRef,
  onToggleOnlySelected,
  onChange,
  onReset,
}: Props) {
  const mode: DateFilterMode = filter.dateMode ?? "all";
  const dateField = filter.dateField ?? "timeUpdated";
  const selectedSources = filter.sources ?? [];
  const defaultDays = mode === "older_than_days" ? 30 : 7;
  const [daysInput, setDaysInput] = useState<string>(() =>
    String(filter.days ?? defaultDays)
  );

  useEffect(() => {
    const target = String(filter.days ?? defaultDays);
    setDaysInput((prev) => (prev === "" ? prev : target));
  }, [filter.days, defaultDays]);

  const update = (patch: Partial<FilterParams>) => {
    onChange({ ...filter, ...patch });
  };

  const applyPresetDays = (d: number) => {
    setDaysInput(String(d));
    update({ days: d });
  };

  const handleDaysChange = (raw: string) => {
    const digits = raw.replace(/\D/g, "");
    if (digits === "") {
      setDaysInput("");
      return;
    }
    const normalized = digits.replace(/^0+(?=\d)/, "");
    const clamped = Math.min(3650, Math.max(0, Number(normalized)));
    setDaysInput(String(clamped));
    update({ days: clamped });
  };

  const handleDaysBlur = () => {
    if (daysInput.trim() === "") {
      setDaysInput(String(filter.days ?? defaultDays));
    }
  };

  const handleDaysKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const cur = filter.days ?? defaultDays;
      const next =
        e.key === "ArrowUp" ? Math.min(3650, cur + 1) : Math.max(0, cur - 1);
      setDaysInput(String(next));
      update({ days: next });
    }
  };

  const toggleSource = (src: StorageSource) => {
    const current = new Set(selectedSources);
    if (current.has(src)) current.delete(src);
    else current.add(src);
    update({ sources: Array.from(current) });
  };

  const setDateMode = (nextMode: DateFilterMode) => {
    if (nextMode === "within_days") {
      const nextDays = filter.days ?? 7;
      setDaysInput(String(nextDays));
      update({ dateMode: nextMode, days: nextDays });
    } else if (nextMode === "older_than_days") {
      const nextDays = filter.days ?? 30;
      setDaysInput(String(nextDays));
      update({ dateMode: nextMode, days: nextDays });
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

  const applyQuickRange = (
    preset: "this_month" | "last_month" | "last_90d" | "this_year"
  ) => {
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
    } else if (preset === "last_90d") {
      const from = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
      update({
        dateMode: "between",
        dateFrom: toDateInputValue(from),
        dateTo: toDateInputValue(now),
      });
    } else {
      update({
        dateMode: "between",
        dateFrom: `${y}-01-01`,
        dateTo: toDateInputValue(now),
      });
    }
  };

  const activeFilterCount = [
    mode !== "all",
    selectedSources.length > 0,
    Boolean(filter.search?.trim()),
    Boolean(filter.project),
    Boolean(filter.roleFilter && filter.roleFilter !== "all"),
    Boolean(filter.archivedFilter && filter.archivedFilter !== "all"),
    Boolean(filter.onlyLegacyDuplicates),
    Boolean(filter.minBytes),
    onlySelected,
  ].filter(Boolean).length;

  const activeChips: Array<{ id: string; label: string; onRemove: () => void }> =
    [];
  if (onlySelected) {
    activeChips.push({
      id: "only-selected",
      label: `Selected only (${selectedCount.toLocaleString()})`,
      onRemove: onToggleOnlySelected,
    });
  }
  if (mode !== "all") {
    activeChips.push({
      id: "date",
      label: describeDateFilter(filter),
      onRemove: () => update({ dateMode: "all", invertDateRange: false }),
    });
  }
  if (filter.project) {
    const match = projects.find((p) => p.key === filter.project);
    activeChips.push({
      id: "project",
      label: `Project: ${match?.label ?? filter.project}`,
      onRemove: () => update({ project: null }),
    });
  }
  for (const src of selectedSources) {
    activeChips.push({
      id: `src-${src}`,
      label: `Format: ${sourceLabel(src)}`,
      onRemove: () =>
        update({ sources: selectedSources.filter((s) => s !== src) }),
    });
  }
  if (filter.roleFilter && filter.roleFilter !== "all") {
    activeChips.push({
      id: "role",
      label: `Role: ${filter.roleFilter}`,
      onRemove: () => update({ roleFilter: "all" }),
    });
  }
  if (filter.archivedFilter && filter.archivedFilter !== "all") {
    activeChips.push({
      id: "archived",
      label: `Status: ${filter.archivedFilter}`,
      onRemove: () => update({ archivedFilter: "all" }),
    });
  }
  if (filter.minBytes) {
    activeChips.push({
      id: "size",
      label: `Size >= ${formatBytes(filter.minBytes)}`,
      onRemove: () => update({ minBytes: null }),
    });
  }
  if (filter.onlyLegacyDuplicates) {
    activeChips.push({
      id: "dupes",
      label: "Migrated duplicates",
      onRemove: () => update({ onlyLegacyDuplicates: false }),
    });
  }
  if (filter.search?.trim()) {
    activeChips.push({
      id: "search",
      label: `Search: "${filter.search.trim()}"`,
      onRemove: () => update({ search: "" }),
    });
  }

  const isStalePreset =
    mode === "older_than_days" &&
    (filter.days ?? 30) === 30 &&
    !filter.invertDateRange;
  const isHeavyPreset = filter.minBytes === 10 * 1024 * 1024;

  const selectClass =
    "h-8.5 appearance-none rounded-lg border border-zinc-300 bg-white pl-2.5 pr-7 text-[13px] text-zinc-800 shadow-2xs transition focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/15 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200 dark:shadow-none dark:focus:border-amber-400/60";
  const optionClass = "bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100";

  return (
    <div className="space-y-2.5 rounded-xl border border-zinc-200 bg-white p-3.5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/60 dark:shadow-none">
      {/* Row 1: Date & Range Filtering */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          <Calendar className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
          <span>Range</span>
        </div>

        {/* Mode segmented selector */}
        <div className="inline-flex flex-wrap rounded-lg border border-zinc-200 bg-zinc-100/90 p-0.5 text-[13px] dark:border-zinc-800 dark:bg-zinc-950">
          {(
            [
              ["all", "All time"],
              ["within_days", "Last N days"],
              ["older_than_days", "Older than N days"],
              ["between", "Date range"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setDateMode(value)}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                mode === value
                  ? "bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-50 dark:shadow-sm"
                  : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Timestamp field toggle */}
        <div className="relative inline-flex items-center">
          <Clock className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500" />
          <select
            aria-label="Timestamp field"
            value={dateField}
            onChange={(e) =>
              update({
                dateField: e.target.value as "timeUpdated" | "timeCreated",
              })
            }
            className={`${selectClass} pl-7`}
          >
            <option value="timeUpdated" className={optionClass}>
              Updated
            </option>
            <option value="timeCreated" className={optionClass}>
              Created
            </option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500" />
        </div>

        {/* Invert range toggle */}
        {mode !== "all" && (
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                update({ invertDateRange: !filter.invertDateRange })
              }
              title="Match sessions OUTSIDE the selected time window (keep matching range, select everything else)"
              className={`inline-flex h-8.5 items-center gap-1.5 rounded-lg border px-2.5 text-[13px] font-medium transition active:scale-[0.98] ${
                filter.invertDateRange
                  ? "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/50 dark:bg-rose-500/15 dark:text-rose-200"
                  : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
              }`}
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              {filter.invertDateRange ? "Outside range" : "Inside range"}
            </button>
            <HelpTip
              label="About invert range"
              text="Switch to 'Outside range' to keep sessions inside your chosen date window and target everything older or newer for cleanup."
            />
          </div>
        )}

        {/* Smart 1-Click Cleanup Presets (NN/g #6 Recognition Rather Than Recall) */}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              isStalePreset
                ? update({ dateMode: "all", invertDateRange: false })
                : (() => {
                    setDaysInput("30");
                    update({
                      dateMode: "older_than_days",
                      days: 30,
                      invertDateRange: false,
                    });
                  })()
            }
            className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium transition active:scale-[0.98] ${
              isStalePreset
                ? "border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-500/50 dark:bg-amber-500/15 dark:text-amber-200"
                : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
            }`}
          >
            <Flame className="h-3 w-3 text-amber-500" />
            Stale &gt; 30d
          </button>

          <button
            type="button"
            onClick={() =>
              isHeavyPreset
                ? update({ minBytes: null })
                : update({
                    minBytes: 10 * 1024 * 1024,
                    sortBy: "totalBytes",
                    sortDir: "desc",
                  })
            }
            className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium transition active:scale-[0.98] ${
              isHeavyPreset
                ? "border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-500/50 dark:bg-amber-500/15 dark:text-amber-200"
                : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
            }`}
          >
            <HardDrive className="h-3 w-3 text-sky-500" />
            Heavy &ge; 10 MB
          </button>

          {selectedCount > 0 && (
            <button
              type="button"
              onClick={onToggleOnlySelected}
              className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium tabular-nums transition active:scale-[0.98] ${
                onlySelected
                  ? "border-rose-400 bg-rose-50 text-rose-800 dark:border-rose-500/60 dark:bg-rose-500/15 dark:text-rose-200"
                  : "border-rose-200 bg-rose-50/60 text-rose-700 hover:bg-rose-100/70 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
              }`}
            >
              <CheckSquare className="h-3 w-3" />
              Selected ({selectedCount.toLocaleString()})
            </button>
          )}

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-300 bg-white px-2 text-xs font-medium text-zinc-700 shadow-2xs transition hover:bg-zinc-100 active:scale-[0.98] dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:shadow-none dark:hover:bg-zinc-700"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Dynamic Date Range Controls */}
      {mode === "within_days" && (
        <div className="animate-occ-slide-down flex flex-wrap items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50/90 px-3 py-2.5 text-[13px] dark:border-zinc-800/80 dark:bg-zinc-950/70">
          <span className="text-zinc-600 dark:text-zinc-400">
            Match sessions within last:
          </span>
          <div className="flex flex-wrap gap-1.5">
            {WITHIN_PRESETS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => applyPresetDays(d)}
                className={`rounded-md border px-2.5 py-1 font-mono text-xs font-medium tabular-nums transition active:scale-[0.97] ${
                  (filter.days ?? 7) === d
                    ? "border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-500/60 dark:bg-amber-500/15 dark:text-amber-200"
                    : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
                }`}
              >
                &lt; {d}d
              </button>
            ))}
          </div>
          <label className="ml-2 inline-flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
            <span>Custom:</span>
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              aria-label="Custom days within"
              value={daysInput}
              onChange={(e) => handleDaysChange(e.target.value)}
              onBlur={handleDaysBlur}
              onKeyDown={handleDaysKeyDown}
              placeholder={String(defaultDays)}
              className="h-7 w-16 rounded-md border border-zinc-300 bg-white px-2 font-mono text-xs tabular-nums text-zinc-900 focus:border-amber-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
            <span>days</span>
          </label>
        </div>
      )}

      {mode === "older_than_days" && (
        <div className="animate-occ-slide-down flex flex-wrap items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50/90 px-3 py-2.5 text-[13px] dark:border-zinc-800/80 dark:bg-zinc-950/70">
          <span className="text-zinc-600 dark:text-zinc-400">
            Match sessions older than:
          </span>
          <div className="flex flex-wrap gap-1.5">
            {OLDER_PRESETS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => applyPresetDays(d)}
                className={`rounded-md border px-2.5 py-1 font-mono text-xs font-medium tabular-nums transition active:scale-[0.97] ${
                  (filter.days ?? 30) === d
                    ? "border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-500/60 dark:bg-amber-500/15 dark:text-amber-200"
                    : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
                }`}
              >
                &gt; {d}d
              </button>
            ))}
          </div>
          <label className="ml-2 inline-flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
            <span>Custom:</span>
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              aria-label="Custom days older than"
              value={daysInput}
              onChange={(e) => handleDaysChange(e.target.value)}
              onBlur={handleDaysBlur}
              onKeyDown={handleDaysKeyDown}
              placeholder={String(defaultDays)}
              className="h-7 w-16 rounded-md border border-zinc-300 bg-white px-2 font-mono text-xs tabular-nums text-zinc-900 focus:border-amber-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
            <span>days</span>
          </label>
        </div>
      )}

      {mode === "between" && (
        <div className="animate-occ-slide-down flex flex-wrap items-center gap-3 rounded-lg border border-zinc-200 bg-zinc-50/90 px-3 py-2.5 text-[13px] dark:border-zinc-800/80 dark:bg-zinc-950/70">
          <label className="inline-flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
            <span>From</span>
            <input
              type="date"
              value={filter.dateFrom ?? ""}
              onChange={(e) => update({ dateFrom: e.target.value || null })}
              className="h-8 rounded-md border border-zinc-300 bg-white px-2 font-mono text-xs text-zinc-900 focus:border-amber-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
          </label>
          <label className="inline-flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
            <span>To (inclusive)</span>
            <input
              type="date"
              value={filter.dateTo ?? ""}
              onChange={(e) => update({ dateTo: e.target.value || null })}
              className="h-8 rounded-md border border-zinc-300 bg-white px-2 font-mono text-xs text-zinc-900 focus:border-amber-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
          </label>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-zinc-500">Quick:</span>
            {(
              [
                ["this_month", "This month"],
                ["last_month", "Last month"],
                ["last_90d", "Last 90d"],
                ["this_year", "This year"],
              ] as const
            ).map(([preset, label]) => (
              <button
                key={preset}
                type="button"
                onClick={() => applyQuickRange(preset)}
                className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-zinc-700 transition hover:border-zinc-300 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-800"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Row 2: Search, Storage Sources, Project, Hierarchy, Archive, Size, Duplicates */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[230px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
          <input
            ref={searchInputRef}
            type="text"
            placeholder="Search title, ID, directory, branch, model…"
            value={filter.search ?? ""}
            onChange={(e) => update({ search: e.target.value })}
            className="h-8.5 w-full rounded-lg border border-zinc-300 bg-white pl-8 pr-8 text-[13px] text-zinc-900 shadow-2xs placeholder:text-zinc-400 transition focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/15 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:shadow-none dark:placeholder:text-zinc-500 dark:focus:border-amber-400/60"
          />
          {filter.search ? (
            <button
              type="button"
              onClick={() => update({ search: "" })}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500 sm:inline">
              /
            </kbd>
          )}
        </div>

        {/* Contextual Source / Format Filter:
            - "all": compact grouped dropdown (scales cleanly to 10+ formats)
            - multi-backend agents (OpenCode / Cursor / Codex): quick inline toggle pills
            - single-backend agents (Claude / DeepSeek / Antigravity): omitted */}
        {activeAgent === "all" ? (
          <div className="relative inline-flex items-center">
            <select
              aria-label="Filter by storage format"
              value={selectedSources.length === 1 ? selectedSources[0] : ""}
              onChange={(e) =>
                update({
                  sources: e.target.value
                    ? [e.target.value as StorageSource]
                    : [],
                })
              }
              className={selectClass}
            >
              <option value="" className={optionClass}>
                All formats
              </option>
              {(
                [
                  ["OpenCode", OPENCODE_SOURCES],
                  ["Claude Code", ["claude-jsonl"]],
                  ["Codex", hasCodexJsonl ? CODEX_SOURCES : ["codex-sqlite"]],
                  ["DeepSeek Harness", ["dsh-jsonl"]],
                  ["Cursor / Grok", CURSOR_SOURCES],
                  ["Antigravity", ["antigravity-db"]],
                  ["Pi", ["pi-jsonl"]],
                ] as Array<[string, StorageSource[]]>
              ).map(([groupLabel, list]) => {
                const activeList = sourcesStats
                  ? list.filter((src) => (sourcesStats[src]?.sessionCount ?? 0) > 0)
                  : list;
                if (activeList.length === 0) return null;
                return (
                  <optgroup key={groupLabel} label={groupLabel}>
                    {activeList.map((src) => {
                      const cnt = sourcesStats?.[src]?.sessionCount;
                      return (
                        <option key={src} value={src} className={optionClass}>
                          {sourceLabel(src)}
                          {cnt !== undefined ? ` (${cnt.toLocaleString()})` : ""}
                        </option>
                      );
                    })}
                  </optgroup>
                );
              })}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500" />
          </div>
        ) : (
          (() => {
            const visibleSources: StorageSource[] =
              activeAgent === "opencode"
                ? OPENCODE_SOURCES
                : activeAgent === "codex"
                ? hasCodexJsonl
                  ? CODEX_SOURCES
                  : []
                : activeAgent === "cursor"
                ? CURSOR_SOURCES
                : [];
            if (visibleSources.length === 0) return null;
            return (
              <div className="flex flex-wrap items-center gap-1">
                {visibleSources.map((src) => {
                  const active = selectedSources.includes(src);
                  const activeStyle =
                    src === "json-v1"
                      ? "border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-500/60 dark:bg-amber-500/15 dark:text-amber-200"
                      : src === "sqlite-v1"
                      ? "border-sky-400 bg-sky-50 text-sky-800 dark:border-sky-500/60 dark:bg-sky-500/15 dark:text-sky-200"
                      : src === "codex-sqlite"
                      ? "border-indigo-400 bg-indigo-50 text-indigo-800 dark:border-indigo-500/60 dark:bg-indigo-500/15 dark:text-indigo-200"
                      : src === "codex-jsonl"
                      ? "border-cyan-400 bg-cyan-50 text-cyan-800 dark:border-cyan-500/60 dark:bg-cyan-500/15 dark:text-cyan-200"
                      : src === "cursor-grok"
                      ? "border-violet-400 bg-violet-50 text-violet-800 dark:border-violet-500/60 dark:bg-violet-500/15 dark:text-violet-200"
                      : src === "cursor-vscdb"
                      ? "border-purple-400 bg-purple-50 text-purple-800 dark:border-purple-500/60 dark:bg-purple-500/15 dark:text-purple-200"
                      : src === "cursor-cli"
                      ? "border-fuchsia-400 bg-fuchsia-50 text-fuchsia-800 dark:border-fuchsia-500/60 dark:bg-fuchsia-500/15 dark:text-fuchsia-200"
                      : "border-emerald-400 bg-emerald-50 text-emerald-800 dark:border-emerald-500/60 dark:bg-emerald-500/15 dark:text-emerald-200";
                  return (
                    <button
                      key={src}
                      type="button"
                      onClick={() => toggleSource(src)}
                      className={`h-8.5 rounded-lg border px-2.5 text-[13px] font-medium transition active:scale-[0.98] ${
                        active
                          ? activeStyle
                          : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
                      }`}
                    >
                      {sourceLabel(src)}
                    </button>
                  );
                })}
              </div>
            );
          })()
        )}

        {/* Project filter */}
        <div className="relative inline-flex items-center">
          <select
            aria-label="Filter by project"
            value={filter.project ?? ""}
            onChange={(e) => update({ project: e.target.value || null })}
            className={`${selectClass} max-w-[235px]`}
          >
            <option value="" className={optionClass}>
              All projects ({projects.length})
            </option>
            {projects.map((p) => (
              <option key={p.key} value={p.key} className={optionClass}>
                {p.label} ({p.sessionCount} · {formatBytes(p.totalBytes)})
                {p.directoryExists === false ? " [missing]" : ""}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500" />
        </div>

        {/* Role & Archive filters (OpenCode, Codex, DeepSeek, Cursor & Antigravity) */}
        {activeAgent !== "claude-code" && activeAgent !== "pi" && (
          <>
            <div className="relative inline-flex items-center">
              <select
                aria-label="Filter by thread role"
                value={filter.roleFilter ?? "all"}
                onChange={(e) =>
                  update({
                    roleFilter: e.target.value as
                      | "all"
                      | "root"
                      | "subagents"
                      | "guardian",
                  })
                }
                className={selectClass}
              >
                <option value="all" className={optionClass}>
                  {activeAgent === "codex" ? "All threads" : "All roles"}
                </option>
                <option value="root" className={optionClass}>
                  {activeAgent === "codex"
                    ? "User threads only"
                    : "Root / user only"}
                </option>
                <option value="subagents" className={optionClass}>
                  Subagents only
                </option>
                {(activeAgent === "codex" ||
                  (activeAgent === "all" && codexGuardianCount > 0)) && (
                  <option value="guardian" className={optionClass}>
                    Guardian reviews
                  </option>
                )}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500" />
            </div>

            <div className="relative inline-flex items-center">
              <select
                aria-label="Filter by archive status"
                value={filter.archivedFilter ?? "all"}
                onChange={(e) =>
                  update({
                    archivedFilter: e.target.value as
                      | "all"
                      | "active"
                      | "archived",
                  })
                }
                className={selectClass}
              >
                <option value="all" className={optionClass}>
                  Active + archived
                </option>
                <option value="active" className={optionClass}>
                  Active only
                </option>
                <option value="archived" className={optionClass}>
                  Archived only
                </option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500" />
            </div>
          </>
        )}

        {/* Min size */}
        <div className="relative inline-flex items-center">
          <select
            aria-label="Minimum size"
            value={String(filter.minBytes ?? "")}
            onChange={(e) =>
              update({
                minBytes: e.target.value ? Number(e.target.value) : null,
              })
            }
            className={selectClass}
          >
            <option value="" className={optionClass}>
              Any size
            </option>
            <option value={String(100 * 1024)} className={optionClass}>
              &gt;= 100 KB
            </option>
            <option value={String(1024 * 1024)} className={optionClass}>
              &gt;= 1 MB
            </option>
            <option value={String(10 * 1024 * 1024)} className={optionClass}>
              &gt;= 10 MB
            </option>
            <option value={String(50 * 1024 * 1024)} className={optionClass}>
              &gt;= 50 MB
            </option>
            <option value={String(100 * 1024 * 1024)} className={optionClass}>
              &gt;= 100 MB
            </option>
            <option value={String(500 * 1024 * 1024)} className={optionClass}>
              &gt;= 500 MB
            </option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500" />
        </div>

        {/* Migrated duplicate toggle (OpenCode 1.x->2.x and Cursor IDE->Grok) */}
        {(activeAgent === "opencode" ||
          activeAgent === "cursor" ||
          activeAgent === "all") &&
          migratedLegacyCount > 0 && (
          <button
            type="button"
            onClick={() =>
              update({ onlyLegacyDuplicates: !filter.onlyLegacyDuplicates })
            }
            className={`inline-flex h-8.5 items-center gap-1.5 rounded-lg border px-2.5 text-[13px] font-medium tabular-nums transition active:scale-[0.98] ${
              filter.onlyLegacyDuplicates
                ? "border-violet-400 bg-violet-50 text-violet-800 dark:border-violet-500/60 dark:bg-violet-500/20 dark:text-violet-200"
                : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:border-violet-300 hover:text-violet-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-violet-500/40 dark:hover:text-violet-200"
            }`}
          >
            <Copy className="h-3.5 w-3.5" />
            Migrated dupes ({migratedLegacyCount.toLocaleString()})
          </button>
        )}
      </div>

      {/* Removable Active Filter Chips (NN/g #3 Control + #6 Recognition) */}
      {activeChips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-100 pt-2 dark:border-zinc-800/80">
          <span className="text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
            Active:
          </span>
          {activeChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={chip.onRemove}
              title={`Remove filter: ${chip.label}`}
              className="inline-flex items-center gap-1 rounded-md border border-amber-300/80 bg-amber-50/90 px-2 py-0.5 text-[11.5px] font-medium text-amber-900 transition hover:border-amber-400 hover:bg-amber-100 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25"
            >
              <span>{chip.label}</span>
              <X className="h-3 w-3 opacity-70" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
