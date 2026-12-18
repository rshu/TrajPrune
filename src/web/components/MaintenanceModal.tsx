import { useState } from "react";
import {
  Database,
  FileText,
  FolderX,
  HardDrive,
  Loader2,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import type {
  MaintenanceAction,
  StorageOverview,
} from "../../shared/types.js";
import { formatBytes, formatDateTime } from "../utils/format.js";

interface Props {
  open: boolean;
  overview: StorageOverview;
  busyAction: MaintenanceAction | null;
  onRunAction: (action: MaintenanceAction, createBackup: boolean) => void;
  onClose: () => void;
}

export function MaintenanceModal({
  open,
  overview,
  busyAction,
  onRunAction,
  onClose,
}: Props) {
  const [createBackup, setCreateBackup] = useState(true);
  if (!open) return null;

  const isBusy = busyAction !== null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-zinc-100">
              Storage Maintenance &amp; Compaction
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 text-xs">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-zinc-300">
            <input
              type="checkbox"
              checked={createBackup}
              onChange={(e) => setCreateBackup(e.target.checked)}
              className="accent-emerald-500"
            />
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            <span>Create backup in <code className="font-mono">.opencode-cleaner-backups/</code> before destructive maintenance</span>
          </label>

          {/* 1. SQLite VACUUM */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
            <div>
              <div className="inline-flex items-center gap-1.5 font-semibold text-zinc-100">
                <Database className="h-3.5 w-3.5 text-emerald-400" />
                SQLite WAL Checkpoint &amp; VACUUM
              </div>
              <p className="mt-1 text-zinc-400">
                DB size{" "}
                <span className="font-mono text-zinc-200">
                  {formatBytes(overview.dbFileBytes)}
                </span>{" "}
                + WAL{" "}
                <span className="font-mono text-zinc-200">
                  {formatBytes(overview.dbWalBytes)}
                </span>{" "}
                (reclaimable freelist:{" "}
                <span className="font-mono text-amber-300">
                  {formatBytes(overview.dbFreelistBytes)}
                </span>
                ).
              </p>
            </div>
            <button
              type="button"
              disabled={!overview.dbExists || isBusy}
              onClick={() => onRunAction("vacuum", createBackup)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-40"
            >
              {busyAction === "vacuum" && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              Run VACUUM
            </button>
          </div>

          {/* 2. Orphaned 2.x event rows */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
            <div>
              <div className="inline-flex items-center gap-1.5 font-semibold text-zinc-100">
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                Purge Orphaned 2.x Event Rows
              </div>
              <p className="mt-1 text-zinc-400">
                Found{" "}
                <span className="font-mono text-amber-300">
                  {overview.orphanedEvents.count.toLocaleString()}
                </span>{" "}
                rows across{" "}
                <span className="font-mono text-zinc-200">
                  {overview.orphanedEvents.aggregateCount}
                </span>{" "}
                deleted session IDs (~
                <span className="font-mono text-zinc-200">
                  {formatBytes(overview.orphanedEvents.bytes)}
                </span>
                ).
              </p>
            </div>
            <button
              type="button"
              disabled={overview.orphanedEvents.count === 0 || isBusy}
              onClick={() => onRunAction("purge_orphaned_events", createBackup)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-40"
            >
              {busyAction === "purge_orphaned_events" && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              Purge Orphans
            </button>
          </div>

          {/* 3. Legacy 1.x JSON storage directory */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
            <div>
              <div className="inline-flex items-center gap-1.5 font-semibold text-zinc-100">
                <FolderX className="h-3.5 w-3.5 text-rose-400" />
                Remove Entire Legacy 1.x <code className="font-mono">storage/</code> Folder
              </div>
              <p className="mt-1 text-zinc-400">
                {overview.jsonStorageExists ? (
                  <>
                    Current footprint:{" "}
                    <span className="font-mono text-zinc-200">
                      {formatBytes(overview.jsonStorageBytes)}
                    </span>{" "}
                    ({overview.sources["json-v1"].sessionCount} JSON sessions).
                    Only use once you have verified all needed 1.x history is in{" "}
                    <code className="font-mono">opencode.db</code>.
                  </>
                ) : (
                  "No legacy storage/ folder detected."
                )}
              </p>
            </div>
            <button
              type="button"
              disabled={!overview.jsonStorageExists || isBusy}
              onClick={() => onRunAction("purge_legacy_json_dir", createBackup)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 font-medium text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-40"
            >
              {busyAction === "purge_legacy_json_dir" && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              Remove storage/
            </button>
          </div>

          {/* 4. Runtime logs */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
            <div>
              <div className="inline-flex items-center gap-1.5 font-semibold text-zinc-100">
                <FileText className="h-3.5 w-3.5 text-sky-400" />
                Clear Runtime Logs (<code className="font-mono">log/</code>)
              </div>
              <p className="mt-1 text-zinc-400">
                Current log folder size:{" "}
                <span className="font-mono text-zinc-200">
                  {formatBytes(overview.logDirBytes)}
                </span>
                . Safe to clear at any time.
              </p>
            </div>
            <button
              type="button"
              disabled={overview.logDirBytes === 0 || isBusy}
              onClick={() => onRunAction("purge_logs", false)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 font-medium text-zinc-200 transition hover:bg-zinc-700 disabled:opacity-40"
            >
              {busyAction === "purge_logs" && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              Clear Logs
            </button>
          </div>

          {/* Info: snapshot/ & tool-output/ */}
          {(overview.snapshotDirBytes > 0 || overview.toolOutputDirBytes > 0) && (
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/40 p-3 text-[11px] text-zinc-400">
              Auxiliary folders detected: <code className="font-mono">snapshot/</code>{" "}
              ({formatBytes(overview.snapshotDirBytes)}),{" "}
              <code className="font-mono">tool-output/</code> (
              {formatBytes(overview.toolOutputDirBytes)}). These are left untouched
              automatically since active sessions may reference them for reverts.
            </div>
          )}

          {/* Backups */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
            <div className="font-semibold text-zinc-200">
              Recent Safety Backups ({overview.backups.length})
            </div>
            {overview.backups.length === 0 ? (
              <div className="mt-1 text-zinc-500">
                No backups created yet. Backups are saved inside{" "}
                <code className="font-mono">.opencode-cleaner-backups/</code>.
              </div>
            ) : (
              <div className="mt-2 divide-y divide-zinc-800/70 font-mono text-[11px]">
                {overview.backups.slice(0, 8).map((b) => (
                  <div
                    key={b.path}
                    className="flex items-center justify-between py-1.5 text-zinc-300"
                  >
                    <span className="truncate" title={b.path}>
                      {b.name}
                    </span>
                    <span className="ml-3 shrink-0 text-zinc-500">
                      {formatBytes(b.bytes)} · {formatDateTime(b.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
