import {
  Bot,
  Copy,
  Cpu,
  Database,
  FileText,
  FolderArchive,
  HardDrive,
  History,
  Layers,
  Shield,
  ShieldCheck,
  Terminal,
  Wrench,
} from "lucide-react";
import type {
  AgentId,
  AgentSummaryInfo,
  ClaudeOverview,
  CodexOverview,
  StorageOverview,
  StorageSource,
} from "../../shared/types.js";
import { formatBytes } from "../utils/format.js";

interface Props {
  activeAgent: "all" | AgentId;
  overview: StorageOverview;
  claudeOverview: ClaudeOverview;
  codexOverview: CodexOverview;
  agents: Record<AgentId, AgentSummaryInfo>;
  activeSources: StorageSource[];
  activeRoleFilter: "all" | "root" | "subagents" | "guardian";
  onSelectAgent: (agent: "all" | AgentId) => void;
  onToggleSource: (source: StorageSource) => void;
  onToggleRoleFilter: (role: "all" | "root" | "subagents" | "guardian") => void;
  onOpenMaintenance: (agent?: AgentId) => void;
  onFilterLegacyDuplicates: () => void;
}

export function StorageOverviewCards({
  activeAgent,
  overview,
  claudeOverview,
  codexOverview,
  agents,
  activeSources,
  activeRoleFilter,
  onSelectAgent,
  onToggleSource,
  onToggleRoleFilter,
  onOpenMaintenance,
  onFilterLegacyDuplicates,
}: Props) {
  const j1 = overview.sources["json-v1"];
  const s1 = overview.sources["sqlite-v1"];
  const s2 = overview.sources["sqlite-v2"];

  const isSelected = (src: StorageSource) =>
    activeSources.length === 1 && activeSources[0] === src;

  // OpenCode metrics
  const dbTotalOnDisk = overview.dbFileBytes + overview.dbWalBytes;
  const opencodeDisk =
    dbTotalOnDisk + overview.jsonStorageBytes + overview.logDirBytes;
  const opencodeBackupsBytes = overview.backups.reduce(
    (sum, b) => sum + b.bytes,
    0
  );
  const opencodeReclaim =
    overview.dbFreelistBytes +
    overview.orphanedEvents.bytes +
    overview.logDirBytes;
  const freelistPct =
    dbTotalOnDisk > 0
      ? Math.min(
          100,
          Math.round((overview.dbFreelistBytes / dbTotalOnDisk) * 100)
        )
      : 0;

  // Claude Code metrics
  const claudeBloatBytes =
    claudeOverview.subagentsBytes +
    claudeOverview.toolResultsBytes +
    claudeOverview.workflowsBytes;
  const claudeOrphanBytes =
    claudeOverview.orphanedSessionEnv.bytes +
    claudeOverview.orphanedFileHistory.bytes +
    claudeOverview.auxCacheBytes.total;
  const claudeDisk = agents["claude-code"].totalBytes;
  const claudeBackupsBytes = claudeOverview.backups.reduce(
    (sum, b) => sum + b.bytes,
    0
  );
  const claudeReclaim = claudeBloatBytes + claudeOrphanBytes;
  const claudeBloatPct =
    claudeOverview.projectsDirBytes > 0
      ? Math.min(
          100,
          Math.round((claudeBloatBytes / claudeOverview.projectsDirBytes) * 100)
        )
      : 0;

  // Codex metrics
  const codexDisk = agents.codex.totalBytes;
  const codexRolloutsBytes =
    codexOverview.sessionsDirBytes + codexOverview.archivedSessionsDirBytes;
  const codexMediaBytes =
    codexOverview.visualizationsBytes + codexOverview.generatedImagesBytes;
  const codexReclaim =
    codexOverview.totalSqliteFreelistBytes +
    codexOverview.logsDbBytes +
    codexOverview.auxCacheBytes.total;
  const codexBackupsBytes = codexOverview.backups.reduce(
    (sum, b) => sum + b.bytes,
    0
  );

  // ---------------------------------------------------------------------------
  // View 1: All Agents Unified Overview (3 Agent Cards + Combined Disk Card)
  // ---------------------------------------------------------------------------
  if (activeAgent === "all") {
    const combinedDisk = opencodeDisk + claudeDisk + codexDisk;
    const combinedReclaim = opencodeReclaim + claudeReclaim + codexReclaim;
    const totalBackupsCount =
      overview.backups.length +
      claudeOverview.backups.length +
      codexOverview.backups.length;
    const totalBackupsBytes =
      opencodeBackupsBytes + claudeBackupsBytes + codexBackupsBytes;

    const ocPct = combinedDisk > 0 ? (opencodeDisk / combinedDisk) * 100 : 0;
    const ccPct = combinedDisk > 0 ? (claudeDisk / combinedDisk) * 100 : 0;
    const cxPct = combinedDisk > 0 ? (codexDisk / combinedDisk) * 100 : 0;

    return (
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {/* OpenCode Card */}
        <button
          type="button"
          onClick={() => onSelectAgent("opencode")}
          className="group flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 text-left shadow-xs transition duration-150 hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-sm active:scale-[0.99] dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-emerald-500/40 dark:hover:bg-zinc-900"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                <Layers className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              OpenCode
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
              1.x &amp; 2.x
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {agents.opencode.sessionCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                sessions
              </span>
            </div>
            <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
              {formatBytes(opencodeDisk)}
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="truncate tabular-nums">
              {agents.opencode.available
                ? `v2 ${s2.sessionCount.toLocaleString()} · v1 ${s1.sessionCount.toLocaleString()} · JSON ${j1.sessionCount.toLocaleString()}`
                : "Not detected"}
            </span>
            {overview.migratedLegacyCount > 0 && (
              <span className="shrink-0 font-mono text-[11px] font-medium text-violet-700 dark:text-violet-300">
                {overview.migratedLegacyCount.toLocaleString()} dupes
              </span>
            )}
          </div>
        </button>

        {/* Claude Code Card */}
        <button
          type="button"
          onClick={() => onSelectAgent("claude-code")}
          className="group flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 text-left shadow-xs transition duration-150 hover:-translate-y-0.5 hover:border-orange-300 hover:shadow-sm active:scale-[0.99] dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-orange-500/40 dark:hover:bg-zinc-900"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                <Terminal className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Claude Code
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
              ~/.claude
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {claudeOverview.sessionCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                sessions
              </span>
            </div>
            <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
              {formatBytes(claudeDisk)}
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="truncate tabular-nums">
              {claudeOverview.exists
                ? `Bloat ${formatBytes(claudeBloatBytes)} (${claudeBloatPct}%)`
                : "Not detected"}
            </span>
            {claudeOverview.activeSessionIds.length > 0 && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {claudeOverview.activeSessionIds.length} live
              </span>
            )}
          </div>
        </button>

        {/* Codex Card */}
        <button
          type="button"
          onClick={() => onSelectAgent("codex")}
          className="group flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 text-left shadow-xs transition duration-150 hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-sm active:scale-[0.99] dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-indigo-500/40 dark:hover:bg-zinc-900"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                <Cpu className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Codex
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
              ~/.codex
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {codexOverview.sessionCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                threads
              </span>
            </div>
            <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
              {formatBytes(codexDisk)}
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="truncate tabular-nums">
              {codexOverview.exists
                ? `${codexOverview.userThreadCount.toLocaleString()} user · ${codexOverview.subagentThreadCount.toLocaleString()} sub · ${codexOverview.guardianReviewCount.toLocaleString()} guard`
                : "Not detected"}
            </span>
          </div>
        </button>

        {/* Combined Disk & Maintenance */}
        <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                <HardDrive className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Total Disk &amp; Maintenance
            </span>
            <button
              type="button"
              onClick={() => onOpenMaintenance("opencode")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:border-zinc-400 hover:bg-zinc-100 active:scale-[0.97] dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-zinc-600 dark:hover:bg-zinc-700"
            >
              <Wrench className="h-3 w-3" />
              Maintain
            </button>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {formatBytes(combinedDisk)}
            </div>
            {combinedReclaim > 0 && (
              <span className="font-mono text-xs font-medium tabular-nums text-amber-700 dark:text-amber-300">
                ~{formatBytes(combinedReclaim)} freeable
              </span>
            )}
          </div>

          <div className="mt-2.5 space-y-1.5">
            {combinedDisk > 0 && (
              <div
                className="flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800"
                title={`OpenCode: ${formatBytes(opencodeDisk)} · Claude Code: ${formatBytes(
                  claudeDisk
                )} · Codex: ${formatBytes(codexDisk)}`}
              >
                {ocPct > 0 && (
                  <div
                    style={{ width: `${Math.max(1.5, ocPct)}%` }}
                    className="bg-emerald-500/85 transition-all duration-300 dark:bg-emerald-400/80"
                  />
                )}
                {ccPct > 0 && (
                  <div
                    style={{ width: `${Math.max(1.5, ccPct)}%` }}
                    className="bg-orange-500/85 transition-all duration-300 dark:bg-orange-400/85"
                  />
                )}
                {cxPct > 0 && (
                  <div
                    style={{ width: `${Math.max(1.5, cxPct)}%` }}
                    className="bg-indigo-500/85 transition-all duration-300 dark:bg-indigo-400/85"
                  />
                )}
              </div>
            )}
            <div className="flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="truncate tabular-nums">
                {totalBackupsCount > 0
                  ? `${totalBackupsCount} safety backup${
                      totalBackupsCount === 1 ? "" : "s"
                    } (${formatBytes(totalBackupsBytes)})`
                  : `${(
                      agents.opencode.sessionCount +
                      claudeOverview.sessionCount +
                      codexOverview.sessionCount
                    ).toLocaleString()} sessions across 3 agents`}
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // View 2: Codex Overview
  // ---------------------------------------------------------------------------
  if (activeAgent === "codex") {
    const rolloutPct =
      codexDisk > 0 ? Math.round((codexRolloutsBytes / codexDisk) * 100) : 0;
    const histDbPct =
      codexDisk > 0
        ? Math.round((codexOverview.threadHistoryDbBytes / codexDisk) * 100)
        : 0;
    const mediaPct =
      codexDisk > 0 ? Math.round((codexMediaBytes / codexDisk) * 100) : 0;

    return (
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {/* Rollouts & Archives */}
        <button
          type="button"
          onClick={() =>
            onToggleRoleFilter(activeRoleFilter === "root" ? "all" : "root")
          }
          className={`group flex flex-col justify-between rounded-xl border p-4 text-left transition duration-150 active:scale-[0.99] ${
            activeRoleFilter === "root"
              ? "border-indigo-400 bg-indigo-50/90 ring-2 ring-indigo-400/20 dark:border-indigo-400/70 dark:bg-indigo-500/10 dark:ring-indigo-400/15"
              : "border-zinc-200 bg-white shadow-xs hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-indigo-500/40 dark:hover:bg-zinc-900"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
                <FileText className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Rollouts &amp; Archives
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
              .jsonl / .zst
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {codexOverview.userThreadCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                user threads
              </span>
            </div>
            <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
              {formatBytes(codexRolloutsBytes)}
            </div>
          </div>

          <div className="mt-2.5 truncate text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
            {codexOverview.archivedThreadCount.toLocaleString()} archived (
            {formatBytes(codexOverview.archivedSessionsDirBytes)}) ·{" "}
            {codexOverview.compressedRolloutCount.toLocaleString()} .zst
          </div>
        </button>

        {/* Guardian & Subagents (Quick Filter for both!) */}
        <div
          role="button"
          tabIndex={0}
          onClick={() =>
            onToggleRoleFilter(
              activeRoleFilter === "guardian" ? "all" : "guardian"
            )
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onToggleRoleFilter(
                activeRoleFilter === "guardian" ? "all" : "guardian"
              );
            }
          }}
          className={`group flex cursor-pointer flex-col justify-between rounded-xl border p-4 text-left transition duration-150 ${
            activeRoleFilter === "guardian"
              ? "border-violet-400 bg-violet-50/90 ring-2 ring-violet-400/20 dark:border-violet-400/70 dark:bg-violet-500/10 dark:ring-violet-400/15"
              : activeRoleFilter === "subagents"
              ? "border-indigo-400 bg-indigo-50/90 ring-2 ring-indigo-400/20 dark:border-indigo-400/70 dark:bg-indigo-500/10 dark:ring-indigo-400/15"
              : "border-zinc-200 bg-white shadow-xs hover:-translate-y-0.5 hover:border-violet-300 hover:shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-violet-500/40 dark:hover:bg-zinc-900"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
                <Shield className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Guardian &amp; Subagents
            </span>
            <span className="rounded bg-violet-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
              Quick filter
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {codexOverview.guardianReviewCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                guardian
              </span>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleRoleFilter(
                  activeRoleFilter === "subagents" ? "all" : "subagents"
                );
              }}
              className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums transition ${
                activeRoleFilter === "subagents"
                  ? "border-indigo-400 bg-indigo-100 text-indigo-800 dark:border-indigo-400 dark:bg-indigo-500/25 dark:text-indigo-200"
                  : "border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300 dark:hover:bg-indigo-500/25"
              }`}
            >
              <Bot className="h-3 w-3" />
              {codexOverview.subagentThreadCount.toLocaleString()} subagents
            </button>
          </div>

          <div className="mt-2.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
            Click card for Guardian reviews · pill for Subagents
          </div>
        </div>

        {/* History DB & Visualizations */}
        <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                <Database className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              History DB &amp; Media
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
              SQLite + viz
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {formatBytes(codexOverview.threadHistoryDbBytes + codexMediaBytes)}
            </div>
            <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              DB {formatBytes(codexOverview.threadHistoryDbBytes)}
            </span>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="inline-flex items-center gap-1 truncate text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              memories/ &amp; worktrees/ protected
            </span>
          </div>
        </div>

        {/* Codex Disk & Maintenance */}
        <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                <HardDrive className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Codex Disk &amp; Maintenance
            </span>
            <button
              type="button"
              onClick={() => onOpenMaintenance("codex")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:border-zinc-400 hover:bg-zinc-100 active:scale-[0.97] dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-zinc-600 dark:hover:bg-zinc-700"
            >
              <Wrench className="h-3 w-3" />
              Maintain
            </button>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {formatBytes(codexDisk)}
            </div>
            <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              state {formatBytes(codexOverview.stateDbBytes)}
            </span>
          </div>

          <div className="mt-2.5 space-y-1.5">
            {codexDisk > 0 && (
              <div
                className="flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800"
                title={`Rollouts: ${rolloutPct}% · History DB: ${histDbPct}% · Media: ${mediaPct}%`}
              >
                {rolloutPct > 0 && (
                  <div
                    style={{ width: `${rolloutPct}%` }}
                    className="bg-sky-500/85 dark:bg-sky-400/80"
                  />
                )}
                {histDbPct > 0 && (
                  <div
                    style={{ width: `${histDbPct}%` }}
                    className="bg-indigo-500/85 dark:bg-indigo-400/80"
                  />
                )}
                {mediaPct > 0 && (
                  <div
                    style={{ width: `${mediaPct}%` }}
                    className="bg-violet-500/85 dark:bg-violet-400/80"
                  />
                )}
              </div>
            )}
            <div className="flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="truncate tabular-nums">
                Freelist {formatBytes(codexOverview.totalSqliteFreelistBytes)} ·
                Logs {formatBytes(codexOverview.logsDbBytes)}
                {codexBackupsBytes > 0
                  ? ` · Backups ${formatBytes(codexBackupsBytes)}`
                  : ""}
              </span>
              {codexReclaim > 0 && (
                <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-indigo-700 dark:text-indigo-300">
                  ~{formatBytes(codexReclaim)} freeable
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // View 3: Claude Code Overview
  // ---------------------------------------------------------------------------
  if (activeAgent === "claude-code") {
    const mainPct =
      claudeOverview.projectsDirBytes > 0
        ? Math.min(
            100,
            Math.round(
              (claudeOverview.mainJsonlBytes /
                claudeOverview.projectsDirBytes) *
                100
            )
          )
        : 0;

    return (
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
                <FileText className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Main Transcripts
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
              *.jsonl
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {claudeOverview.sessionCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                sessions
              </span>
            </div>
            <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
              {formatBytes(claudeOverview.mainJsonlBytes)}
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="inline-flex items-center gap-1 truncate text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              memory/ protected ({formatBytes(claudeOverview.memoryBytes)})
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onOpenMaintenance("claude-code")}
          className="group flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 text-left shadow-xs transition duration-150 hover:-translate-y-0.5 hover:border-orange-300 hover:shadow-sm active:scale-[0.99] dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-orange-500/40 dark:hover:bg-zinc-900"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                <Bot className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Subagents &amp; Bloat
            </span>
            <span className="rounded bg-orange-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
              {claudeBloatPct}% of projects/
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-orange-700 dark:text-orange-300">
              {formatBytes(claudeBloatBytes)}
            </div>
            <div className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              prunable
            </div>
          </div>

          <div className="mt-2.5 truncate text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
            {claudeOverview.subagentFileCount.toLocaleString()} subagents (
            {formatBytes(claudeOverview.subagentsBytes)}) ·{" "}
            {claudeOverview.toolResultFileCount.toLocaleString()} tool outputs (
            {formatBytes(claudeOverview.toolResultsBytes)})
          </div>
        </button>

        <button
          type="button"
          onClick={() => onOpenMaintenance("claude-code")}
          className="group flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 text-left shadow-xs transition duration-150 hover:-translate-y-0.5 hover:border-amber-300 hover:shadow-sm active:scale-[0.99] dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-amber-500/40 dark:hover:bg-zinc-900"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                <History className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Orphans &amp; Caches
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
              aux state
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {(
                claudeOverview.orphanedSessionEnv.count +
                claudeOverview.orphanedFileHistory.count
              ).toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                orphan dirs
              </span>
            </div>
            <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
              {formatBytes(claudeOrphanBytes)}
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="truncate tabular-nums">
              history.jsonl:{" "}
              {claudeOverview.orphanedHistoryLines.count.toLocaleString()}{" "}
              orphan lines · Caches{" "}
              {formatBytes(claudeOverview.auxCacheBytes.total)}
            </span>
          </div>
        </button>

        <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                <HardDrive className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Claude Disk &amp; Maintenance
            </span>
            <button
              type="button"
              onClick={() => onOpenMaintenance("claude-code")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:border-zinc-400 hover:bg-zinc-100 active:scale-[0.97] dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-zinc-600 dark:hover:bg-zinc-700"
            >
              <Wrench className="h-3 w-3" />
              Maintain
            </button>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {formatBytes(claudeDisk)}
            </div>
            <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              projects/ {formatBytes(claudeOverview.projectsDirBytes)}
            </span>
          </div>

          <div className="mt-2.5 space-y-1.5">
            {claudeOverview.projectsDirBytes > 0 && (
              <div
                className="flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800"
                title={`Main transcripts: ${mainPct}% · Subagents/tool-results bloat: ${claudeBloatPct}%`}
              >
                <div
                  style={{ width: `${mainPct}%` }}
                  className="bg-sky-500/85 transition-all duration-300 dark:bg-sky-400/80"
                />
                {claudeBloatPct > 0 && (
                  <div
                    style={{ width: `${claudeBloatPct}%` }}
                    className="bg-orange-500/85 transition-all duration-300 dark:bg-orange-400/85"
                  />
                )}
              </div>
            )}
            <div className="flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="truncate tabular-nums">
                File history {formatBytes(claudeOverview.fileHistoryBytes)}
                {claudeBackupsBytes > 0
                  ? ` · Backups ${formatBytes(claudeBackupsBytes)}`
                  : ""}
              </span>
              {claudeReclaim > 0 && (
                <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-orange-700 dark:text-orange-300">
                  ~{formatBytes(claudeReclaim)} freeable
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // View 4: OpenCode Overview
  // ---------------------------------------------------------------------------
  return (
    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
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
            onClick={() => onOpenMaintenance("opencode")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:border-zinc-400 hover:bg-zinc-100 active:scale-[0.97] dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-zinc-600 dark:hover:bg-zinc-700"
          >
            <Wrench className="h-3 w-3" />
            Maintain
          </button>
        </div>

        <div className="mt-3 flex items-baseline justify-between gap-2">
          <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
            {formatBytes(dbTotalOnDisk + overview.jsonStorageBytes)}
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
              {opencodeBackupsBytes > 0
                ? ` · Backups ${formatBytes(opencodeBackupsBytes)}`
                : ""}
            </span>
            {opencodeReclaim > 0 && (
              <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-amber-700 dark:text-amber-300">
                ~{formatBytes(opencodeReclaim)} freeable
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
