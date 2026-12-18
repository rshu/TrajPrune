import { useMemo, useState } from "react";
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

  if (!open) return null;

  const blockedByProcess = runningProcesses.length > 0 && !forceWhileRunning;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-2 text-rose-400">
            <Trash2 className="h-4 w-4" />
            <h3 className="text-sm font-semibold text-zinc-100">
              Confirm Session Removal
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4 text-xs">
          {/* Running OpenCode warning */}
          {runningProcesses.length > 0 && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-amber-200">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <div>
                    <div className="font-semibold">
                      OpenCode is currently running ({runningProcesses.length}{" "}
                      process{runningProcesses.length > 1 ? "es" : ""})
                    </div>
                    <p className="mt-0.5 text-amber-200/80">
                      Close OpenCode before deleting or vacuuming{" "}
                      <code className="font-mono">opencode.db</code> to avoid
                      SQLite lock conflicts.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onRecheckProcesses}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/20 px-2 py-1 text-[11px] font-medium hover:bg-amber-500/30"
                >
                  <RefreshCw className="h-3 w-3" />
                  Re-check
                </button>
              </div>
              <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[11px] text-amber-100">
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
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5">
            <div className="flex items-baseline justify-between">
              <span className="text-zinc-400">Total sessions to remove</span>
              <span className="font-mono text-base font-semibold text-zinc-100">
                {plan.totalCount}{" "}
                <span className="text-xs font-normal text-zinc-400">
                  (~{formatBytes(plan.totalBytes)})
                </span>
              </span>
            </div>

            <div className="mt-2.5 space-y-1.5 border-t border-zinc-800/80 pt-2.5 font-mono text-[11px]">
              {(["json-v1", "sqlite-v1", "sqlite-v2"] as StorageSource[]).map(
                (src) => {
                  const row = plan.bySource[src];
                  if (row.count === 0) return null;
                  return (
                    <div
                      key={src}
                      className="flex items-center justify-between text-zinc-300"
                    >
                      <span>{sourceLabel(src)}</span>
                      <span>
                        {row.count} session{row.count > 1 ? "s" : ""} ·{" "}
                        {formatBytes(row.bytes)}
                      </span>
                    </div>
                  );
                }
              )}
              {plan.totalEvents > 0 && (
                <div className="flex items-center justify-between text-amber-300/90">
                  <span>Associated 2.x event rows</span>
                  <span>{plan.totalEvents.toLocaleString()} rows</span>
                </div>
              )}
            </div>
          </div>

          {/* Options */}
          <div className="space-y-2.5">
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={includeChildren}
                onChange={(e) => setIncludeChildren(e.target.checked)}
                className="mt-0.5 accent-amber-500"
              />
              <div>
                <div className="font-medium text-zinc-200">
                  Include child subagent sessions
                  {plan.extraChildCount > 0 && (
                    <span className="ml-1.5 rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                      +{plan.extraChildCount} additional
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-zinc-500">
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
                className="mt-0.5 accent-emerald-500"
              />
              <div>
                <div className="inline-flex items-center gap-1 font-medium text-zinc-200">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  Create automatic safety backup first
                </div>
                <div className="text-[11px] text-zinc-500">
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
                  className="mt-0.5 accent-amber-500"
                />
                <div>
                  <div className="font-medium text-zinc-200">
                    Run SQLite WAL checkpoint &amp; VACUUM afterward
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    Actually shrinks <code className="font-mono">opencode.db</code>{" "}
                    on disk immediately after deleting rows.
                  </div>
                </div>
              </label>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-zinc-800 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-zinc-700 bg-zinc-800 px-3.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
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
            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
            Delete {plan.totalCount} session{plan.totalCount === 1 ? "" : "s"}
          </button>
        </div>
      </div>
    </div>
  );
}
