import {
  Copy,
  Database,
  FolderArchive,
  HardDrive,
  Layers,
  Wrench,
} from "lucide-react";
import type { StorageOverview, StorageSource } from "../../shared/types.js";
import { formatBytes } from "../utils/format.js";

interface Props {
  overview: StorageOverview;
  activeSources: StorageSource[];
  onToggleSource: (source: StorageSource) => void;
  onOpenMaintenance: () => void;
  onFilterLegacyDuplicates: () => void;
}

export function StorageOverviewCards({
  overview,
  activeSources,
  onToggleSource,
  onOpenMaintenance,
  onFilterLegacyDuplicates,
}: Props) {
  const j1 = overview.sources["json-v1"];
  const s1 = overview.sources["sqlite-v1"];
  const s2 = overview.sources["sqlite-v2"];

  const isSelected = (src: StorageSource) =>
    activeSources.length === 1 && activeSources[0] === src;

  const dbTotalOnDisk = overview.dbFileBytes + overview.dbWalBytes;
  const totalOnDisk = dbTotalOnDisk + overview.jsonStorageBytes;
  const backupsTotalBytes = overview.backups.reduce((sum, b) => sum + b.bytes, 0);
  const reclaimHint =
    overview.dbFreelistBytes +
    overview.orphanedEvents.bytes +
    overview.logDirBytes;
  const freelistPct =
    dbTotalOnDisk > 0
      ? Math.min(100, Math.round((overview.dbFreelistBytes / dbTotalOnDisk) * 100))
      : 0;

  return (
    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
      {/* Early 1.x JSON */}
      <button
        type="button"
        onClick={() => onToggleSource("json-v1")}
        className={`group flex flex-col justify-between rounded-xl border p-4 text-left transition duration-150 active:scale-[0.99] ${
          isSelected("json-v1")
            ? "border-amber-400 bg-amber-50/90 ring-2 ring-amber-400/20 dark:border-amber-400/70 dark:bg-amber-500/10 dark:ring-amber-400/15"
            : "border-zinc-200 bg-white shadow-xs hover:-translate-y-0.5 hover:border-amber-300 hover:shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-amber-500/40 dark:hover:bg-zinc-900"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
              <FolderArchive className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            Early 1.x JSON
          </span>
          <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
            storage/
          </span>
        </div>

        <div className="mt-3 flex items-baseline justify-between gap-2">
          <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
            {j1.sessionCount.toLocaleString()}
            <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
              sessions
            </span>
          </div>
          <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
            {formatBytes(overview.jsonStorageBytes || j1.estimatedBytes)}
          </div>
        </div>

        <div className="mt-2.5 text-xs text-zinc-500 dark:text-zinc-400">
          {j1.available
            ? "Loose JSON files (session, message, part, diff)"
            : overview.jsonStorageExists
            ? "Legacy folder present (0 active JSON sessions)"
            : "Not detected in this directory"}
        </div>
      </button>

      {/* Later 1.x SQLite */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => onToggleSource("sqlite-v1")}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggleSource("sqlite-v1");
          }
        }}
        className={`group flex cursor-pointer flex-col justify-between rounded-xl border p-4 text-left transition duration-150 ${
          isSelected("sqlite-v1")
            ? "border-sky-400 bg-sky-50/90 ring-2 ring-sky-400/20 dark:border-sky-400/70 dark:bg-sky-500/10 dark:ring-sky-400/15"
            : "border-zinc-200 bg-white shadow-xs hover:-translate-y-0.5 hover:border-sky-300 hover:shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-sky-500/40 dark:hover:bg-zinc-900"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
              <Database className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            Later 1.x SQLite
          </span>
          <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
            v1 tables
          </span>
        </div>

        <div className="mt-3 flex items-baseline justify-between gap-2">
          <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
            {s1.sessionCount.toLocaleString()}
            <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
              sessions
            </span>
          </div>
          <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
            {formatBytes(s1.estimatedBytes)}
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <span className="truncate">
            {s1.available ? "session / message / part" : "No v1 tables"}
          </span>
          {overview.migratedLegacyCount > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onFilterLegacyDuplicates();
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-violet-700 transition hover:bg-violet-100 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300 dark:hover:bg-violet-500/25"
            >
              <Copy className="h-3 w-3" />
              {overview.migratedLegacyCount.toLocaleString()} dupes
            </button>
          )}
        </div>
      </div>

      {/* 2.x SQLite */}
      <button
        type="button"
        onClick={() => onToggleSource("sqlite-v2")}
        className={`group flex flex-col justify-between rounded-xl border p-4 text-left transition duration-150 active:scale-[0.99] ${
          isSelected("sqlite-v2")
            ? "border-emerald-400 bg-emerald-50/90 ring-2 ring-emerald-400/20 dark:border-emerald-400/70 dark:bg-emerald-500/10 dark:ring-emerald-400/15"
            : "border-zinc-200 bg-white shadow-xs hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-emerald-500/40 dark:hover:bg-zinc-900"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
              <Layers className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            2.x SQLite v2
          </span>
          <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
            v2 + event
          </span>
        </div>

        <div className="mt-3 flex items-baseline justify-between gap-2">
          <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
            {s2.sessionCount.toLocaleString()}
            <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
              sessions
            </span>
          </div>
          <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
            {formatBytes(s2.estimatedBytes)}
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <span className="truncate">
            {s2.available
              ? `Event log: ${formatBytes(s2.eventBytes)}`
              : "No v2 tables"}
          </span>
          {overview.orphanedEvents.count > 0 && (
            <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-amber-700 dark:text-amber-400">
              +{overview.orphanedEvents.count.toLocaleString()} orphan
            </span>
          )}
        </div>
      </button>

      {/* Disk Footprint & Maintenance */}
      <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
              <HardDrive className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            Disk &amp; Maintenance
          </span>
          <button
            type="button"
            onClick={onOpenMaintenance}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:border-zinc-400 hover:bg-zinc-100 active:scale-[0.97] dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-zinc-600 dark:hover:bg-zinc-700"
          >
            <Wrench className="h-3 w-3" />
            Maintain
          </button>
        </div>

        <div className="mt-3 flex items-baseline justify-between gap-2">
          <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
            {formatBytes(totalOnDisk)}
          </div>
          <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
            DB {formatBytes(dbTotalOnDisk)}
          </span>
        </div>

        <div className="mt-2.5 space-y-1.5">
          {dbTotalOnDisk > 0 && (
            <div
              className="flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800"
              title={`Active DB pages: ${100 - freelistPct}% · Reclaimable freelist: ${freelistPct}%`}
            >
              <div
                style={{ width: `${Math.max(0, 100 - freelistPct)}%` }}
                className="bg-emerald-500/80 transition-all duration-300 dark:bg-emerald-400/75"
              />
              {freelistPct > 0 && (
                <div
                  style={{ width: `${freelistPct}%` }}
                  className="bg-amber-500/85 transition-all duration-300 dark:bg-amber-400/85"
                />
              )}
            </div>
          )}
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="truncate tabular-nums">
              Freelist {formatBytes(overview.dbFreelistBytes)} · Logs{" "}
              {formatBytes(overview.logDirBytes)}
              {backupsTotalBytes > 0
                ? ` · Backups ${formatBytes(backupsTotalBytes)}`
                : ""}
            </span>
            {reclaimHint > 0 && (
              <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-amber-700 dark:text-amber-300">
                ~{formatBytes(reclaimHint)} freeable
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
