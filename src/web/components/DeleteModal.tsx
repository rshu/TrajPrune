import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Clock,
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
import {
  formatBytes,
  formatRelativeTime,
  sourceLabel,
} from "../utils/format.js";
import { HelpTip } from "./UiPrimitives.js";

interface Props {
  open: boolean;
  initialMode?: DeleteMode;
  allSessions: SessionSummary[];
  selectedKeys: Set<string>;
  visibleSelectedKeys?: Set<string>;
  opencodeRunningProcesses: RunningProcessInfo[];
  codexRunningProcesses: RunningProcessInfo[];
  deepseekRunningProcesses: RunningProcessInfo[];
  cursorRunningProcesses: RunningProcessInfo[];
  antigravityRunningProcesses: RunningProcessInfo[];
  piRunningProcesses: RunningProcessInfo[];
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
    keysOverride?: string[];
  }) => void;
  onClose: () => void;
}

export function DeleteModal({
  open,
  initialMode = "delete",
  allSessions,
  selectedKeys,
  visibleSelectedKeys,
  opencodeRunningProcesses,
  codexRunningProcesses,
  deepseekRunningProcesses,
  cursorRunningProcesses,
  antigravityRunningProcesses,
  piRunningProcesses,
  busy,
  onRecheckProcesses,
  onConfirm,
  onClose,
}: Props) {
  const [mode, setMode] = useState<DeleteMode>("delete");
  const [scope, setScope] = useState<"all" | "visible">("all");
  const [includeChildren, setIncludeChildren] = useState(true);
  const [createBackup, setCreateBackup] = useState(true);
  const [vacuumAfter, setVacuumAfter] = useState(true);
  const [cleanHistoryJsonl, setCleanHistoryJsonl] = useState(true);
  const [cleanVisualizations, setCleanVisualizations] = useState(true);
  const [forceWhileRunning, setForceWhileRunning] = useState(false);
  const [largeConfirmChecked, setLargeConfirmChecked] = useState(false);

  const { visibleSelectionArray, hiddenSelectedCount, hasHiddenSelection } =
    useMemo(() => {
      if (!visibleSelectedKeys) {
        return {
          visibleSelectionArray: Array.from(selectedKeys),
          hiddenSelectedCount: 0,
          hasHiddenSelection: false,
        };
      }
      const vis: string[] = [];
      for (const k of selectedKeys) {
        if (visibleSelectedKeys.has(k)) vis.push(k);
      }
      const hidden = Math.max(0, selectedKeys.size - vis.length);
      return {
        visibleSelectionArray: vis,
        hiddenSelectedCount: hidden,
        hasHiddenSelection: hidden > 0 && vis.length > 0,
      };
    }, [selectedKeys, visibleSelectedKeys]);

  const effectiveSelectedKeys = useMemo(() => {
    if (scope === "visible" && hasHiddenSelection) {
      return new Set(visibleSelectionArray);
    }
    return selectedKeys;
  }, [scope, hasHiddenSelection, visibleSelectionArray, selectedKeys]);

  const plan = useMemo(() => {
    const byKey = new Map(allSessions.map((s) => [s.key, s]));
    const baseKeys = Array.from(effectiveSelectedKeys);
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
      "pi-jsonl": { count: 0, bytes: 0 },
    };
    let totalBytes = 0;
    let totalEvents = 0;
    let claudeBloatBytes = 0;
    let claudeSubagentFiles = 0;
    let claudeToolResultFiles = 0;
    let codexMediaBytes = 0;
    const activeClaudeSessions: SessionSummary[] = [];
    const activeAntigravitySessions: SessionSummary[] = [];
    const activePiSessions: SessionSummary[] = [];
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
      if (s.source === "sqlite-v2") {
        totalEvents += s.eventCount;
      }
      if (s.agent === "claude-code") {
        claudeBloatBytes += s.bloatBytes ?? 0;
        claudeSubagentFiles += s.subagentFileCount ?? 0;
        claudeToolResultFiles += s.toolResultFileCount ?? 0;
        if (s.isActive) activeClaudeSessions.push(s);
      } else if (s.agent === "codex") {
        codexMediaBytes += s.bytes.visualizations ?? 0;
      } else if (s.agent === "antigravity" && s.isActive) {
        activeAntigravitySessions.push(s);
      } else if (s.agent === "pi" && s.isActive) {
        activePiSessions.push(s);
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
    const hasPi = bySource["pi-jsonl"].count > 0;
    const canPruneBloatOnly =
      hasClaude &&
      !hasOpencode &&
      !hasCodex &&
      !hasDsh &&
      !hasCursor &&
      !hasAntigravity &&
      !hasPi &&
      claudeBloatBytes > 0;

    const affectedProjects = groupSessionsByProject(expandedSessions).sort(
      (a, b) => b.totalBytes - a.totalBytes
    );

    const cutoff24h = Date.now() - 24 * 60 * 60 * 1000;
    const recent24hCount = expandedSessions.filter(
      (s) => s.timeUpdated >= cutoff24h
    ).length;

    const sampleSessions = [...expandedSessions]
      .sort((a, b) => b.bytes.total - a.bytes.total || b.timeUpdated - a.timeUpdated)
      .slice(0, 3);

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
      hasPi,
      codexMediaBytes,
      canPruneBloatOnly,
      claudeBloatBytes,
      claudeSubagentFiles,
      claudeToolResultFiles,
      activeClaudeSessions,
      activeAntigravitySessions,
      activePiSessions,
      affectedProjects,
      recent24hCount,
      sampleSessions,
    };
  }, [
    allSessions,
    effectiveSelectedKeys,
    includeChildren,
    mode,
    cleanVisualizations,
  ]);

  useEffect(() => {
    if (!open) {
      setMode("delete");
      setScope("all");
      setForceWhileRunning(false);
      setLargeConfirmChecked(false);
    } else {
      setMode(
        initialMode === "prune_bloat" && plan.canPruneBloatOnly
          ? "prune_bloat"
          : "delete"
      );
      setScope("all");
      setForceWhileRunning(false);
      setLargeConfirmChecked(false);
    }
  }, [open, initialMode, plan.canPruneBloatOnly]);

  useEffect(() => {
    setLargeConfirmChecked(false);
  }, [scope, mode]);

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
  const piProcessRisk = plan.hasPi && piRunningProcesses.length > 0;
  const activePiRisk = plan.activePiSessions.length > 0;
  const blockedByProcess =
    (opencodeProcessRisk ||
      activeClaudeRisk ||
      codexProcessRisk ||
      deepseekProcessRisk ||
      cursorProcessRisk ||
      antigravityProcessRisk ||
      activeAntigravityRisk ||
      piProcessRisk ||
      activePiRisk) &&
    !forceWhileRunning;

  const isPruneMode = mode === "prune_bloat";
  const requiresLargeConfirm =
    !isPruneMode &&
    (plan.totalCount >= 25 || plan.totalBytes >= 500 * 1024 * 1024);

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
      <div className="animate-occ-modal flex max-h-[88vh] w-full max-w-lg flex-col rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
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

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-[13px]">
          {hasHiddenSelection && (
            <div className="rounded-xl border border-amber-300/90 bg-amber-50/90 p-3 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
              <div className="font-semibold">
                Selection includes {hiddenSelectedCount.toLocaleString()} session
                {hiddenSelectedCount === 1 ? "" : "s"} outside your current view
              </div>
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setScope("all")}
                  className={`rounded-lg border px-2.5 py-1.5 text-left font-medium transition ${
                    scope === "all"
                      ? "border-amber-500 bg-white text-zinc-900 shadow-2xs dark:border-amber-400 dark:bg-zinc-900 dark:text-zinc-100"
                      : "border-amber-300/70 bg-amber-100/50 text-amber-900 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-transparent dark:text-amber-200"
                  }`}
                >
                  All selected ({selectedKeys.size.toLocaleString()})
                </button>
                <button
                  type="button"
                  onClick={() => setScope("visible")}
                  className={`rounded-lg border px-2.5 py-1.5 text-left font-medium transition ${
                    scope === "visible"
                      ? "border-amber-500 bg-white text-zinc-900 shadow-2xs dark:border-amber-400 dark:bg-zinc-900 dark:text-zinc-100"
                      : "border-amber-300/70 bg-amber-100/50 text-amber-900 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-transparent dark:text-amber-200"
                  }`}
                >
                  Visible view only ({visibleSelectionArray.length.toLocaleString()})
                </button>
              </div>
            </div>
          )}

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
                  <HelpTip
                    label="About Claude bloat pruning"
                    align="right"
                    text="Deletes bulky subagents/, tool-results/, and workflows/ attachments while preserving your main .jsonl conversation history and custom titles."
                  />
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
            activeAntigravityRisk ||
            piProcessRisk ||
            activePiRisk) && (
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
                    {(piProcessRisk || activePiRisk) && (
                      <div>
                        <div className="font-semibold">
                          {activePiRisk
                            ? `${plan.activePiSessions.length} selected Pi session${
                                plan.activePiSessions.length > 1
                                  ? "s are"
                                  : " is"
                              } currently active`
                            : `Pi agent is running (${piRunningProcesses.length} process${
                                piRunningProcesses.length > 1 ? "es" : ""
                              })`}
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-amber-800/85 dark:text-amber-200/80">
                          Close <code className="font-mono">pi</code> before
                          removing session{" "}
                          <code className="font-mono">.jsonl</code> files to
                          avoid interrupting an active session.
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
                  "pi-jsonl",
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

            {plan.sampleSessions.length > 0 && (
              <div className="mt-2.5 border-t border-zinc-200 pt-2.5 dark:border-zinc-800/80">
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  <span>
                    {plan.totalCount <= 3
                      ? "Sessions included"
                      : "Largest sessions included"}
                  </span>
                  {plan.totalCount > 3 && (
                    <span className="font-mono text-[10.5px]">
                      +{(plan.totalCount - 3).toLocaleString()} more
                    </span>
                  )}
                </div>
                <div className="space-y-1">
                  {plan.sampleSessions.map((s) => (
                    <div
                      key={s.key}
                      className="flex items-center justify-between gap-2 text-[11.5px]"
                    >
                      <span
                        className="truncate text-zinc-700 dark:text-zinc-300"
                        title={s.title || s.id}
                      >
                        {s.title || s.id}
                      </span>
                      <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-zinc-500">
                        {formatBytes(s.bytes.total)} ·{" "}
                        {formatRelativeTime(s.timeUpdated)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {plan.recent24hCount > 0 && !isPruneMode && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-300/80 bg-amber-50/80 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-200">
              <Clock className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                <strong className="font-semibold tabular-nums">
                  {plan.recent24hCount.toLocaleString()}
                </strong>{" "}
                selected session{plan.recent24hCount === 1 ? " was" : "s were"}{" "}
                updated in the last 24 hours.
              </span>
            </div>
          )}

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
                  <div className="inline-flex items-center gap-1.5 font-medium text-zinc-800 dark:text-zinc-200">
                    Run SQLite WAL checkpoint &amp; VACUUM afterward
                    <HelpTip
                      label="What SQLite VACUUM does"
                      text="SQLite marks deleted rows as reusable slack instead of shrinking the file. VACUUM rewrites the database cleanly so OS disk space is reclaimed right away."
                    />
                  </div>
                  <div className="mt-0.5 text-xs text-zinc-500">
                    Reclaims deleted SQLite space on disk immediately.
                  </div>
                </div>
              </label>
            )}

            {(plan.hasDsh || plan.hasCursor || plan.hasAntigravity || plan.hasPi) &&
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
                {plan.hasPi && (
                  <div>
                    Pi protected:{" "}
                    <code className="font-mono">auth.json</code>,{" "}
                    <code className="font-mono">settings.json</code>,{" "}
                    <code className="font-mono">extensions/</code>,{" "}
                    <code className="font-mono">bin/</code>,{" "}
                    <code className="font-mono">git/</code>.
                  </div>
                )}
              </div>
            )}
            {requiresLargeConfirm && (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50/90 px-3 py-2.5 text-xs text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
                <input
                  type="checkbox"
                  checked={largeConfirmChecked}
                  onChange={(e) => setLargeConfirmChecked(e.target.checked)}
                  className="mt-0.5 accent-rose-600"
                />
                <span className="leading-relaxed">
                  <strong>Large cleanup confirmation:</strong> I understand this
                  will remove{" "}
                  <span className="font-mono font-semibold tabular-nums">
                    {plan.totalCount.toLocaleString()}
                  </span>{" "}
                  sessions (~
                  <span className="font-mono font-semibold tabular-nums">
                    {formatBytes(plan.totalBytes)}
                  </span>
                  ){createBackup ? " (safety backup enabled)." : " without a backup."}
                </span>
              </label>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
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
            disabled={
              busy ||
              blockedByProcess ||
              plan.totalCount === 0 ||
              (requiresLargeConfirm && !largeConfirmChecked)
            }
            onClick={() =>
              onConfirm({
                mode,
                includeChildren,
                createBackup,
                vacuumAfter,
                cleanHistoryJsonl,
                cleanVisualizations,
                forceWhileRunning,
                keysOverride:
                  scope === "visible" && hasHiddenSelection
                    ? visibleSelectionArray
                    : undefined,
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
