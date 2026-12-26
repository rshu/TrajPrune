import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Folder,
  Loader2,
  RefreshCw,
  Scissors,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { groupSessionsByProject } from "../../shared/projects.js";
import type {
  DeleteMode,
  RunningProcessInfo,
  SessionSummary,
  StorageSource,
} from "../../shared/types.js";
import { formatBytes, sourceLabel } from "../utils/format.js";

interface Props {
  open: boolean;
  initialMode?: DeleteMode;
  allSessions: SessionSummary[];
  selectedKeys: Set<string>;
  opencodeRunningProcesses: RunningProcessInfo[];
  codexRunningProcesses: RunningProcessInfo[];
  deepseekRunningProcesses: RunningProcessInfo[];
  cursorRunningProcesses: RunningProcessInfo[];
  antigravityRunningProcesses: RunningProcessInfo[];
  busy: boolean;
  onRecheckProcesses: () => void;
  onConfirm: (opts: {
    mode: DeleteMode;
    includeChildren: boolean;
    createBackup: boolean;
    vacuumAfter: boolean;
    cleanHistoryJsonl: boolean;
    cleanVisualizations: boolean;
    forceWhileRunning: boolean;
  }) => void;
  onClose: () => void;
}

export function DeleteModal({
  open,
  initialMode = "delete",
  allSessions,
  selectedKeys,
  opencodeRunningProcesses,
  codexRunningProcesses,
  deepseekRunningProcesses,
  cursorRunningProcesses,
  antigravityRunningProcesses,
  busy,
  onRecheckProcesses,
  onConfirm,
  onClose,
}: Props) {
  const [mode, setMode] = useState<DeleteMode>("delete");
  const [includeChildren, setIncludeChildren] = useState(true);
  const [createBackup, setCreateBackup] = useState(true);
  const [vacuumAfter, setVacuumAfter] = useState(true);
  const [cleanHistoryJsonl, setCleanHistoryJsonl] = useState(true);
  const [cleanVisualizations, setCleanVisualizations] = useState(true);
  const [forceWhileRunning, setForceWhileRunning] = useState(false);

  const plan = useMemo(() => {
    const byKey = new Map(allSessions.map((s) => [s.key, s]));
    const baseKeys = Array.from(selectedKeys);
    const expanded = new Set<string>(baseKeys);

    if (includeChildren && mode === "delete") {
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
      "claude-jsonl": { count: 0, bytes: 0 },
      "codex-sqlite": { count: 0, bytes: 0 },
      "codex-jsonl": { count: 0, bytes: 0 },
      "dsh-jsonl": { count: 0, bytes: 0 },
      "cursor-grok": { count: 0, bytes: 0 },
      "cursor-vscdb": { count: 0, bytes: 0 },
      "cursor-cli": { count: 0, bytes: 0 },
      "antigravity-db": { count: 0, bytes: 0 },
    };
    let totalBytes = 0;
    let totalEvents = 0;
    let claudeBloatBytes = 0;
    let claudeSubagentFiles = 0;
    let claudeToolResultFiles = 0;
    let codexMediaBytes = 0;
    const activeClaudeSessions: SessionSummary[] = [];
    const activeAntigravitySessions: SessionSummary[] = [];
    const expandedSessions: SessionSummary[] = [];

    for (const k of expanded) {
      const s = byKey.get(k);
      if (!s) continue;
      expandedSessions.push(s);
      const excludedMedia =
        s.agent === "codex" && !cleanVisualizations
          ? s.bytes.visualizations ?? 0
          : 0;
      const effectiveRowBytes = Math.max(0, s.bytes.total - excludedMedia);
      bySource[s.source].count += 1;
      bySource[s.source].bytes += effectiveRowBytes;
      totalBytes += effectiveRowBytes;
      totalEvents += s.eventCount;
      if (s.agent === "claude-code") {
        claudeBloatBytes += s.bloatBytes ?? 0;
        claudeSubagentFiles += s.subagentFileCount ?? 0;
        claudeToolResultFiles += s.toolResultFileCount ?? 0;
        if (s.isActive) activeClaudeSessions.push(s);
      } else if (s.agent === "codex") {
        codexMediaBytes += s.bytes.visualizations ?? 0;
      } else if (s.agent === "antigravity" && s.isActive) {
        activeAntigravitySessions.push(s);
      }
    }

    const hasOpencodeSqlite =
      bySource["sqlite-v1"].count > 0 || bySource["sqlite-v2"].count > 0;
    const hasOpencode = hasOpencodeSqlite || bySource["json-v1"].count > 0;
    const hasClaude = bySource["claude-jsonl"].count > 0;
    const hasCodexSqlite = bySource["codex-sqlite"].count > 0;
    const hasCodex = hasCodexSqlite || bySource["codex-jsonl"].count > 0;
    const hasDsh = bySource["dsh-jsonl"].count > 0;
    const hasCursorVscdb = bySource["cursor-vscdb"].count > 0;
    const hasCursor =
      bySource["cursor-grok"].count > 0 ||
      hasCursorVscdb ||
      bySource["cursor-cli"].count > 0;
    const hasAntigravity = bySource["antigravity-db"].count > 0;
    const canPruneBloatOnly =
      hasClaude &&
      !hasOpencode &&
      !hasCodex &&
      !hasDsh &&
      !hasCursor &&
      !hasAntigravity &&
      claudeBloatBytes > 0;

    const affectedProjects = groupSessionsByProject(expandedSessions).sort(
      (a, b) => b.totalBytes - a.totalBytes
    );

    return {
      totalCount: expanded.size,
      extraChildCount,
      bySource,
      totalBytes,
      totalEvents,
      hasOpencodeSqlite,
      hasOpencode,
      hasClaude,
      hasCodexSqlite,
      hasCodex,
      hasDsh,
      hasCursorVscdb,
      hasCursor,
      hasAntigravity,
      codexMediaBytes,
      canPruneBloatOnly,
      claudeBloatBytes,
      claudeSubagentFiles,
      claudeToolResultFiles,
      activeClaudeSessions,
      activeAntigravitySessions,
      affectedProjects,
    };
  }, [allSessions, selectedKeys, includeChildren, mode, cleanVisualizations]);

  useEffect(() => {
    if (!open) {
      setMode("delete");
      setForceWhileRunning(false);
    } else {
      setMode(
        initialMode === "prune_bloat" && plan.canPruneBloatOnly
          ? "prune_bloat"
          : "delete"
      );
      setForceWhileRunning(false);
    }
  }, [open, initialMode, plan.canPruneBloatOnly]);

  useEffect(() => {
    if (!plan.canPruneBloatOnly && mode === "prune_bloat") {
      setMode("delete");
    }
  }, [plan.canPruneBloatOnly, mode]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  const opencodeProcessRisk =
    plan.hasOpencode && opencodeRunningProcesses.length > 0;
  const activeClaudeRisk = plan.activeClaudeSessions.length > 0;
  const codexProcessRisk =
    plan.hasCodexSqlite && codexRunningProcesses.length > 0;
  const deepseekProcessRisk =
    plan.hasDsh && deepseekRunningProcesses.length > 0;
  const cursorProcessRisk =
    plan.hasCursor && cursorRunningProcesses.length > 0;
  const antigravityProcessRisk =
    plan.hasAntigravity && antigravityRunningProcesses.length > 0;
  const activeAntigravityRisk = plan.activeAntigravitySessions.length > 0;
  const blockedByProcess =
    (opencodeProcessRisk ||
      activeClaudeRisk ||
      codexProcessRisk ||
      deepseekProcessRisk ||
      cursorProcessRisk ||
      antigravityProcessRisk ||
      activeAntigravityRisk) &&
    !forceWhileRunning;

  const isPruneMode = mode === "prune_bloat";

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
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                isPruneMode
                  ? "bg-orange-100 text-orange-600 dark:bg-orange-500/15 dark:text-orange-400"
                  : "bg-rose-100 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400"
              }`}
            >
              {isPruneMode ? (
                <Scissors className="h-4 w-4" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
            </span>
            <h3
              id="delete-modal-title"
              className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50"
            >
              {isPruneMode
                ? "Prune Claude Code Bloat"
                : "Confirm Session Cleanup"}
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
          {plan.affectedProjects.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-zinc-200/90 bg-zinc-50/80 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950/60">
              <span className="inline-flex items-center gap-1 font-medium text-zinc-600 dark:text-zinc-400">
                <Folder className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                {plan.affectedProjects.length === 1
                  ? "Project:"
                  : `${plan.affectedProjects.length} projects:`}
              </span>
              {plan.affectedProjects.slice(0, 4).map((p) => (
                <span
                  key={p.key}
                  title={p.path ?? p.label}
                  className="rounded-md border border-zinc-200 bg-white px-2 py-0.5 font-mono text-[11px] text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  {p.label}{" "}
                  <span className="text-zinc-400">({p.sessionCount})</span>
                </span>
              ))}
              {plan.affectedProjects.length > 4 && (
                <span className="font-mono text-[11px] text-zinc-500">
                  +{plan.affectedProjects.length - 4} more
                </span>
              )}
            </div>
          )}

          {/* Claude Code Cleanup Mode Switcher */}
          {plan.canPruneBloatOnly && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode("delete")}
                className={`flex flex-col items-start rounded-xl border p-3 text-left transition ${
                  mode === "delete"
                    ? "border-rose-400 bg-rose-50/90 ring-2 ring-rose-400/20 dark:border-rose-500/60 dark:bg-rose-500/10"
                    : "border-zinc-200 bg-zinc-50/70 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-950/60 dark:hover:border-zinc-700"
                }`}
              >
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  <Trash2 className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
                  Delete completely
                </span>
                <span className="mt-1 text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
                  Remove transcripts, subagents &amp; companion files (~
                  {formatBytes(plan.totalBytes)})
                </span>
              </button>

              <button
                type="button"
                onClick={() => setMode("prune_bloat")}
                className={`flex flex-col items-start rounded-xl border p-3 text-left transition ${
                  mode === "prune_bloat"
                    ? "border-orange-400 bg-orange-50/90 ring-2 ring-orange-400/20 dark:border-orange-500/60 dark:bg-orange-500/10"
                    : "border-zinc-200 bg-zinc-50/70 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-950/60 dark:hover:border-zinc-700"
                }`}
              >
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  <Scissors className="h-3.5 w-3.5 text-orange-600 dark:text-orange-400" />
                  Prune bloat only
                </span>
                <span className="mt-1 text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
                  Keep main <code className="font-mono">.jsonl</code>; free
                  subagents &amp; tool dumps (~
                  {formatBytes(plan.claudeBloatBytes)})
                </span>
              </button>
            </div>
          )}

          {/* Scoped running process / active session warning */}
          {(opencodeProcessRisk ||
            activeClaudeRisk ||
            codexProcessRisk ||
            deepseekProcessRisk ||
            cursorProcessRisk ||
            antigravityProcessRisk ||
            activeAntigravityRisk) && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="space-y-1.5">
                    {opencodeProcessRisk && (
                      <div>
                        <div className="font-semibold">
                          OpenCode is running ({opencodeRunningProcesses.length}{" "}
                          process{opencodeRunningProcesses.length > 1 ? "es" : ""})
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-amber-800/85 dark:text-amber-200/80">
                          Close OpenCode before modifying{" "}
                          <code className="font-mono">opencode.db</code>.
                        </p>
                      </div>
                    )}
                    {codexProcessRisk && (
                      <div>
                        <div className="font-semibold">
                          Codex is running ({codexRunningProcesses.length}{" "}
                          process{codexRunningProcesses.length > 1 ? "es" : ""})
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-amber-800/85 dark:text-amber-200/80">
                          Close Codex app-server / CLI before modifying{" "}
                          <code className="font-mono">state_*.sqlite</code> to
                          avoid SQLite locks.
                        </p>
                      </div>
                    )}
                    {deepseekProcessRisk && (
                      <div>
                        <div className="font-semibold">
                          DeepSeek Harness is running (
                          {deepseekRunningProcesses.length} process
                          {deepseekRunningProcesses.length > 1 ? "es" : ""})
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-amber-800/85 dark:text-amber-200/80">
                          Close <code className="font-mono">dsh</code> before
                          modifying sessions or{" "}
                          <code className="font-mono">workspace.json</code>.
                        </p>
                      </div>
                    )}
                    {cursorProcessRisk && (
                      <div>
                        <div className="font-semibold">
                          Cursor / Grok Build is running (
                          {cursorRunningProcesses.length} process
                          {cursorRunningProcesses.length > 1 ? "es" : ""})
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-amber-800/85 dark:text-amber-200/80">
                          Close Cursor / Grok Build before modifying{" "}
                          <code className="font-mono">state.vscdb</code> or
                          daemon SQLite files.
                        </p>
                      </div>
                    )}
                    {(antigravityProcessRisk || activeAntigravityRisk) && (
                      <div>
                        <div className="font-semibold">
                          {activeAntigravityRisk
                            ? `${plan.activeAntigravitySessions.length} selected Antigravity conversation${
                                plan.activeAntigravitySessions.length > 1
                                  ? "s are"
                                  : " is"
                              } currently active`
                            : `Antigravity is running (${antigravityRunningProcesses.length} process${
                                antigravityRunningProcesses.length > 1
                                  ? "es"
                                  : ""
                              })`}
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-amber-800/85 dark:text-amber-200/80">
                          Close or pause Antigravity before modifying{" "}
                          <code className="font-mono">
                            conversation_summaries.db
                          </code>{" "}
                          and active trajectories.
                        </p>
                      </div>
                    )}
                    {activeClaudeRisk && (
                      <div>
                        <div className="font-semibold">
                          {plan.activeClaudeSessions.length} selected Claude
                          Code session
                          {plan.activeClaudeSessions.length > 1 ? "s are" : " is"}{" "}
                          live
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-amber-800/85 dark:text-amber-200/80">
                          Active session lock detected for{" "}
                          <code className="font-mono">
                            {plan.activeClaudeSessions
                              .map((s) => s.id.slice(0, 8))
                              .join(", ")}
                          </code>
                          .
                        </p>
                      </div>
                    )}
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
                Proceed anyway (not recommended while an agent is writing)
              </label>
            </div>
          )}

          {/* Breakdown per storage backend */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/70">
            <div className="flex items-baseline justify-between">
              <span className="text-zinc-600 dark:text-zinc-400">
                {isPruneMode
                  ? "Sessions to prune bloat from"
                  : "Total sessions to remove"}
              </span>
              <span className="font-mono text-base font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
                {plan.totalCount.toLocaleString()}{" "}
                <span className="text-xs font-normal text-zinc-500 dark:text-zinc-400">
                  (~
                  {formatBytes(
                    isPruneMode ? plan.claudeBloatBytes : plan.totalBytes
                  )}
                  )
                </span>
              </span>
            </div>

            <div className="mt-2.5 space-y-1.5 border-t border-zinc-200 pt-2.5 font-mono text-xs tabular-nums dark:border-zinc-800/80">
              {(
                [
                  "json-v1",
                  "sqlite-v1",
                  "sqlite-v2",
                  "claude-jsonl",
                  "codex-sqlite",
                  "codex-jsonl",
                  "dsh-jsonl",
                  "cursor-grok",
                  "cursor-vscdb",
                  "cursor-cli",
                  "antigravity-db",
                ] as StorageSource[]
              ).map((src) => {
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
                      {row.count > 1 ? "s" : ""} ·{" "}
                      {formatBytes(
                        isPruneMode && src === "claude-jsonl"
                          ? plan.claudeBloatBytes
                          : row.bytes
                      )}
                    </span>
                  </div>
                );
              })}
              {plan.totalEvents > 0 && !isPruneMode && (
                <div className="flex items-center justify-between text-amber-700 dark:text-amber-300/90">
                  <span>Associated 2.x event rows</span>
                  <span>{plan.totalEvents.toLocaleString()} rows</span>
                </div>
              )}
              {plan.hasClaude && plan.claudeBloatBytes > 0 && (
                <div className="flex items-center justify-between text-orange-700 dark:text-orange-300/90">
                  <span>Claude subagents &amp; tool dumps</span>
                  <span>
                    {plan.claudeSubagentFiles.toLocaleString()} subagents ·{" "}
                    {plan.claudeToolResultFiles.toLocaleString()} dumps
                  </span>
                </div>
              )}
              {plan.hasCodex && plan.codexMediaBytes > 0 && !isPruneMode && (
                <div className="flex items-center justify-between text-indigo-700 dark:text-indigo-300/90">
                  <span>Codex visualizations &amp; images</span>
                  <span>{formatBytes(plan.codexMediaBytes)}</span>
                </div>
              )}
            </div>
          </div>

          {/* Options */}
          <div className="space-y-3">
            {(plan.hasOpencode ||
              plan.hasCodex ||
              plan.hasDsh ||
              plan.hasCursor ||
              plan.hasAntigravity) &&
              !isPruneMode && (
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
                    Automatically cleans up descendant subagents spawned under
                    selected parent sessions.
                  </div>
                </div>
              </label>
            )}

            {plan.hasCodex && plan.codexMediaBytes > 0 && !isPruneMode && (
              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={cleanVisualizations}
                  onChange={(e) => setCleanVisualizations(e.target.checked)}
                  className="mt-1 accent-indigo-500"
                />
                <div>
                  <div className="font-medium text-zinc-800 dark:text-zinc-200">
                    Also remove per-thread{" "}
                    <code className="font-mono text-xs">visualizations/</code>{" "}
                    &amp;{" "}
                    <code className="font-mono text-xs">generated_images/</code>
                  </div>
                  <div className="mt-0.5 text-xs text-zinc-500">
                    Frees an additional{" "}
                    <span className="font-mono tabular-nums">
                      {formatBytes(plan.codexMediaBytes)}
                    </span>{" "}
                    of thread artifacts. <code className="font-mono">memories/</code>{" "}
                    and <code className="font-mono">worktrees/</code> are never
                    touched.
                  </div>
                </div>
              </label>
            )}

            {(plan.hasClaude || plan.hasCodex) && !isPruneMode && (
              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={cleanHistoryJsonl}
                  onChange={(e) => setCleanHistoryJsonl(e.target.checked)}
                  className="mt-1 accent-orange-500"
                />
                <div>
                  <div className="font-medium text-zinc-800 dark:text-zinc-200">
                    Also remove matching entries from{" "}
                    <code className="font-mono text-xs">history.jsonl</code>
                  </div>
                  <div className="mt-0.5 text-xs text-zinc-500">
                    Removes deleted session prompts from global prompt history.
                    Project &amp; user memory folders are always preserved.
                  </div>
                </div>
              </label>
            )}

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
                  Snapshots affected files into{" "}
                  <code className="font-mono">.trajprune-backups/</code>{" "}
                  before removal.
                </div>
              </div>
            </label>

            {(plan.hasOpencodeSqlite ||
              plan.hasCodexSqlite ||
              plan.hasCursorVscdb ||
              plan.hasAntigravity) &&
              !isPruneMode && (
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
                    Reclaims deleted SQLite space on disk immediately.
                  </div>
                </div>
              </label>
            )}

            {(plan.hasDsh || plan.hasCursor || plan.hasAntigravity) &&
              !isPruneMode && (
              <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/70 px-3 py-2 text-[11px] leading-relaxed text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                {plan.hasDsh && (
                  <div>
                    DeepSeek protected:{" "}
                    <code className="font-mono">.credentials.yaml</code>,{" "}
                    <code className="font-mono">skills/</code>,{" "}
                    <code className="font-mono">dsh-runtimes/</code>.
                  </div>
                )}
                {plan.hasCursor && (
                  <div>
                    Cursor / Grok protected:{" "}
                    <code className="font-mono">settings.json</code>,{" "}
                    <code className="font-mono">extensions/</code>,{" "}
                    <code className="font-mono">byok.json</code>, and shared
                    transcripts while another backend copy exists.
                  </div>
                )}
                {plan.hasAntigravity && (
                  <div>
                    Antigravity protected:{" "}
                    <code className="font-mono">builtin/</code>,{" "}
                    <code className="font-mono">mcp/</code>,{" "}
                    <code className="font-mono">plugin_data/</code>,{" "}
                    <code className="font-mono">installation_id</code>.
                  </div>
                )}
              </div>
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
                mode,
                includeChildren,
                createBackup,
                vacuumAfter,
                cleanHistoryJsonl,
                cleanVisualizations,
                forceWhileRunning,
              })
            }
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-[13px] font-semibold tabular-nums text-white shadow-xs transition active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-zinc-200 disabled:text-zinc-400 disabled:shadow-none dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500 ${
              isPruneMode
                ? "bg-orange-600 hover:bg-orange-500"
                : "bg-rose-600 hover:bg-rose-500"
            }`}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : isPruneMode ? (
              <Scissors className="h-3.5 w-3.5" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
            {isPruneMode
              ? `Prune bloat (${formatBytes(plan.claudeBloatBytes)})`
              : `Delete ${plan.totalCount.toLocaleString()} session${
                  plan.totalCount === 1 ? "" : "s"
                }`}
          </button>
        </div>
      </div>
    </div>
  );
}
