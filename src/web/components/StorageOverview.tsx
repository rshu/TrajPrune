import { Database, FolderArchive, HardDrive, Layers, Wrench } from "lucide-react";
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
  const reclaimHint =
    overview.dbFreelistBytes +
    overview.orphanedEvents.bytes +
    overview.logDirBytes;

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {/* Early 1.x JSON */}
      <button
        type="button"
        onClick={() => onToggleSource("json-v1")}
        className={`group rounded-xl border p-3.5 text-left transition ${
          isSelected("json-v1")
            ? "border-amber-400/60 bg-amber-500/10"
            : "border-zinc-800 bg-zinc-900/70 hover:border-amber-500/40 hover:bg-zinc-900"
        }`}
      >
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300">
            <FolderArchive className="h-3.5 w-3.5" />
            Early 1.x JSON
          </span>
          <span className="font-mono text-[11px] text-zinc-500">storage/</span>
        </div>
        <div className="mt-2 flex items-baseline justify-between">
          <div className="text-2xl font-semibold tracking-tight text-zinc-100">
            {j1.sessionCount}
            <span className="ml-1.5 text-xs font-normal text-zinc-400">
              sessions
            </span>
          </div>
          <div className="font-mono text-xs text-zinc-300">
            {formatBytes(overview.jsonStorageBytes || j1.estimatedBytes)}
          </div>
        </div>
        <div className="mt-1.5 text-[11px] text-zinc-500">
          {j1.available
            ? "Loose JSON files (session, message, part, diff)"
            : "Not detected in this directory"}
        </div>
      </button>

      {/* Later 1.x SQLite */}
      <button
        type="button"
        onClick={() => onToggleSource("sqlite-v1")}
        className={`group rounded-xl border p-3.5 text-left transition ${
          isSelected("sqlite-v1")
            ? "border-sky-400/60 bg-sky-500/10"
            : "border-zinc-800 bg-zinc-900/70 hover:border-sky-500/40 hover:bg-zinc-900"
        }`}
      >
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-300">
            <Database className="h-3.5 w-3.5" />
            Later 1.x SQLite
          </span>
          <span className="font-mono text-[11px] text-zinc-500">
            session / message / part
          </span>
        </div>
        <div className="mt-2 flex items-baseline justify-between">
          <div className="text-2xl font-semibold tracking-tight text-zinc-100">
            {s1.sessionCount}
            <span className="ml-1.5 text-xs font-normal text-zinc-400">
              sessions
            </span>
          </div>
          <div className="font-mono text-xs text-zinc-300">
            {formatBytes(s1.estimatedBytes)}
          </div>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-500">
          <span>
            {s1.available ? "Legacy SQLite v1 tables" : "No v1 tables"}
          </span>
          {overview.migratedLegacyCount > 0 && (
            <span
              onClick={(e) => {
                e.stopPropagation();
                onFilterLegacyDuplicates();
              }}
              className="rounded bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-medium text-violet-300 hover:bg-violet-500/30"
            >
              {overview.migratedLegacyCount} migrated dupes
            </span>
          )}
        </div>
      </button>

      {/* 2.x SQLite */}
      <button
        type="button"
        onClick={() => onToggleSource("sqlite-v2")}
        className={`group rounded-xl border p-3.5 text-left transition ${
          isSelected("sqlite-v2")
            ? "border-emerald-400/60 bg-emerald-500/10"
            : "border-zinc-800 bg-zinc-900/70 hover:border-emerald-500/40 hover:bg-zinc-900"
        }`}
      >
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300">
            <Layers className="h-3.5 w-3.5" />
            2.x SQLite v2
          </span>
          <span className="font-mono text-[11px] text-zinc-500">
            session_v2 + event
          </span>
        </div>
        <div className="mt-2 flex items-baseline justify-between">
          <div className="text-2xl font-semibold tracking-tight text-zinc-100">
            {s2.sessionCount}
            <span className="ml-1.5 text-xs font-normal text-zinc-400">
              sessions
            </span>
          </div>
          <div className="font-mono text-xs text-zinc-300">
            {formatBytes(s2.estimatedBytes)}
          </div>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-500">
          <span>
            {s2.available
              ? `Event log: ${formatBytes(s2.eventBytes)}`
              : "No v2 tables"}
          </span>
          {overview.orphanedEvents.count > 0 && (
            <span className="text-amber-400">
              +{overview.orphanedEvents.count} orphan events
            </span>
          )}
        </div>
      </button>

      {/* Disk Footprint & Maintenance */}
      <div className="flex flex-col justify-between rounded-xl border border-zinc-800 bg-zinc-900/70 p-3.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300">
            <HardDrive className="h-3.5 w-3.5 text-zinc-400" />
            Disk &amp; Maintenance
          </span>
          <button
            type="button"
            onClick={onOpenMaintenance}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-700"
          >
            <Wrench className="h-3 w-3" />
            Maintain
          </button>
        </div>
        <div className="mt-2 flex items-baseline justify-between">
          <div className="text-2xl font-semibold tracking-tight text-zinc-100">
            {formatBytes(dbTotalOnDisk + overview.jsonStorageBytes)}
          </div>
          <span className="font-mono text-[11px] text-zinc-400">
            DB {formatBytes(dbTotalOnDisk)}
          </span>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-500">
          <span>
            Freelist {formatBytes(overview.dbFreelistBytes)} · Logs{" "}
            {formatBytes(overview.logDirBytes)}
          </span>
          {reclaimHint > 0 && (
            <span className="text-amber-300">
              ~{formatBytes(reclaimHint)} trimmable
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
