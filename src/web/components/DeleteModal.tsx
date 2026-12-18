import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import type {
  RunningProcessInfo,
  SessionSummary,
  StorageSource,
} from "../../shared/types.js";
import { formatBytes, sourceLabel } from "../utils/format.js";

interface Props {
  open: boolean;
  allSessions: SessionSummary[];
  selectedKeys: Set<string>;
  runningProcesses: RunningProcessInfo[];
  busy: boolean;
  onRecheckProcesses: () => void;
  onConfirm: (opts: {
    includeChildren: boolean;
    createBackup: boolean;
    vacuumAfter: boolean;
    forceWhileRunning: boolean;
  }) => void;
  onClose: () => void;
}

export function DeleteModal({
  open,
  allSessions,
  selectedKeys,
  runningProcesses,
  busy,
  onRecheckProcesses,
  onConfirm,
  onClose,
}: Props) {
  const [includeChildren, setIncludeChildren] = useState(true);
  const [createBackup, setCreateBackup] = useState(true);
  const [vacuumAfter, setVacuumAfter] = useState(true);
  const [forceWhileRunning, setForceWhileRunning] = useState(false);

  const plan = useMemo(() => {
    const byKey = new Map(allSessions.map((s) => [s.key, s]));
    const baseKeys = Array.from(selectedKeys);
    const expanded = new Set<string>(baseKeys);

    if (includeChildren) {
      const q = [...baseKeys];
      while (q.length > 0) {
        const k = q.pop()!;
        const node = byKey.get(k);
        if (!node) continue;
        for (const ck of node.childKeys) {
          if (!expanded.has(ck)) {
            expanded.add(ck);
            q.push(ck);
          }
        }
      }
    }

    const extraChildCount = expanded.size - baseKeys.length;
    const bySource: Record<StorageSource, { count: number; bytes: number }> = {
      "json-v1": { count: 0, bytes: 0 },
      "sqlite-v1": { count: 0, bytes: 0 },
      "sqlite-v2": { count: 0, bytes: 0 },
    };
    let totalBytes = 0;
    let totalEvents = 0;

    for (const k of expanded) {
      const s = byKey.get(k);
      if (!s) continue;
      bySource[s.source].count += 1;
      bySource[s.source].bytes += s.bytes.total;
      totalBytes += s.bytes.total;
      totalEvents += s.eventCount;
    }

    const hasSqlite =
      bySource["sqlite-v1"].count > 0 || bySource["sqlite-v2"].count > 0;

    return {
      totalCount: expanded.size,
      extraChildCount,
      bySource,
      totalBytes,
      totalEvents,
      hasSqlite,
    };
  }, [allSessions, selectedKeys, includeChildren]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  const blockedByProcess = runningProcesses.length > 0 && !forceWhileRunning;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="animate-occ-fade fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs dark:bg-black/70"
    >
      <div className="animate-occ-modal w-full max-w-lg rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-100 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400">
              <Trash2 className="h-4 w-4" />
            </span>
            <h3
              id="delete-modal-title"
              className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50"
            >
              Confirm Session Removal
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4 text-[13px]">
          {/* Running OpenCode warning */}
          {runningProcesses.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div>
                    <div className="font-semibold">
                      OpenCode is currently running ({runningProcesses.length}{" "}
                      process{runningProcesses.length > 1 ? "es" : ""})
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-amber-800/85 dark:text-amber-200/80">
                      Close OpenCode before deleting or vacuuming{" "}
                      <code className="font-mono">opencode.db</code> to avoid
                      SQLite lock conflicts.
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
                Proceed anyway (not recommended while OpenCode is writing)
              </label>
            </div>
          )}

          {/* Breakdown per storage backend */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/70">
            <div className="flex items-baseline justify-between">
              <span className="text-zinc-600 dark:text-zinc-400">
                Total sessions to remove
              </span>
              <span className="font-mono text-base font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
                {plan.totalCount.toLocaleString()}{" "}
                <span className="text-xs font-normal text-zinc-500 dark:text-zinc-400">
                  (~{formatBytes(plan.totalBytes)})
                </span>
              </span>
            </div>

            <div className="mt-2.5 space-y-1.5 border-t border-zinc-200 pt-2.5 font-mono text-xs tabular-nums dark:border-zinc-800/80">
              {(["json-v1", "sqlite-v1", "sqlite-v2"] as StorageSource[]).map(
                (src) => {
                  const row = plan.bySource[src];
                  if (row.count === 0) return null;
                  return (
                    <div
                      key={src}
                      className="flex items-center justify-between text-zinc-700 dark:text-zinc-300"
                    >
                      <span>{sourceLabel(src)}</span>
                      <span>
                        {row.count.toLocaleString()} session
                        {row.count > 1 ? "s" : ""} · {formatBytes(row.bytes)}
                      </span>
                    </div>
                  );
                }
              )}
              {plan.totalEvents > 0 && (
                <div className="flex items-center justify-between text-amber-700 dark:text-amber-300/90">
                  <span>Associated 2.x event rows</span>
                  <span>{plan.totalEvents.toLocaleString()} rows</span>
                </div>
              )}
            </div>
          </div>

          {/* Options */}
          <div className="space-y-3">
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={includeChildren}
                onChange={(e) => setIncludeChildren(e.target.checked)}
                className="mt-1 accent-amber-500"
              />
              <div>
                <div className="font-medium text-zinc-800 dark:text-zinc-200">
                  Include child subagent sessions
                  {plan.extraChildCount > 0 && (
                    <span className="ml-1.5 rounded-md bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-amber-800 dark:bg-zinc-800 dark:text-amber-300">
                      +{plan.extraChildCount.toLocaleString()} additional
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-xs text-zinc-500">
                  Automatically cleans up descendant subagent sessions spawned
                  under selected parents.
                </div>
              </div>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={createBackup}
                onChange={(e) => setCreateBackup(e.target.checked)}
                className="mt-1 accent-emerald-500"
              />
              <div>
                <div className="inline-flex items-center gap-1.5 font-medium text-zinc-800 dark:text-zinc-200">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  Create automatic safety backup first
                </div>
                <div className="mt-0.5 text-xs text-zinc-500">
                  Snapshots <code className="font-mono">opencode.db</code> and
                  removed JSON files into{" "}
                  <code className="font-mono">.opencode-cleaner-backups/</code>.
                </div>
              </div>
            </label>

            {plan.hasSqlite && (
              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={vacuumAfter}
                  onChange={(e) => setVacuumAfter(e.target.checked)}
                  className="mt-1 accent-amber-500"
                />
                <div>
                  <div className="font-medium text-zinc-800 dark:text-zinc-200">
                    Run SQLite WAL checkpoint &amp; VACUUM afterward
                  </div>
                  <div className="mt-0.5 text-xs text-zinc-500">
                    Shrinks <code className="font-mono">opencode.db</code> on
                    disk immediately after deleting rows.
                  </div>
                </div>
              </label>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="h-9 rounded-lg border border-zinc-300 bg-white px-4 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-100 active:scale-[0.98] dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || blockedByProcess || plan.totalCount === 0}
            onClick={() =>
              onConfirm({
                includeChildren,
                createBackup,
                vacuumAfter,
                forceWhileRunning,
              })
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-[13px] font-semibold tabular-nums text-white shadow-xs transition hover:bg-rose-500 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-zinc-200 disabled:text-zinc-400 disabled:shadow-none dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
            Delete {plan.totalCount.toLocaleString()} session
            {plan.totalCount === 1 ? "" : "s"}
          </button>
        </div>
      </div>
    </div>
  );
}
