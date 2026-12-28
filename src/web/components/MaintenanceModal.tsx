import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArchiveRestore,
  Database,
  FileClock,
  FileText,
  FolderArchive,
  FolderX,
  HardDrive,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  Scissors,
  ShieldCheck,
  Sparkles,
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
  AgentId,
  AntigravityOverview,
  BackupEntry,
  ClaudeOverview,
  CodexOverview,
  CursorOverview,
  DeepSeekOverview,
  MaintenanceAction,
  PiOverview,
  StorageOverview,
} from "../../shared/types.js";
import { AGENT_META, AGENT_ORDER } from "../utils/agents.js";
import { formatBytes, formatDateTime } from "../utils/format.js";
import { CheckboxBox, HelpTip } from "./UiPrimitives.js";

interface Props {
  open: boolean;
  initialAgent: AgentId;
  overview: StorageOverview;
  claudeOverview: ClaudeOverview;
  codexOverview: CodexOverview;
  deepseekOverview: DeepSeekOverview;
  cursorOverview: CursorOverview;
  antigravityOverview: AntigravityOverview;
  piOverview: PiOverview;
  busyAction: MaintenanceAction | null;
  backupsBusy: boolean;
  restoreBusy: boolean;
  onRecheckProcesses: () => void;
  onRunAction: (
    action: MaintenanceAction,
    createBackup: boolean,
    forceWhileRunning?: boolean
  ) => void;
  onDeleteBackups: (names: string[], agent: AgentId) => Promise<void> | void;
  onRestoreBackup: (
    name: string,
    agent: AgentId,
    forceWhileRunning?: boolean
  ) => Promise<void> | void;
  onClose: () => void;
}

function BackupsSection({
  backups,
  agent,
  isBusy,
  backupsBusy,
  restoreBusy,
  restoreBlocked = false,
  onDeleteBackups,
  onRestoreBackup,
}: {
  backups: BackupEntry[];
  agent: AgentId;
  isBusy: boolean;
  backupsBusy: boolean;
  restoreBusy: boolean;
  restoreBlocked?: boolean;
  onDeleteBackups: (names: string[], agent: AgentId) => Promise<void> | void;
  onRestoreBackup: (name: string, agent: AgentId) => Promise<void> | void;
}) {
  const [backupSel, setBackupSel] = useState<SelectionState>(() =>
    createSelectionState()
  );
  const [confirmDeleteBackups, setConfirmDeleteBackups] = useState(false);
  const [confirmRestoreName, setConfirmRestoreName] = useState<string | null>(
    null
  );

  const backupNames = useMemo(() => backups.map((b) => b.name), [backups]);

  useEffect(() => {
    const valid = new Set(backupNames);
    setBackupSel((prev) => pruneSelectionState(prev, valid));
    setConfirmDeleteBackups(false);
    setConfirmRestoreName(null);
  }, [backupNames, agent]);

  const totalBackupBytes = useMemo(
    () => backups.reduce((sum, b) => sum + b.bytes, 0),
    [backups]
  );

  const selectedBackupBytes = useMemo(
    () =>
      backups.reduce(
        (sum, b) => (backupSel.selected.has(b.name) ? sum + b.bytes : sum),
        0
      ),
    [backups, backupSel.selected]
  );

  const selectedBackupCount = backupSel.selected.size;
  const allBackupsSelected =
    backupNames.length > 0 && selectedBackupCount === backupNames.length;

  const handleToggleBackup = (name: string, shiftKey: boolean) => {
    setConfirmDeleteBackups(false);
    setConfirmRestoreName(null);
    setBackupSel((prev) =>
      shiftKey
        ? selectRangeTo(prev, name, backupNames)
        : toggleSingleSelection(prev, name)
    );
  };

  const handleSelectOlderBackups = () => {
    setConfirmDeleteBackups(false);
    setConfirmRestoreName(null);
    const older = backupNames.slice(1);
    setBackupSel((prev) => selectAllKeys(prev, older));
  };

  const handleConfirmDelete = async () => {
    const names = Array.from(backupSel.selected);
    if (names.length === 0) return;
    await onDeleteBackups(names, agent);
    setBackupSel(createSelectionState());
    setConfirmDeleteBackups(false);
  };

  const handleConfirmRestore = async () => {
    if (!confirmRestoreName) return;
    await onRestoreBackup(confirmRestoreName, agent);
    setConfirmRestoreName(null);
  };

  return (
    <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
            <ArchiveRestore className="h-3.5 w-3.5" />
          </span>
          <span>Safety Backups</span>
          <span className="rounded-md bg-zinc-200/80 px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
            {backups.length}
            {totalBackupBytes > 0 ? ` · ${formatBytes(totalBackupBytes)}` : ""}
          </span>
        </div>

        {backups.length > 0 && (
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
            {backups.length > 1 && (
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
              Clean selected ({selectedBackupCount}
              {selectedBackupCount > 0
                ? ` · ${formatBytes(selectedBackupBytes)}`
                : ""}
              )
            </button>
          </div>
        )}
      </div>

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
              onClick={handleConfirmDelete}
              className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
            >
              {backupsBusy && <Loader2 className="h-3 w-3 animate-spin" />}
              Confirm Delete
            </button>
          </div>
        </div>
      )}

      {confirmRestoreName && (
        <div className="animate-occ-slide-down mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-200">
          <div className="min-w-0">
            <span>
              Restore{" "}
              <code className="font-mono font-semibold">
                {confirmRestoreName}
              </code>{" "}
              into {AGENT_META[agent].label}? The backup snapshot itself stays
              preserved.
            </span>
            {restoreBlocked && (
              <div className="mt-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                Close {AGENT_META[agent].shortLabel} (or allow while running
                above) before restoring.
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={restoreBusy}
              onClick={() => setConfirmRestoreName(null)}
              className="rounded-md border border-emerald-300/80 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-emerald-500/40 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={restoreBusy || restoreBlocked}
              onClick={handleConfirmRestore}
              className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {restoreBusy ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RotateCcw className="h-3 w-3" />
              )}
              Confirm Restore
            </button>
          </div>
        </div>
      )}

      {backups.length === 0 ? (
        <div className="mt-1.5 text-xs text-zinc-500">
          No backups created yet. Backups are saved inside{" "}
          <code className="font-mono">.trajprune-backups/</code>.
        </div>
      ) : (
        <>
          <div className="mt-2.5 max-h-56 divide-y divide-zinc-200/80 overflow-y-auto rounded-lg border border-zinc-200/90 bg-white dark:divide-zinc-800/70 dark:border-zinc-800 dark:bg-zinc-900/60">
            {backups.map((b, idx) => {
              const checked = backupSel.selected.has(b.name);
              const restoringThis = confirmRestoreName === b.name;
              return (
                <div
                  key={b.path}
                  onMouseDown={(e) => {
                    if (e.shiftKey) e.preventDefault();
                  }}
                  onClick={(e) => handleToggleBackup(b.name, e.shiftKey)}
                  className={`group flex cursor-pointer items-center justify-between gap-3 px-3 py-2 font-mono text-xs tabular-nums transition-colors ${
                    checked
                      ? "bg-rose-50/85 text-zinc-900 dark:bg-rose-500/10 dark:text-zinc-100"
                      : restoringThis
                      ? "bg-emerald-50/80 text-zinc-900 dark:bg-emerald-500/10 dark:text-zinc-100"
                      : "text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800/50"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <CheckboxBox state={checked ? "checked" : "unchecked"} />
                    <span className="truncate" title={b.path}>
                      {b.name}
                    </span>
                    {idx === 0 && (
                      <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                        Latest
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-[11px] text-zinc-500">
                      {formatBytes(b.bytes)} · {formatDateTime(b.createdAt)}
                    </span>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDeleteBackups(false);
                        setConfirmRestoreName(b.name);
                      }}
                      title={`Restore snapshot ${b.name}`}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-300/90 bg-emerald-50 px-2 py-0.5 font-sans text-[11px] font-semibold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-40 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      Restore
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-1.5 text-[11px] text-zinc-500">
            Tip: Click <strong className="font-medium">Restore</strong> to
            recover any snapshot, or hold{" "}
            <kbd className="rounded border border-zinc-300 bg-white px-1 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400">
              Shift
            </kbd>{" "}
            + Click to select multiple old backups to delete.
          </div>
        </>
      )}
    </div>
  );
}

export function MaintenanceModal({
  open,
  initialAgent,
  overview,
  claudeOverview,
  codexOverview,
  deepseekOverview,
  cursorOverview,
  antigravityOverview,
  piOverview,
  busyAction,
  backupsBusy,
  restoreBusy,
  onRecheckProcesses,
  onRunAction,
  onDeleteBackups,
  onRestoreBackup,
  onClose,
}: Props) {
  const [tab, setTab] = useState<AgentId>(initialAgent);
  const [createBackup, setCreateBackup] = useState(true);
  const [forceWhileRunning, setForceWhileRunning] = useState(false);

  const isBusy = busyAction !== null || backupsBusy || restoreBusy;
  const opencodeRunningCount = overview.runningProcesses.length;
  const sqliteBlocked = opencodeRunningCount > 0 && !forceWhileRunning;
  const codexRunningCount = codexOverview.runningProcesses.length;
  const codexSqliteBlocked = codexRunningCount > 0 && !forceWhileRunning;
  const deepseekRunningCount = deepseekOverview.runningProcesses.length;
  const deepseekBlocked = deepseekRunningCount > 0 && !forceWhileRunning;
  const cursorRunningCount = cursorOverview.runningProcesses.length;
  const cursorSqliteBlocked = cursorRunningCount > 0 && !forceWhileRunning;
  const agyRunningCount = antigravityOverview.runningProcesses.length;
  const agySqliteBlocked = agyRunningCount > 0 && !forceWhileRunning;
  const piRunningCount = piOverview.runningProcesses.length;
  const piRestoreBlocked = piRunningCount > 0 && !forceWhileRunning;
  const handleRestore = (name: string, agent: AgentId) =>
    onRestoreBackup(name, agent, forceWhileRunning);

  const claudeBloatBytes =
    claudeOverview.subagentsBytes +
    claudeOverview.toolResultsBytes +
    claudeOverview.workflowsBytes;

  const navStats: Record<AgentId, { backups: number; freeable: number }> = {
    opencode: {
      backups: overview.backups.length,
      freeable:
        overview.dbFreelistBytes +
        overview.orphanedEvents.bytes +
        overview.logDirBytes,
    },
    "claude-code": {
      backups: claudeOverview.backups.length,
      freeable:
        claudeBloatBytes +
        claudeOverview.orphanedSessionEnv.bytes +
        claudeOverview.orphanedFileHistory.bytes +
        claudeOverview.auxCacheBytes.total,
    },
    codex: {
      backups: codexOverview.backups.length,
      freeable:
        codexOverview.totalSqliteFreelistBytes +
        codexOverview.logsDbBytes +
        codexOverview.auxCacheBytes.total,
    },
    "deepseek-harness": {
      backups: deepseekOverview.backups.length,
      freeable:
        deepseekOverview.legacyGenerationBytes +
        deepseekOverview.orphanedCacheBytes,
    },
    cursor: {
      backups: cursorOverview.backups.length,
      freeable:
        cursorOverview.vscdbFreelistBytes +
        cursorOverview.orphanedTranscriptBytes +
        cursorOverview.auxCacheBytes.total,
    },
    antigravity: {
      backups: antigravityOverview.backups.length,
      freeable:
        antigravityOverview.summariesDbFreelistBytes +
        antigravityOverview.stepLogsBytes +
        antigravityOverview.orphanedBrainBytes +
        antigravityOverview.auxCacheBytes.total,
    },
    pi: {
      backups: piOverview.backups.length,
      freeable: piOverview.debugLogBytes,
    },
  };

  useEffect(() => {
    if (open) {
      setTab(initialAgent);
      setForceWhileRunning(false);
    }
  }, [open, initialAgent]);

  useEffect(() => {
    setForceWhileRunning(false);
  }, [tab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isBusy) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, isBusy, onClose]);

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
      <div className="animate-occ-modal flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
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

        {/* Scalable Split-Pane Body: Vertical Agent Nav (desktop) / Scrollable Strip (mobile) */}
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav
            aria-label="Maintenance agent selector"
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-zinc-200 bg-zinc-50/80 p-2.5 dark:border-zinc-800 dark:bg-zinc-950/50 md:w-52 md:flex-col md:overflow-x-visible md:overflow-y-auto md:border-r md:border-b-0"
          >
            {AGENT_ORDER.map((id) => {
              const meta = AGENT_META[id];
              const Icon = meta.icon;
              const stat = navStats[id];
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`flex shrink-0 items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition md:w-full ${
                    active
                      ? meta.activeNavClass
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-200"
                  }`}
                >
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{meta.shortLabel}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 font-mono text-[10px] tabular-nums">
                    {stat.freeable > 0 && (
                      <span className="hidden text-amber-700 dark:text-amber-300 md:inline">
                        {formatBytes(stat.freeable)}
                      </span>
                    )}
                    {stat.backups > 0 && (
                      <span className="rounded bg-black/5 px-1 py-0.5 dark:bg-white/10">
                        {stat.backups}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 text-[13px]">
          {tab === "opencode" ? (
            <>
              {opencodeRunningCount > 0 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                      <div>
                        <div className="font-semibold">
                          OpenCode is currently running ({opencodeRunningCount}{" "}
                          process{opencodeRunningCount > 1 ? "es" : ""})
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-amber-800/85 dark:text-amber-200/80">
                          Close OpenCode before running SQLite VACUUM or purging
                          orphaned events. Clearing{" "}
                          <code className="font-mono">log/</code> and old
                          backups is always safe.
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
                    Allow SQLite maintenance while OpenCode is running (not
                    recommended)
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
                  <code className="font-mono text-xs">
                    .trajprune-backups/
                  </code>{" "}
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
                    <HelpTip
                      label="About SQLite VACUUM"
                      text="Flushes the write-ahead log (WAL) and rewrites opencode.db so empty slack pages left behind by deleted sessions are returned to your OS."
                    />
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
                    · reclaimable DB slack{" "}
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
                    overview.orphanedEvents.count === 0 ||
                    isBusy ||
                    sqliteBlocked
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
                    Remove Legacy 1.x <code className="font-mono">storage/</code>{" "}
                    Folder
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                    {overview.jsonStorageExists ? (
                      <>
                        Current footprint:{" "}
                        <span className="font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(overview.jsonStorageBytes)}
                        </span>{" "}
                        (
                        {overview.sources[
                          "json-v1"
                        ].sessionCount.toLocaleString()}{" "}
                        JSON sessions). Only remove once needed 1.x history is
                        in <code className="font-mono">opencode.db</code>.
                      </>
                    ) : (
                      "No legacy storage/ folder detected."
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!overview.jsonStorageExists || isBusy}
                  onClick={() =>
                    onRunAction("purge_legacy_json_dir", createBackup)
                  }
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

              {(overview.snapshotDirBytes > 0 ||
                overview.toolOutputDirBytes > 0) && (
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

              <BackupsSection
                backups={overview.backups}
                agent="opencode"
                isBusy={isBusy}
                backupsBusy={backupsBusy}
                restoreBusy={restoreBusy}
                restoreBlocked={sqliteBlocked}
                onDeleteBackups={onDeleteBackups}
                onRestoreBackup={handleRestore}
              />
            </>
          ) : tab === "codex" ? (
            <>
              {/* Codex Maintenance Tab */}
              {!codexOverview.exists ? (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
                  Codex directory not found at{" "}
                  <code className="font-mono">
                    {codexOverview.dataDir || "~/.codex"}
                  </code>
                  .
                </div>
              ) : (
                <>
                  {codexRunningCount > 0 && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                          <div>
                            <div className="font-semibold">
                              Codex is currently running ({codexRunningCount}{" "}
                              process{codexRunningCount > 1 ? "es" : ""})
                            </div>
                            <p className="mt-0.5 text-xs leading-relaxed text-amber-800/85 dark:text-amber-200/80">
                              Close Codex before compacting SQLite DBs or
                              clearing <code className="font-mono">logs_*.sqlite</code>.
                              Clearing caches and backups is always safe.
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
                          onChange={(e) =>
                            setForceWhileRunning(e.target.checked)
                          }
                          className="accent-amber-500"
                        />
                        Allow SQLite maintenance while Codex is running (not
                        recommended)
                      </label>
                      <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-xs text-amber-900 dark:text-amber-100">
                        <input
                          type="checkbox"
                          checked={forceWhileRunning}
                          onChange={(e) =>
                            setForceWhileRunning(e.target.checked)
                          }
                          className="accent-amber-500"
                        />
                        Allow backup restore while Pi is running (not
                        recommended)
                      </label>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                    <span className="inline-flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span>
                        <code className="font-mono">memories/</code> (
                        {formatBytes(codexOverview.memoriesBytes)})
                        {codexOverview.worktreesExists
                          ? `, worktrees/ (${codexOverview.worktreesCount} dirs), `
                          : ", "}
                        <code className="font-mono">auth.json</code>, and{" "}
                        <code className="font-mono">config.toml</code> are
                        always protected.
                      </span>
                    </span>
                  </div>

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
                      <code className="font-mono text-xs">
                        ~/.codex/.trajprune-backups/
                      </code>{" "}
                      before destructive cleanup
                    </span>
                  </label>

                  {/* 1. Vacuum Codex SQLite DBs */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-400">
                          <Database className="h-3.5 w-3.5" />
                        </span>
                        Compact Codex SQLite Databases (VACUUM)
                        <HelpTip
                          label="About Codex VACUUM"
                          text="Rewrites Codex SQLite stores (state, thread history, queue, and logs) to reclaim unused slack space left after deleting threads."
                        />
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Reclaimable DB slack:{" "}
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {formatBytes(codexOverview.totalSqliteFreelistBytes)}
                        </span>{" "}
                        across <code className="font-mono">state_*.sqlite</code>,{" "}
                        <code className="font-mono">thread_history_*.sqlite</code>,{" "}
                        <code className="font-mono">queue_*.sqlite</code> (
                        {formatBytes(codexOverview.queueDbFreelistBytes)} free),
                        and <code className="font-mono">logs_*.sqlite</code>.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        (!codexOverview.stateDbPath &&
                          !codexOverview.threadHistoryDbPath &&
                          !codexOverview.logsDbPath) ||
                        isBusy ||
                        codexSqliteBlocked
                      }
                      onClick={() =>
                        onRunAction(
                          "codex_vacuum_dbs",
                          createBackup,
                          forceWhileRunning
                        )
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 text-xs font-semibold text-indigo-800 transition hover:bg-indigo-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25"
                    >
                      {busyAction === "codex_vacuum_dbs" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Run VACUUM
                    </button>
                  </div>

                  {/* 2. Clear logs_*.sqlite */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400">
                          <FileText className="h-3.5 w-3.5" />
                        </span>
                        Clear Diagnostic Logs (
                        <code className="font-mono">logs_*.sqlite</code>)
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Current size:{" "}
                        <span className="font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(codexOverview.logsDbBytes)}
                        </span>
                        . Truncates high-churn TRACE/telemetry logs and compacts
                        the DB.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        !codexOverview.logsDbPath ||
                        codexOverview.logsDbBytes === 0 ||
                        isBusy ||
                        codexSqliteBlocked
                      }
                      onClick={() =>
                        onRunAction("codex_purge_logs", false, forceWhileRunning)
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-3 text-xs font-semibold text-sky-800 transition hover:bg-sky-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-200 dark:hover:bg-sky-500/25"
                    >
                      {busyAction === "codex_purge_logs" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Clear Logs DB
                    </button>
                  </div>

                  {/* 3. Orphaned thread_history_*.sqlite rows */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                          <Activity className="h-3.5 w-3.5" />
                        </span>
                        Purge Orphaned{" "}
                        <code className="font-mono">thread_history</code> Rows
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Found{" "}
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {codexOverview.orphanedHistoryThreads.toLocaleString()}
                        </span>{" "}
                        deleted thread IDs lingering inside{" "}
                        <code className="font-mono">thread_history_*.sqlite</code>{" "}
                        (total DB{" "}
                        <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(codexOverview.threadHistoryDbBytes)}
                        </span>
                        ).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        codexOverview.orphanedHistoryThreads === 0 ||
                        isBusy ||
                        codexSqliteBlocked
                      }
                      onClick={() =>
                        onRunAction(
                          "codex_purge_orphaned_history_db",
                          createBackup,
                          forceWhileRunning
                        )
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25"
                    >
                      {busyAction === "codex_purge_orphaned_history_db" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Purge Orphans
                    </button>
                  </div>

                  {/* 4. Orphaned session_index.jsonl lines */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-400">
                          <History className="h-3.5 w-3.5" />
                        </span>
                        Prune Orphaned{" "}
                        <code className="font-mono">session_index.jsonl</code>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {codexOverview.orphanedIndexLines.count.toLocaleString()}
                        </span>{" "}
                        of{" "}
                        <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                          {codexOverview.orphanedIndexLines.totalLines.toLocaleString()}
                        </span>{" "}
                        index entries point to deleted threads. Atomically
                        rewritten with backup.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        codexOverview.orphanedIndexLines.count === 0 || isBusy
                      }
                      onClick={() =>
                        onRunAction("codex_purge_orphaned_index", createBackup)
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-violet-300 bg-violet-50 px-3 text-xs font-semibold text-violet-800 transition hover:bg-violet-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-violet-500/40 dark:bg-violet-500/15 dark:text-violet-200 dark:hover:bg-violet-500/25"
                    >
                      {busyAction === "codex_purge_orphaned_index" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Prune Index
                    </button>
                  </div>

                  {/* 5. Auxiliary caches */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                          <Sparkles className="h-3.5 w-3.5" />
                        </span>
                        Clear Auxiliary Caches
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        <code className="font-mono">.tmp/</code> (
                        {formatBytes(codexOverview.auxCacheBytes.tmp)}),{" "}
                        <code className="font-mono">cache/</code> (
                        {formatBytes(codexOverview.auxCacheBytes.cache)}),{" "}
                        <code className="font-mono">shell_snapshots/</code> (
                        {formatBytes(
                          codexOverview.auxCacheBytes.shellSnapshots
                        )}
                        ), stale state tmp files (
                        {formatBytes(
                          codexOverview.auxCacheBytes.staleGlobalStateTmp
                        )}
                        ).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        codexOverview.auxCacheBytes.total === 0 || isBusy
                      }
                      onClick={() => onRunAction("codex_purge_aux_caches", false)}
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    >
                      {busyAction === "codex_purge_aux_caches" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Clear Caches
                    </button>
                  </div>

                  <BackupsSection
                    backups={codexOverview.backups}
                    agent="codex"
                    isBusy={isBusy}
                    backupsBusy={backupsBusy}
                    restoreBusy={restoreBusy}
                    restoreBlocked={codexSqliteBlocked}
                    onDeleteBackups={onDeleteBackups}
                    onRestoreBackup={handleRestore}
                  />
                </>
              )}
            </>
          ) : tab === "deepseek-harness" ? (
            <>
              {/* DeepSeek Harness Maintenance Tab */}
              {!deepseekOverview.exists ? (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
                  DeepSeek Harness directory not found at{" "}
                  <code className="font-mono">
                    {deepseekOverview.dataDir || "~/.dsh"}
                  </code>
                  .
                </div>
              ) : (
                <>
                  {deepseekRunningCount > 0 && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                          <div>
                            <div className="font-semibold">
                              DeepSeek Harness is running ({deepseekRunningCount}{" "}
                              process{deepseekRunningCount > 1 ? "es" : ""})
                            </div>
                            <p className="mt-0.5 text-xs leading-relaxed text-amber-800/85 dark:text-amber-200/80">
                              Close <code className="font-mono">dsh</code>{" "}
                              before pruning session files or rewriting{" "}
                              <code className="font-mono">workspace.json</code>.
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
                          onChange={(e) =>
                            setForceWhileRunning(e.target.checked)
                          }
                          className="accent-amber-500"
                        />
                        Allow maintenance while DeepSeek Harness is running (not
                        recommended)
                      </label>
                      <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-xs text-amber-900 dark:text-amber-100">
                        <input
                          type="checkbox"
                          checked={forceWhileRunning}
                          onChange={(e) =>
                            setForceWhileRunning(e.target.checked)
                          }
                          className="accent-amber-500"
                        />
                        Allow backup restore while Pi is running (not
                        recommended)
                      </label>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                    <span className="inline-flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span>
                        <code className="font-mono">.credentials.yaml</code>,{" "}
                        <code className="font-mono">skills/</code>,{" "}
                        <code className="font-mono">plugins/</code>,{" "}
                        <code className="font-mono">profiles/</code>, and{" "}
                        <code className="font-mono">dsh-runtimes/</code> (
                        {formatBytes(deepseekOverview.runtimesBytes)}) are
                        always protected.
                      </span>
                    </span>
                  </div>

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
                      <code className="font-mono text-xs">
                        ~/.dsh/.trajprune-backups/
                      </code>{" "}
                      before destructive cleanup
                    </span>
                  </label>

                  {/* 1. Purge superseded legacy generations */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                          <FolderArchive className="h-3.5 w-3.5" />
                        </span>
                        Purge Superseded Session Generations
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Found{" "}
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {deepseekOverview.legacyGenerationFileCount.toLocaleString()}
                        </span>{" "}
                        older generation files (~
                        <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(deepseekOverview.legacyGenerationBytes)}
                        </span>
                        ) coexisting with newer{" "}
                        <code className="font-mono">session.v*.jsonl.zstd</code>{" "}
                        transcripts.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        deepseekOverview.legacyGenerationFileCount === 0 ||
                        isBusy ||
                        deepseekBlocked
                      }
                      onClick={() =>
                        onRunAction(
                          "dsh_purge_old_generations",
                          createBackup,
                          forceWhileRunning
                        )
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25"
                    >
                      {busyAction === "dsh_purge_old_generations" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Purge Old Gens
                    </button>
                  </div>

                  {/* 2. Purge orphaned projection caches */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400">
                          <History className="h-3.5 w-3.5" />
                        </span>
                        Purge Orphaned{" "}
                        <code className="font-mono">session_projcache</code>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Found{" "}
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {deepseekOverview.orphanedCacheCount.toLocaleString()}
                        </span>{" "}
                        orphaned cache files (~
                        <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(deepseekOverview.orphanedCacheBytes)}
                        </span>
                        ) plus stale keys in legacy{" "}
                        <code className="font-mono">session_projcache.json</code>.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        deepseekOverview.orphanedCacheCount === 0 ||
                        isBusy ||
                        deepseekBlocked
                      }
                      onClick={() =>
                        onRunAction(
                          "dsh_purge_orphaned_cache",
                          createBackup,
                          forceWhileRunning
                        )
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-3 text-xs font-semibold text-sky-800 transition hover:bg-sky-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-200 dark:hover:bg-sky-500/25"
                    >
                      {busyAction === "dsh_purge_orphaned_cache" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Purge Caches
                    </button>
                  </div>

                  {/* 3. Purge empty workspaces */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                          <FolderX className="h-3.5 w-3.5" />
                        </span>
                        Clean Empty Workspaces &amp; Stale IDs
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Found{" "}
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {deepseekOverview.emptyWorkspaceCount.toLocaleString()}
                        </span>{" "}
                        empty workspace directories or stale entries in{" "}
                        <code className="font-mono">workspace.json</code>.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        deepseekOverview.emptyWorkspaceCount === 0 ||
                        isBusy ||
                        deepseekBlocked
                      }
                      onClick={() =>
                        onRunAction(
                          "dsh_purge_empty_workspaces",
                          createBackup,
                          forceWhileRunning
                        )
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    >
                      {busyAction === "dsh_purge_empty_workspaces" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Clean Workspaces
                    </button>
                  </div>

                  <BackupsSection
                    backups={deepseekOverview.backups}
                    agent="deepseek-harness"
                    isBusy={isBusy}
                    backupsBusy={backupsBusy}
                    restoreBusy={restoreBusy}
                    restoreBlocked={deepseekBlocked}
                    onDeleteBackups={onDeleteBackups}
                    onRestoreBackup={handleRestore}
                  />
                </>
              )}
            </>
          ) : tab === "cursor" ? (
            <>
              {/* Cursor / Grok Build Maintenance Tab */}
              {!cursorOverview.exists ? (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
                  No Cursor IDE, Cursor CLI, or Grok Build storage detected.
                </div>
              ) : (
                <>
                  {cursorRunningCount > 0 && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                          <div>
                            <div className="font-semibold">
                              Cursor / Grok Build is running ({cursorRunningCount}{" "}
                              process{cursorRunningCount > 1 ? "es" : ""})
                            </div>
                            <p className="mt-0.5 text-xs leading-relaxed text-amber-800/85 dark:text-amber-200/80">
                              Close Cursor / Grok Build before running SQLite
                              VACUUM or purging empty drafts. Clearing logs and
                              media caches is always safe.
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
                          onChange={(e) =>
                            setForceWhileRunning(e.target.checked)
                          }
                          className="accent-amber-500"
                        />
                        Allow SQLite maintenance while Cursor / Grok Build is
                        running (not recommended)
                      </label>
                      <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-xs text-amber-900 dark:text-amber-100">
                        <input
                          type="checkbox"
                          checked={forceWhileRunning}
                          onChange={(e) =>
                            setForceWhileRunning(e.target.checked)
                          }
                          className="accent-amber-500"
                        />
                        Allow backup restore while Pi is running (not
                        recommended)
                      </label>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                    <span className="inline-flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span>
                        <code className="font-mono">settings.json</code>,{" "}
                        <code className="font-mono">extensions/</code>,{" "}
                        <code className="font-mono">skills-cursor/</code>,{" "}
                        <code className="font-mono">byok.json</code>, and{" "}
                        <code className="font-mono">empty-state-draft</code> are
                        always protected.
                      </span>
                    </span>
                  </div>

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
                      <code className="font-mono text-xs">
                        .trajprune-backups/
                      </code>{" "}
                      before destructive cleanup
                    </span>
                  </label>

                  {/* 1. Vacuum Cursor / Grok SQLite DBs */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-400">
                          <Database className="h-3.5 w-3.5" />
                        </span>
                        Compact Cursor &amp; Grok SQLite Databases (VACUUM)
                        <HelpTip
                          label="About Cursor VACUUM"
                          text="Compacts state.vscdb, conversation-search.db, and Grok's data.sqlite to return deleted composer space to disk. Settings and extensions are untouched."
                        />
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        <code className="font-mono">state.vscdb</code> (
                        <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(cursorOverview.vscdbBytes)}
                        </span>
                        , DB slack{" "}
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {formatBytes(cursorOverview.vscdbFreelistBytes)}
                        </span>
                        ), <code className="font-mono">conversation-search.db</code>
                        , and Grok <code className="font-mono">data.sqlite</code>.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        (!cursorOverview.vscdbExists &&
                          !cursorOverview.grokExists) ||
                        isBusy ||
                        cursorSqliteBlocked
                      }
                      onClick={() =>
                        onRunAction(
                          "cursor_vacuum_dbs",
                          createBackup,
                          forceWhileRunning
                        )
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-violet-300 bg-violet-50 px-3 text-xs font-semibold text-violet-800 transition hover:bg-violet-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-violet-500/40 dark:bg-violet-500/15 dark:text-violet-200 dark:hover:bg-violet-500/25"
                    >
                      {busyAction === "cursor_vacuum_dbs" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Run VACUUM
                    </button>
                  </div>

                  {/* 2. Purge empty composer drafts */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-purple-100 text-purple-700 dark:bg-purple-500/15 dark:text-purple-400">
                          <FileText className="h-3.5 w-3.5" />
                        </span>
                        Purge Empty Cursor Composer Drafts
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Found{" "}
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {cursorOverview.emptyDraftCount.toLocaleString()}
                        </span>{" "}
                        untitled zero-message drafts inside{" "}
                        <code className="font-mono">state.vscdb</code>.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        cursorOverview.emptyDraftCount === 0 ||
                        isBusy ||
                        cursorSqliteBlocked
                      }
                      onClick={() =>
                        onRunAction(
                          "cursor_purge_empty_drafts",
                          createBackup,
                          forceWhileRunning
                        )
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-purple-300 bg-purple-50 px-3 text-xs font-semibold text-purple-800 transition hover:bg-purple-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-purple-500/40 dark:bg-purple-500/15 dark:text-purple-200 dark:hover:bg-purple-500/25"
                    >
                      {busyAction === "cursor_purge_empty_drafts" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Purge Drafts
                    </button>
                  </div>

                  {/* 3. Purge orphaned transcripts & AgentStores */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                          <FolderX className="h-3.5 w-3.5" />
                        </span>
                        Purge Orphaned Transcripts &amp; AgentStores
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Found{" "}
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {cursorOverview.orphanedTranscriptCount.toLocaleString()}
                        </span>{" "}
                        unreferenced{" "}
                        <code className="font-mono">agent-transcripts/</code> or{" "}
                        <code className="font-mono">cursor_agent_stores/</code>{" "}
                        folders (~
                        <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(cursorOverview.orphanedTranscriptBytes)}
                        </span>
                        ).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        cursorOverview.orphanedTranscriptCount === 0 || isBusy
                      }
                      onClick={() =>
                        onRunAction(
                          "cursor_purge_orphaned_transcripts",
                          createBackup
                        )
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25"
                    >
                      {busyAction === "cursor_purge_orphaned_transcripts" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Purge Orphans
                    </button>
                  </div>

                  {/* 4. Clear logs & molten media cache */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                          <Sparkles className="h-3.5 w-3.5" />
                        </span>
                        Clear Logs &amp; Molten Media Cache
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        <code className="font-mono">daemon.log</code> (
                        {formatBytes(cursorOverview.auxCacheBytes.grokLogs)}),{" "}
                        Cursor <code className="font-mono">logs/</code> (
                        {formatBytes(cursorOverview.auxCacheBytes.cursorLogs)}),{" "}
                        <code className="font-mono">molten/media-cache/</code> (
                        {formatBytes(
                          cursorOverview.auxCacheBytes.moltenMediaCache
                        )}
                        ).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        cursorOverview.auxCacheBytes.total === 0 || isBusy
                      }
                      onClick={() =>
                        onRunAction("cursor_purge_aux_caches", false)
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    >
                      {busyAction === "cursor_purge_aux_caches" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Clear Caches
                    </button>
                  </div>

                  <BackupsSection
                    backups={cursorOverview.backups}
                    agent="cursor"
                    isBusy={isBusy}
                    backupsBusy={backupsBusy}
                    restoreBusy={restoreBusy}
                    restoreBlocked={cursorSqliteBlocked}
                    onDeleteBackups={onDeleteBackups}
                    onRestoreBackup={handleRestore}
                  />
                </>
              )}
            </>
          ) : tab === "claude-code" ? (
            <>
              {/* Claude Code Maintenance Tab */}
              {!claudeOverview.exists ? (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
                  Claude Code directory not found at{" "}
                  <code className="font-mono">
                    {claudeOverview.dataDir || "~/.claude"}
                  </code>
                  .
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                    <span className="inline-flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span>
                        Project <code className="font-mono">memory/</code>{" "}
                        folders ({formatBytes(claudeOverview.memoryBytes)}) and
                        Claude Desktop sidecars are always preserved untouched.
                      </span>
                    </span>
                    {claudeOverview.activeSessionIds.length > 0 && (
                      <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
                        {claudeOverview.activeSessionIds.length} live skipped
                      </span>
                    )}
                  </div>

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
                      <code className="font-mono text-xs">
                        ~/.claude/.trajprune-backups/
                      </code>{" "}
                      before destructive cleanup
                    </span>
                  </label>

                  {/* 1. Prune all subagents & tool-results bloat */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-400">
                          <Scissors className="h-3.5 w-3.5" />
                        </span>
                        Prune All Subagent &amp; Tool-Result Bloat
                        <HelpTip
                          label="About Claude bloat pruning"
                          text="Deletes heavy subagent logs and tool output dumps while keeping every main conversation transcript and project memory intact."
                        />
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Removes <code className="font-mono">subagents/</code> (
                        <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(claudeOverview.subagentsBytes)}
                        </span>
                        ), <code className="font-mono">tool-results/</code> (
                        <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(claudeOverview.toolResultsBytes)}
                        </span>
                        ), and <code className="font-mono">workflows/</code> (
                        <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(claudeOverview.workflowsBytes)}
                        </span>
                        ) while preserving main transcripts &amp;{" "}
                        <code className="font-mono">custom-title.json</code>.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={claudeBloatBytes === 0 || isBusy}
                      onClick={() =>
                        onRunAction("claude_prune_all_bloat", createBackup)
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-orange-300 bg-orange-50 px-3 text-xs font-semibold text-orange-800 transition hover:bg-orange-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-200 dark:hover:bg-orange-500/25"
                    >
                      {busyAction === "claude_prune_all_bloat" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Prune Bloat
                    </button>
                  </div>

                  {/* 2. Orphaned session-env/ */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                          <FolderX className="h-3.5 w-3.5" />
                        </span>
                        Purge Orphaned{" "}
                        <code className="font-mono">session-env/</code>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Found{" "}
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {claudeOverview.orphanedSessionEnv.count.toLocaleString()}
                        </span>{" "}
                        orphaned directories (~
                        <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(claudeOverview.orphanedSessionEnv.bytes)}
                        </span>
                        ) whose transcripts no longer exist.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        claudeOverview.orphanedSessionEnv.count === 0 || isBusy
                      }
                      onClick={() =>
                        onRunAction("claude_purge_orphaned_env", createBackup)
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25"
                    >
                      {busyAction === "claude_purge_orphaned_env" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Purge Env
                    </button>
                  </div>

                  {/* 3. Orphaned file-history/ */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400">
                          <FileClock className="h-3.5 w-3.5" />
                        </span>
                        Purge Orphaned{" "}
                        <code className="font-mono">file-history/</code>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Found{" "}
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {claudeOverview.orphanedFileHistory.count.toLocaleString()}
                        </span>{" "}
                        unreferenced checkpoint folders (~
                        <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(
                            claudeOverview.orphanedFileHistory.bytes
                          )}
                        </span>
                        ).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        claudeOverview.orphanedFileHistory.count === 0 || isBusy
                      }
                      onClick={() =>
                        onRunAction(
                          "claude_purge_orphaned_file_history",
                          createBackup
                        )
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-3 text-xs font-semibold text-sky-800 transition hover:bg-sky-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-200 dark:hover:bg-sky-500/25"
                    >
                      {busyAction === "claude_purge_orphaned_file_history" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Purge Checkpoints
                    </button>
                  </div>

                  {/* 4. Orphaned history.jsonl lines */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-400">
                          <History className="h-3.5 w-3.5" />
                        </span>
                        Prune Orphaned{" "}
                        <code className="font-mono">history.jsonl</code> Lines
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {claudeOverview.orphanedHistoryLines.count.toLocaleString()}
                        </span>{" "}
                        of{" "}
                        <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                          {claudeOverview.orphanedHistoryLines.totalLines.toLocaleString()}
                        </span>{" "}
                        prompt lines point to deleted sessions (file size{" "}
                        <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(
                            claudeOverview.orphanedHistoryLines.fileBytes
                          )}
                        </span>
                        ). Atomically rewritten with backup.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        claudeOverview.orphanedHistoryLines.count === 0 ||
                        isBusy
                      }
                      onClick={() =>
                        onRunAction(
                          "claude_purge_orphaned_history",
                          createBackup
                        )
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-violet-300 bg-violet-50 px-3 text-xs font-semibold text-violet-800 transition hover:bg-violet-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-violet-500/40 dark:bg-violet-500/15 dark:text-violet-200 dark:hover:bg-violet-500/25"
                    >
                      {busyAction === "claude_purge_orphaned_history" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Prune History
                    </button>
                  </div>

                  {/* 5. Auxiliary caches */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                          <Sparkles className="h-3.5 w-3.5" />
                        </span>
                        Clear Auxiliary Caches
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        <code className="font-mono">paste-cache/</code> (
                        {formatBytes(claudeOverview.auxCacheBytes.pasteCache)}),{" "}
                        <code className="font-mono">shell-snapshots/</code> (
                        {formatBytes(
                          claudeOverview.auxCacheBytes.shellSnapshots
                        )}
                        ), <code className="font-mono">debug/</code> (
                        {formatBytes(claudeOverview.auxCacheBytes.debug)}). Safe
                        to clear at any time.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        claudeOverview.auxCacheBytes.total === 0 || isBusy
                      }
                      onClick={() =>
                        onRunAction("claude_purge_aux_caches", false)
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    >
                      {busyAction === "claude_purge_aux_caches" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Clear Caches
                    </button>
                  </div>

                  <BackupsSection
                    backups={claudeOverview.backups}
                    agent="claude-code"
                    isBusy={isBusy}
                    backupsBusy={backupsBusy}
                    restoreBusy={restoreBusy}
                    onDeleteBackups={onDeleteBackups}
                    onRestoreBackup={handleRestore}
                  />
                </>
              )}
            </>
          ) : tab === "antigravity" ? (
            <>
              {/* Antigravity Maintenance Tab */}
              {!antigravityOverview.exists ? (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
                  Antigravity directory not found at{" "}
                  <code className="font-mono">
                    {antigravityOverview.dataDir || "~/.gemini/antigravity"}
                  </code>
                  .
                </div>
              ) : (
                <>
                  {agyRunningCount > 0 && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                          <div>
                            <div className="font-semibold">
                              Antigravity is running ({agyRunningCount} process
                              {agyRunningCount > 1 ? "es" : ""})
                            </div>
                            <p className="mt-0.5 text-xs leading-relaxed text-amber-800/85 dark:text-amber-200/80">
                              Close Antigravity before running SQLite VACUUM on{" "}
                              <code className="font-mono">
                                conversation_summaries.db
                              </code>
                              . Pruning idle step logs, orphans, and caches is
                              always safe (active chats are skipped automatically).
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
                          onChange={(e) =>
                            setForceWhileRunning(e.target.checked)
                          }
                          className="accent-amber-500"
                        />
                        Allow SQLite VACUUM while Antigravity is running (not
                        recommended)
                      </label>
                      <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-xs text-amber-900 dark:text-amber-100">
                        <input
                          type="checkbox"
                          checked={forceWhileRunning}
                          onChange={(e) =>
                            setForceWhileRunning(e.target.checked)
                          }
                          className="accent-amber-500"
                        />
                        Allow backup restore while Pi is running (not
                        recommended)
                      </label>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                    <span className="inline-flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span>
                        <code className="font-mono">builtin/</code>,{" "}
                        <code className="font-mono">bin/</code>,{" "}
                        <code className="font-mono">mcp/</code>,{" "}
                        <code className="font-mono">plugin_data/</code>,{" "}
                        <code className="font-mono">installation_id</code>, and
                        live active conversations are always protected.
                      </span>
                    </span>
                    {antigravityOverview.activeSessionIds.length > 0 && (
                      <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
                        {antigravityOverview.activeSessionIds.length} live
                      </span>
                    )}
                  </div>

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
                      <code className="font-mono text-xs">
                        ~/.gemini/antigravity/.trajprune-backups/
                      </code>{" "}
                      before destructive cleanup
                    </span>
                  </label>

                  {/* 1. Prune idle step/task output logs */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-teal-100 text-teal-700 dark:bg-teal-500/15 dark:text-teal-400">
                          <Scissors className="h-3.5 w-3.5" />
                        </span>
                        Prune Idle Step &amp; Task Output Caches
                        <HelpTip
                          label="About idle step caches"
                          text="Removes bulky per-step tool output caches from finished conversations while keeping conversation summaries, transcripts, artifacts, and any currently running chats untouched."
                        />
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Reclaims{" "}
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {formatBytes(antigravityOverview.stepLogsBytes)}
                        </span>{" "}
                        from <code className="font-mono">.system_generated/steps/</code>{" "}
                        &amp; <code className="font-mono">tasks/</code> on idle
                        conversations while keeping trajectory DBs,{" "}
                        <code className="font-mono">transcript.jsonl</code>,{" "}
                        <code className="font-mono">scratch/</code>, and artifacts.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        antigravityOverview.stepLogsBytes === 0 || isBusy
                      }
                      onClick={() =>
                        onRunAction("agy_purge_step_logs", createBackup)
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 text-xs font-semibold text-teal-800 transition hover:bg-teal-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-teal-500/40 dark:bg-teal-500/15 dark:text-teal-200 dark:hover:bg-teal-500/25"
                    >
                      {busyAction === "agy_purge_step_logs" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Prune Step Logs
                    </button>
                  </div>

                  {/* 2. Vacuum conversation_summaries.db */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
                          <Database className="h-3.5 w-3.5" />
                        </span>
                        Compact{" "}
                        <code className="font-mono">
                          conversation_summaries.db
                        </code>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Index size{" "}
                        <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(antigravityOverview.summariesDbBytes)}
                        </span>{" "}
                        · DB slack{" "}
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {formatBytes(
                            antigravityOverview.summariesDbFreelistBytes
                          )}
                        </span>
                        .
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        antigravityOverview.summariesDbBytes === 0 ||
                        isBusy ||
                        agySqliteBlocked
                      }
                      onClick={() =>
                        onRunAction(
                          "agy_vacuum_db",
                          createBackup,
                          forceWhileRunning
                        )
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-200 dark:hover:bg-emerald-500/25"
                    >
                      {busyAction === "agy_vacuum_db" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Run VACUUM
                    </button>
                  </div>

                  {/* 3. Purge orphaned brain/annotations/presence */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                          <FolderX className="h-3.5 w-3.5" />
                        </span>
                        Purge Orphaned Brain &amp; Annotations
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Found{" "}
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {antigravityOverview.orphanedBrainCount}
                        </span>{" "}
                        unreferenced <code className="font-mono">brain/</code>,{" "}
                        <code className="font-mono">annotations/</code>, or{" "}
                        <code className="font-mono">presence/</code> items (~
                        <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(antigravityOverview.orphanedBrainBytes)}
                        </span>
                        ).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        antigravityOverview.orphanedBrainCount === 0 || isBusy
                      }
                      onClick={() =>
                        onRunAction("agy_purge_orphaned_brain", createBackup)
                      }
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25"
                    >
                      {busyAction === "agy_purge_orphaned_brain" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Purge Orphans
                    </button>
                  </div>

                  {/* 4. Clear logs, cache, crashes & tempmediaStorage */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                          <Sparkles className="h-3.5 w-3.5" />
                        </span>
                        Clear Logs, Cache &amp; Temp Media
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        <code className="font-mono">log/</code> (
                        {formatBytes(antigravityOverview.auxCacheBytes.logs)}),{" "}
                        <code className="font-mono">cache/</code> (
                        {formatBytes(antigravityOverview.auxCacheBytes.cache)}),{" "}
                        <code className="font-mono">crashes/</code> (
                        {formatBytes(antigravityOverview.auxCacheBytes.crashes)}
                        ),{" "}
                        <code className="font-mono">tempmediaStorage/</code> (
                        {formatBytes(
                          antigravityOverview.auxCacheBytes.tempMedia
                        )}
                        ).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        antigravityOverview.auxCacheBytes.total === 0 || isBusy
                      }
                      onClick={() => onRunAction("agy_purge_aux_caches", false)}
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    >
                      {busyAction === "agy_purge_aux_caches" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Clear Caches
                    </button>
                  </div>

                  <BackupsSection
                    backups={antigravityOverview.backups}
                    agent="antigravity"
                    isBusy={isBusy}
                    backupsBusy={backupsBusy}
                    restoreBusy={restoreBusy}
                    restoreBlocked={agySqliteBlocked}
                    onDeleteBackups={onDeleteBackups}
                    onRestoreBackup={handleRestore}
                  />
                </>
              )}
            </>
          ) : (
            <>
              {/* Pi Coding Agent Maintenance Tab */}
              {!piOverview.exists ? (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
                  Pi agent directory not found at{" "}
                  <code className="font-mono">
                    {piOverview.dataDir || "~/.pi/agent"}
                  </code>
                  .
                </div>
              ) : (
                <>
                  {piRunningCount > 0 && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                          <div>
                            <div className="font-semibold">
                              Pi agent is currently running ({piRunningCount}{" "}
                              process{piRunningCount > 1 ? "es" : ""})
                            </div>
                            <p className="mt-0.5 text-xs leading-relaxed text-amber-800/85 dark:text-amber-200/80">
                              Clearing empty project directories, debug logs,
                              and old backups does not touch active{" "}
                              <code className="font-mono">.jsonl</code>{" "}
                              sessions.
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
                          onChange={(e) =>
                            setForceWhileRunning(e.target.checked)
                          }
                          className="accent-amber-500"
                        />
                        Allow backup restore while Pi is running (not
                        recommended)
                      </label>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                    <span className="inline-flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span>
                        <code className="font-mono">auth.json</code>,{" "}
                        <code className="font-mono">settings.json</code>,{" "}
                        <code className="font-mono">extensions/</code>,{" "}
                        <code className="font-mono">skills/</code>,{" "}
                        <code className="font-mono">bin/</code>, and{" "}
                        <code className="font-mono">git/</code> (
                        {formatBytes(piOverview.packagesAndBinBytes)}) are
                        always protected.
                      </span>
                    </span>
                    {piOverview.activeSessionIds.length > 0 && (
                      <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
                        {piOverview.activeSessionIds.length} live
                      </span>
                    )}
                  </div>

                  {/* 1. Remove empty encoded project directories */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-pink-100 text-pink-700 dark:bg-pink-500/15 dark:text-pink-400">
                          <FolderX className="h-3.5 w-3.5" />
                        </span>
                        Clean Empty Project Session Folders
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Found{" "}
                        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {piOverview.emptyProjectDirCount.toLocaleString()}
                        </span>{" "}
                        empty{" "}
                        <code className="font-mono">
                          sessions/--&lt;cwd&gt;--/
                        </code>{" "}
                        folder{piOverview.emptyProjectDirCount === 1 ? "" : "s"}{" "}
                        with no <code className="font-mono">.jsonl</code>{" "}
                        sessions.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        piOverview.emptyProjectDirCount === 0 || isBusy
                      }
                      onClick={() => onRunAction("pi_purge_empty_dirs", false)}
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-pink-300 bg-pink-50 px-3 text-xs font-semibold text-pink-800 transition hover:bg-pink-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-pink-500/40 dark:bg-pink-500/15 dark:text-pink-200 dark:hover:bg-pink-500/25"
                    >
                      {busyAction === "pi_purge_empty_dirs" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Clean Folders
                    </button>
                  </div>

                  {/* 2. Clear pi-debug.log */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                          <FileText className="h-3.5 w-3.5" />
                        </span>
                        Clear Pi Debug Log (
                        <code className="font-mono">pi-debug.log</code>)
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        Current debug log footprint:{" "}
                        <span className="font-mono font-medium tabular-nums text-zinc-900 dark:text-zinc-200">
                          {formatBytes(piOverview.debugLogBytes)}
                        </span>
                        . Safe to clear at any time.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={piOverview.debugLogBytes === 0 || isBusy}
                      onClick={() => onRunAction("pi_purge_debug_log", false)}
                      className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    >
                      {busyAction === "pi_purge_debug_log" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Clear Log
                    </button>
                  </div>

                  <BackupsSection
                    backups={piOverview.backups}
                    agent="pi"
                    isBusy={isBusy}
                    backupsBusy={backupsBusy}
                    restoreBusy={restoreBusy}
                    restoreBlocked={piRestoreBlocked}
                    onDeleteBackups={onDeleteBackups}
                    onRestoreBackup={handleRestore}
                  />
                </>
              )}
            </>
          )}
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-between border-t border-zinc-200 px-5 py-3 dark:border-zinc-800">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Snapshots in <code className="font-mono">.trajprune-backups/</code>{" "}
            can be restored in one click.
          </span>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="h-8.5 rounded-lg border border-zinc-300 bg-white px-4 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
