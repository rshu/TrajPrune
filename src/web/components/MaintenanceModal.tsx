import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArchiveRestore,
  Check,
  Database,
  FileText,
  FolderX,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import {
  clearSelectionState,
  createSelectionState,
  pruneSelectionState,
  selectAllKeys,
  selectRangeTo,
  toggleSingleSelection,
  type SelectionState,
} from "../../shared/selection.js";
import type {
  MaintenanceAction,
  StorageOverview,
} from "../../shared/types.js";
import { formatBytes, formatDateTime } from "../utils/format.js";

interface Props {
  open: boolean;
  overview: StorageOverview;
  busyAction: MaintenanceAction | null;
  backupsBusy: boolean;
  onRecheckProcesses: () => void;
  onRunAction: (
    action: MaintenanceAction,
    createBackup: boolean,
    forceWhileRunning?: boolean
  ) => void;
  onDeleteBackups: (names: string[]) => Promise<void> | void;
  onClose: () => void;
}

export function MaintenanceModal({
  open,
  overview,
  busyAction,
  backupsBusy,
  onRecheckProcesses,
  onRunAction,
  onDeleteBackups,
  onClose,
}: Props) {
  const [createBackup, setCreateBackup] = useState(true);
  const [forceWhileRunning, setForceWhileRunning] = useState(false);
  const [backupSel, setBackupSel] = useState<SelectionState>(() =>
    createSelectionState()
  );
  const [confirmDeleteBackups, setConfirmDeleteBackups] = useState(false);

  const isBusy = busyAction !== null || backupsBusy;
  const runningCount = overview.runningProcesses.length;
  const sqliteBlocked = runningCount > 0 && !forceWhileRunning;

  const backupNames = useMemo(
    () => overview.backups.map((b) => b.name),
    [overview.backups]
  );

  // Prune backup selection when backup list updates or modal closes
  useEffect(() => {
    const valid = new Set(backupNames);
    setBackupSel((prev) => pruneSelectionState(prev, valid));
    setConfirmDeleteBackups(false);
  }, [backupNames]);

  useEffect(() => {
    if (!open) {
      setBackupSel(createSelectionState());
      setConfirmDeleteBackups(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isBusy) {
        if (confirmDeleteBackups) {
          setConfirmDeleteBackups(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, isBusy, confirmDeleteBackups, onClose]);

  const totalBackupBytes = useMemo(
    () => overview.backups.reduce((sum, b) => sum + b.bytes, 0),
    [overview.backups]
  );

  const selectedBackupBytes = useMemo(
    () =>
      overview.backups.reduce(
        (sum, b) => (backupSel.selected.has(b.name) ? sum + b.bytes : sum),
        0
      ),
    [overview.backups, backupSel.selected]
  );

  const selectedBackupCount = backupSel.selected.size;
  const allBackupsSelected =
    backupNames.length > 0 && selectedBackupCount === backupNames.length;

  const handleToggleBackup = (name: string, shiftKey: boolean) => {
    setConfirmDeleteBackups(false);
    setBackupSel((prev) =>
      shiftKey
        ? selectRangeTo(prev, name, backupNames)
        : toggleSingleSelection(prev, name)
    );
  };

  const handleSelectOlderBackups = () => {
    setConfirmDeleteBackups(false);
    const older = backupNames.slice(1);
    setBackupSel((prev) => selectAllKeys(prev, older));
  };

  const handleConfirmDeleteBackups = async () => {
    const names = Array.from(backupSel.selected);
    if (names.length === 0) return;
    await onDeleteBackups(names);
    setBackupSel(createSelectionState());
    setConfirmDeleteBackups(false);
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="maintenance-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
      className="animate-occ-fade fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs dark:bg-black/70"
    >
      <div className="animate-occ-modal flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
              <HardDrive className="h-4 w-4" />
            </span>
            <h3
              id="maintenance-modal-title"
              className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50"
            >
              Storage Maintenance &amp; Compaction
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close maintenance modal"
            className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 text-[13px]">
          {runningCount > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div>
                    <div className="font-semibold">
                      OpenCode is currently running ({runningCount} process
                      {runningCount > 1 ? "es" : ""})
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-amber-800/85 dark:text-amber-200/80">
                      Close OpenCode before running SQLite VACUUM or purging
                      orphaned events. Clearing <code className="font-mono">log/</code>{" "}
                      and old backups is always safe.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onRecheckProcesses}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-amber-100 px-2 py-1 text-xs font-medium text-amber-900 transition hover:bg-amber-200/80 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-200 dark:hover:bg-amber-500/30"
                >
                  <RefreshCw className="h-3 w-3" />
                  Re-check
                </button>
              </div>
              <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-xs text-amber-900 dark:text-amber-100">
                <input
                  type="checkbox"
                  checked={forceWhileRunning}
                  onChange={(e) => setForceWhileRunning(e.target.checked)}
                  className="accent-amber-500"
                />
                Allow SQLite maintenance while OpenCode is running (not recommended)
              </label>
            </div>
          )}

          <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-300">
            <input
              type="checkbox"
              checked={createBackup}
              onChange={(e) => setCreateBackup(e.target.checked)}
              className="accent-emerald-500"
            />
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>
              Create backup in{" "}
              <code className="font-mono text-xs">.opencode-cleaner-backups/</code>{" "}
              before destructive maintenance
            </span>
          </label>

          {/* 1. SQLite VACUUM */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
                  <Database className="h-3.5 w-3.5" />
                </span>
                SQLite WAL Checkpoint &amp; VACUUM
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                DB size{" "}
                <span className="font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-200">
                  {formatBytes(overview.dbFileBytes)}
                </span>{" "}
                + WAL{" "}
                <span className="font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-200">
                  {formatBytes(overview.dbWalBytes)}
                </span>{" "}
                · reclaimable freelist{" "}
                <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                  {formatBytes(overview.dbFreelistBytes)}
                </span>
              </p>
            </div>
            <button
              type="button"
              disabled={!overview.dbExists || isBusy || sqliteBlocked}
              onClick={() =>
                onRunAction("vacuum", createBackup, forceWhileRunning)
              }
              className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-200 dark:hover:bg-emerald-500/25"
            >
              {busyAction === "vacuum" && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              Run VACUUM
            </button>
          </div>

          {/* 2. Orphaned 2.x event rows */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                  <Activity className="h-3.5 w-3.5" />
                </span>
                Purge Orphaned 2.x Event Rows
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                Found{" "}
                <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                  {overview.orphanedEvents.count.toLocaleString()}
                </span>{" "}
                rows across{" "}
                <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                  {overview.orphanedEvents.aggregateCount.toLocaleString()}
                </span>{" "}
                deleted session IDs (~
                <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                  {formatBytes(overview.orphanedEvents.bytes)}
                </span>
                ).
              </p>
            </div>
            <button
              type="button"
              disabled={
                overview.orphanedEvents.count === 0 || isBusy || sqliteBlocked
              }
              onClick={() =>
                onRunAction(
                  "purge_orphaned_events",
                  createBackup,
                  forceWhileRunning
                )
              }
              className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25"
            >
              {busyAction === "purge_orphaned_events" && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              Purge Orphans
            </button>
          </div>

          {/* 3. Legacy 1.x JSON storage directory */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400">
                  <FolderX className="h-3.5 w-3.5" />
                </span>
                Remove Legacy 1.x <code className="font-mono">storage/</code> Folder
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                {overview.jsonStorageExists ? (
                  <>
                    Current footprint:{" "}
                    <span className="font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-200">
                      {formatBytes(overview.jsonStorageBytes)}
                    </span>{" "}
                    ({overview.sources["json-v1"].sessionCount.toLocaleString()}{" "}
                    JSON sessions). Only remove once needed 1.x history is in{" "}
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
              className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 text-xs font-semibold text-rose-800 transition hover:bg-rose-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-200 dark:hover:bg-rose-500/25"
            >
              {busyAction === "purge_legacy_json_dir" && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              Remove storage/
            </button>
          </div>

          {/* 4. Runtime logs */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400">
                  <FileText className="h-3.5 w-3.5" />
                </span>
                Clear Runtime Logs (<code className="font-mono">log/</code>)
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                Current log folder size:{" "}
                <span className="font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-200">
                  {formatBytes(overview.logDirBytes)}
                </span>
                . Safe to clear at any time.
              </p>
            </div>
            <button
              type="button"
              disabled={overview.logDirBytes === 0 || isBusy}
              onClick={() => onRunAction("purge_logs", false)}
              className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              {busyAction === "purge_logs" && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              Clear Logs
            </button>
          </div>

          {/* Info: snapshot/ & tool-output/ */}
          {(overview.snapshotDirBytes > 0 || overview.toolOutputDirBytes > 0) && (
            <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3 text-xs leading-relaxed text-zinc-600 dark:border-zinc-800/80 dark:bg-zinc-950/40 dark:text-zinc-400">
              Auxiliary folders detected:{" "}
              <code className="font-mono">snapshot/</code> (
              <span className="font-mono tabular-nums">
                {formatBytes(overview.snapshotDirBytes)}
              </span>
              ), <code className="font-mono">tool-output/</code> (
              <span className="font-mono tabular-nums">
                {formatBytes(overview.toolOutputDirBytes)}
              </span>
              ). Left untouched automatically so active sessions can still
              revert changes.
            </div>
          )}

          {/* Safety Backups — Multi-select & Clean */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
                  <ArchiveRestore className="h-3.5 w-3.5" />
                </span>
                <span>Safety Backups</span>
                <span className="rounded-md bg-zinc-200/80 px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                  {overview.backups.length}
                  {totalBackupBytes > 0
                    ? ` · ${formatBytes(totalBackupBytes)}`
                    : ""}
                </span>
              </div>

              {overview.backups.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setConfirmDeleteBackups(false);
                      setBackupSel((prev) =>
                        allBackupsSelected
                          ? clearSelectionState(prev)
                          : selectAllKeys(prev, backupNames)
                      );
                    }}
                    className="rounded-md border border-zinc-300 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                  >
                    {allBackupsSelected ? "Unselect all" : "Select all"}
                  </button>
                  {overview.backups.length > 1 && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleSelectOlderBackups}
                      title="Select all backups except the newest one"
                      className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-600 transition hover:border-zinc-300 hover:text-zinc-900 disabled:opacity-40 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
                    >
                      Select older
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={selectedBackupCount === 0 || isBusy}
                    onClick={() => setConfirmDeleteBackups(true)}
                    className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-white transition hover:bg-rose-500 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-zinc-200 disabled:text-zinc-400 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500"
                  >
                    {backupsBusy ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Trash2 className="h-3 w-3" />
                    )}
                    Clean selected (
                    {selectedBackupCount}
                    {selectedBackupCount > 0
                      ? ` · ${formatBytes(selectedBackupBytes)}`
                      : ""}
                    )
                  </button>
                </div>
              )}
            </div>

            {/* Inline delete confirmation bar */}
            {confirmDeleteBackups && selectedBackupCount > 0 && (
              <div className="animate-occ-slide-down mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-200">
                <span>
                  Permanently delete{" "}
                  <strong className="font-semibold tabular-nums">
                    {selectedBackupCount} backup
                    {selectedBackupCount === 1 ? "" : "s"}
                  </strong>{" "}
                  (
                  <span className="font-mono tabular-nums">
                    {formatBytes(selectedBackupBytes)}
                  </span>
                  )? This cannot be undone.
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={backupsBusy}
                    onClick={() => setConfirmDeleteBackups(false)}
                    className="rounded-md border border-rose-300/80 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-rose-500/40 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={backupsBusy}
                    onClick={handleConfirmDeleteBackups}
                    className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                  >
                    {backupsBusy && (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    )}
                    Confirm Delete
                  </button>
                </div>
              </div>
            )}

            {overview.backups.length === 0 ? (
              <div className="mt-1.5 text-xs text-zinc-500">
                No backups created yet. Backups are saved inside{" "}
                <code className="font-mono">.opencode-cleaner-backups/</code>.
              </div>
            ) : (
              <>
                <div className="mt-2.5 max-h-56 divide-y divide-zinc-200/80 overflow-y-auto rounded-lg border border-zinc-200/90 bg-white dark:divide-zinc-800/70 dark:border-zinc-800 dark:bg-zinc-900/60">
                  {overview.backups.map((b, idx) => {
                    const checked = backupSel.selected.has(b.name);
                    return (
                      <div
                        key={b.path}
                        onMouseDown={(e) => {
                          if (e.shiftKey) e.preventDefault();
                        }}
                        onClick={(e) => handleToggleBackup(b.name, e.shiftKey)}
                        className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 font-mono text-xs tabular-nums transition-colors ${
                          checked
                            ? "bg-rose-50/85 text-zinc-900 dark:bg-rose-500/10 dark:text-zinc-100"
                            : "text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800/50"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition ${
                              checked
                                ? "border-rose-600 bg-rose-600 text-white dark:border-rose-500 dark:bg-rose-500"
                                : "border-zinc-300 bg-white dark:border-zinc-700 dark:bg-zinc-950"
                            }`}
                          >
                            {checked && (
                              <Check className="h-3 w-3" strokeWidth={2.75} />
                            )}
                          </span>
                          <span className="truncate" title={b.path}>
                            {b.name}
                          </span>
                          {idx === 0 && (
                            <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                              Latest
                            </span>
                          )}
                        </div>
                        <span className="shrink-0 text-[11px] text-zinc-500">
                          {formatBytes(b.bytes)} · {formatDateTime(b.createdAt)}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-1.5 text-[11px] text-zinc-500">
                  Tip: Click rows to select, or hold{" "}
                  <kbd className="rounded border border-zinc-300 bg-white px-1 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400">
                    Shift
                  </kbd>{" "}
                  + Click to select a range of backups.
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
