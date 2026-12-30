import {
  ArrowUpRight,
  Bot,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  FileText,
  FolderArchive,
  FolderOpen,
  GitBranch,
  HardDrive,
  History,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
} from "lucide-react";
import {
  AntigravityLogo,
  ClaudeLogo,
  CodexLogo,
  CursorLogo,
  DeepSeekLogo,
  OpenCodeLogo,
  PiLogo,
} from "./AgentIcons.js";
import type {
  AgentId,
  AgentSummaryInfo,
  AntigravityOverview,
  ClaudeOverview,
  CodexOverview,
  CursorOverview,
  DeepSeekOverview,
  PiOverview,
  StorageOverview,
  StorageSource,
} from "../../shared/types.js";
import { AGENT_META, AGENT_ORDER } from "../utils/agents.js";
import { formatBytes } from "../utils/format.js";

interface Props {
  activeAgent: "all" | AgentId;
  overview: StorageOverview;
  claudeOverview: ClaudeOverview;
  codexOverview: CodexOverview;
  deepseekOverview: DeepSeekOverview;
  cursorOverview: CursorOverview;
  antigravityOverview: AntigravityOverview;
  piOverview: PiOverview;
  agents: Record<AgentId, AgentSummaryInfo>;
  activeSources: StorageSource[];
  activeRoleFilter: "all" | "root" | "subagents" | "guardian";
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  onSelectAgent: (agent: "all" | AgentId) => void;
  onToggleSource: (source: StorageSource) => void;
  onToggleRoleFilter: (role: "all" | "root" | "subagents" | "guardian") => void;
  onOpenMaintenance: (agent?: AgentId) => void;
  onOpenPaths: () => void;
  onFilterLegacyDuplicates: () => void;
}

export function StorageOverviewCards({
  activeAgent,
  overview,
  claudeOverview,
  codexOverview,
  deepseekOverview,
  cursorOverview,
  antigravityOverview,
  piOverview,
  agents,
  activeSources,
  activeRoleFilter,
  collapsed = false,
  onToggleCollapsed,
  onSelectAgent,
  onToggleSource,
  onToggleRoleFilter,
  onOpenMaintenance,
  onOpenPaths,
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

  // DeepSeek Harness metrics
  const dshDisk = agents["deepseek-harness"].totalBytes;
  const dshReclaim =
    deepseekOverview.legacyGenerationBytes + deepseekOverview.orphanedCacheBytes;
  const dshBackupsBytes = deepseekOverview.backups.reduce(
    (sum, b) => sum + b.bytes,
    0
  );

  // Cursor / Grok Build metrics
  const cursorDisk = agents.cursor.totalBytes;
  const cursorReclaim =
    cursorOverview.vscdbFreelistBytes +
    cursorOverview.orphanedTranscriptBytes +
    cursorOverview.auxCacheBytes.total;
  const cursorBackupsBytes = cursorOverview.backups.reduce(
    (sum, b) => sum + b.bytes,
    0
  );

  // Antigravity metrics
  const agyDisk = agents.antigravity.totalBytes;
  const agyReclaim =
    antigravityOverview.summariesDbFreelistBytes +
    antigravityOverview.stepLogsBytes +
    antigravityOverview.orphanedBrainBytes +
    antigravityOverview.auxCacheBytes.total;
  const agyBackupsBytes = antigravityOverview.backups.reduce(
    (sum, b) => sum + b.bytes,
    0
  );

  // Pi metrics
  const piDisk = agents.pi.totalBytes;
  const piReclaim = piOverview.debugLogBytes;
  const piBackupsBytes = piOverview.backups.reduce(
    (sum, b) => sum + b.bytes,
    0
  );

  // ---------------------------------------------------------------------------
  // View 1: All Agents Executive Overview (Scalable for 7+ trajectory formats)
  // ---------------------------------------------------------------------------
  if (activeAgent === "all") {
    const diskByAgent: Record<AgentId, number> = {
      opencode: opencodeDisk,
      "claude-code": claudeDisk,
      codex: codexDisk,
      "deepseek-harness": dshDisk,
      cursor: cursorDisk,
      antigravity: agyDisk,
      pi: piDisk,
    };
    const combinedDisk = AGENT_ORDER.reduce(
      (sum, id) => sum + diskByAgent[id],
      0
    );
    const combinedSessions = AGENT_ORDER.reduce(
      (sum, id) => sum + (agents[id]?.sessionCount ?? 0),
      0
    );
    const combinedReclaim =
      opencodeReclaim +
      claudeReclaim +
      codexReclaim +
      dshReclaim +
      cursorReclaim +
      agyReclaim +
      piReclaim;
    const totalBackupsCount =
      overview.backups.length +
      claudeOverview.backups.length +
      codexOverview.backups.length +
      deepseekOverview.backups.length +
      cursorOverview.backups.length +
      antigravityOverview.backups.length +
      piOverview.backups.length;
    const totalBackupsBytes =
      opencodeBackupsBytes +
      claudeBackupsBytes +
      codexBackupsBytes +
      dshBackupsBytes +
      cursorBackupsBytes +
      agyBackupsBytes +
      piBackupsBytes;

    const totalMigratedDupes =
      overview.migratedLegacyCount + cursorOverview.migratedDuplicateCount;
    const detectedList = AGENT_ORDER.filter((id) => agents[id]?.available);
    const largestAgentId =
      [...AGENT_ORDER].sort((a, b) => diskByAgent[b] - diskByAgent[a])[0] ??
      "opencode";
    const largestMeta = AGENT_META[largestAgentId];
    const LargestIcon = largestMeta.icon;
    const liveTotal =
      claudeOverview.activeSessionIds.length +
      antigravityOverview.activeSessionIds.length +
      piOverview.activeSessionIds.length;

    return (
      <div className="space-y-2.5">
        {/* Compact Interactive Multi-Agent Footprint Bar */}
        <div className="rounded-xl border border-zinc-200 bg-white px-4 py-2.5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Unified Footprint
              </span>
              <span className="font-mono text-base font-semibold tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
                {formatBytes(combinedDisk)}
              </span>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                {combinedSessions.toLocaleString()} sessions ·{" "}
                {detectedList.length}/{AGENT_ORDER.length} agents
                {combinedReclaim > 0 && (
                  <>
                    {" "}
                    ·{" "}
                    <span className="font-mono font-medium text-amber-700 dark:text-amber-300">
                      ~{formatBytes(combinedReclaim)} reclaimable
                    </span>
                  </>
                )}
              </span>
            </div>
            {onToggleCollapsed && (
              <button
                type="button"
                onClick={onToggleCollapsed}
                title={
                  collapsed
                    ? "Expand overview summary cards"
                    : "Collapse summary cards to show more rows"
                }
                aria-label={
                  collapsed
                    ? "Expand overview summary cards"
                    : "Collapse summary cards"
                }
                className="inline-flex h-6 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 text-[11px] font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                {collapsed ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronUp className="h-3 w-3" />
                )}
                <span className="hidden sm:inline">
                  {collapsed ? "Details" : "Compact"}
                </span>
              </button>
            )}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {AGENT_ORDER.filter(
                (id) => agents[id]?.available || diskByAgent[id] > 0
              ).map((id) => {
                const meta = AGENT_META[id];
                const Icon = meta.icon;
                const bytes = diskByAgent[id];
                const pct =
                  combinedDisk > 0
                    ? Math.round((bytes / combinedDisk) * 100)
                    : 0;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onSelectAgent(id)}
                    title={`Inspect ${meta.label} (${agents[
                      id
                    ].sessionCount.toLocaleString()} sessions · ${formatBytes(
                      bytes
                    )})`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200/90 bg-zinc-50/90 px-2 py-0.5 text-[11px] font-medium text-zinc-700 transition hover:border-zinc-300 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950/70 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    <span
                      className={`inline-flex h-4 w-4 items-center justify-center rounded ${meta.iconBadgeClass}`}
                    >
                      <Icon className="h-2.5 w-2.5" />
                    </span>
                    <span>{meta.shortLabel}</span>
                    <span className="font-mono text-[10.5px] tabular-nums text-zinc-500 dark:text-zinc-400">
                      {formatBytes(bytes)}
                      {pct >= 1 ? ` (${pct}%)` : ""}
                    </span>
                  </button>
                );
              })}
          </div>

          {combinedDisk > 0 && (
            <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800">
              {AGENT_ORDER.map((id) => {
                const bytes = diskByAgent[id];
                if (bytes <= 0) return null;
                const pct = (bytes / combinedDisk) * 100;
                const meta = AGENT_META[id];
                return (
                  <button
                    key={id}
                    type="button"
                    aria-label={`${meta.label}: ${formatBytes(bytes)}`}
                    title={`${meta.label}: ${formatBytes(bytes)} (${pct.toFixed(
                      1
                    )}%)`}
                    onClick={() => onSelectAgent(id)}
                    style={{ width: `${Math.max(1.2, pct)}%` }}
                    className={`h-full transition-opacity hover:opacity-80 ${meta.barClass}`}
                  />
                );
              })}
            </div>
          )}
        </div>

        {/* 4 Constant-Height Executive KPI Cards (auto-hidden when compact/peeking) */}
        {!collapsed && (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          {/* 1. Total Sessions */}
          <div className="flex flex-col justify-between rounded-xl border border-zinc-200/90 bg-white px-3.5 py-3 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
                Total Sessions
              </span>
              {liveTotal > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  {liveTotal} live
                </span>
              ) : (
                <span className="font-mono text-[10.5px] text-zinc-400">
                  {detectedList.length} active stores
                </span>
              )}
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <div className="text-xl font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
                {combinedSessions.toLocaleString()}
              </div>
              <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
                {(
                  codexOverview.subagentThreadCount +
                  deepseekOverview.subagentCount +
                  cursorOverview.subagentCount +
                  antigravityOverview.subagentCount
                ).toLocaleString()}{" "}
                subagents
              </span>
            </div>
          </div>

          {/* 2. Largest Footprint Agent (Interactive) */}
          <button
            type="button"
            onClick={() => onSelectAgent(largestAgentId)}
            className={`group flex flex-col justify-between rounded-xl border border-zinc-200 bg-white px-3.5 py-3 text-left shadow-xs transition duration-150 hover:-translate-y-0.5 hover:shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:bg-zinc-900 ${largestMeta.borderHoverClass}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
                Largest Footprint
              </span>
              <span className="inline-flex items-center gap-0.5 rounded bg-zinc-100 px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-600 transition group-hover:bg-zinc-200/80 group-hover:text-zinc-900 dark:bg-zinc-800 dark:text-zinc-300 dark:group-hover:bg-zinc-700 dark:group-hover:text-zinc-100">
                Inspect
                <ArrowUpRight className="h-3 w-3" />
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                <span
                  className={`flex h-5.5 w-5.5 items-center justify-center rounded-md ${largestMeta.iconBadgeClass}`}
                >
                  <LargestIcon className="h-3.5 w-3.5" />
                </span>
                {largestMeta.shortLabel}
              </span>
              <span className="font-mono text-base font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                {formatBytes(diskByAgent[largestAgentId])}
              </span>
            </div>
          </button>

          {/* 3. Reclaimable Space */}
          <div className="flex flex-col justify-between rounded-xl border border-zinc-200/90 bg-white px-3.5 py-3 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-600 dark:text-zinc-400">
                <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                Safe to Reclaim
              </span>
              <button
                type="button"
                onClick={() => onOpenMaintenance(largestAgentId)}
                className="inline-flex items-center gap-1 rounded-md border border-zinc-300 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                <Wrench className="h-3 w-3" />
                Maintain
              </button>
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <div className="text-xl font-semibold leading-none tracking-tight tabular-nums text-amber-700 dark:text-amber-300">
                {formatBytes(combinedReclaim)}
              </div>
              <span className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                bloat · DB slack · logs
              </span>
            </div>
          </div>

          {/* 4. Migrated Duplicates & Safety Backups */}
          <div className="flex flex-col justify-between rounded-xl border border-zinc-200/90 bg-white px-3.5 py-3 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
                Duplicates &amp; Backups
              </span>
              {totalMigratedDupes > 0 && (
                <button
                  type="button"
                  onClick={onFilterLegacyDuplicates}
                  className="inline-flex items-center gap-1 rounded-md border border-violet-300 bg-violet-50 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-violet-700 transition hover:bg-violet-100 dark:border-violet-500/40 dark:bg-violet-500/15 dark:text-violet-300"
                >
                  <Copy className="h-2.5 w-2.5" />
                  {totalMigratedDupes} dupes
                </button>
              )}
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <div className="text-xl font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
                {totalBackupsCount}
                <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                  backup{totalBackupsCount === 1 ? "" : "s"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenMaintenance(largestAgentId)}
                className="font-mono text-xs tabular-nums text-zinc-500 underline decoration-zinc-300 underline-offset-2 transition hover:text-zinc-800 dark:text-zinc-400 dark:decoration-zinc-700 dark:hover:text-zinc-200"
              >
                {totalBackupsBytes > 0
                  ? `${formatBytes(totalBackupsBytes)} · Manage`
                  : "Auto-protected"}
              </button>
            </div>
          </div>
        </div>
        )}
      </div>
    );
  }

  // Diagnostic Empty State when a specific agent is not detected on disk (NN/g #9 & #10)
  const activeAgentInfo = agents[activeAgent];
  if (activeAgentInfo && !activeAgentInfo.available) {
    const meta = AGENT_META[activeAgent];
    const Icon = meta.icon;
    return (
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-dashed border-zinc-300 bg-white px-5 py-4 shadow-xs dark:border-zinc-700 dark:bg-zinc-900/60 dark:shadow-none">
        <div className="flex items-start gap-3">
          <span
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${meta.iconBadgeClass}`}
          >
            <Icon className="h-4.5 w-4.5" />
          </span>
          <div>
            <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {meta.label} storage not detected on disk
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              Looked in{" "}
              <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                {activeAgentInfo.dataDir || meta.pathHint}
              </code>{" "}
              (override via{" "}
              <code className="font-mono text-[11px]">{meta.envVarHint}</code> or{" "}
              <code className="font-mono text-[11px]">{meta.cliFlagHint}</code>).
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenPaths}
          className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 shadow-2xs transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
        >
          <FolderOpen className="h-3.5 w-3.5" />
          Configure Path
        </button>
      </div>
    );
  }

  // Compact single-bar summary for single-agent views when collapsed (e.g. while Peek is open)
  if (collapsed) {
    const meta = AGENT_META[activeAgent];
    const Icon = meta.icon;
    const info = agents[activeAgent];
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`flex h-6 w-6 items-center justify-center rounded-md ${meta.iconBadgeClass}`}
          >
            <Icon className="h-3.5 w-3.5" />
          </span>
          <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {meta.label}
          </span>
          <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
            {info.sessionCount.toLocaleString()} sessions ·{" "}
            {formatBytes(info.totalBytes)}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onOpenMaintenance(activeAgent)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-200 bg-zinc-50 px-2 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            <Wrench className="h-3 w-3" />
            Maintain
          </button>
          {onToggleCollapsed && (
            <button
              type="button"
              onClick={onToggleCollapsed}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 text-xs font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              <ChevronDown className="h-3 w-3" />
              Expand cards
            </button>
          )}
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // View 1b: Antigravity Overview
  // ---------------------------------------------------------------------------
  if (activeAgent === "antigravity") {
    const convPct =
      agyDisk > 0
        ? Math.round((antigravityOverview.conversationsDirBytes / agyDisk) * 100)
        : 0;
    const stepPct =
      agyDisk > 0
        ? Math.round((antigravityOverview.stepLogsBytes / agyDisk) * 100)
        : 0;
    const brainRestPct = Math.max(0, 100 - convPct - stepPct);

    return (
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {/* Conversations DBs */}
        <button
          type="button"
          onClick={() =>
            onToggleRoleFilter(activeRoleFilter === "root" ? "all" : "root")
          }
          className={`group flex flex-col justify-between rounded-xl border p-4 text-left transition duration-150 active:scale-[0.99] ${
            activeRoleFilter === "root"
              ? "border-teal-400 bg-teal-50/90 ring-2 ring-teal-400/20 dark:border-teal-400/70 dark:bg-teal-500/10 dark:ring-teal-400/15"
              : "border-zinc-200 bg-white shadow-xs hover:-translate-y-0.5 hover:border-teal-300 hover:shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-teal-500/40 dark:hover:bg-zinc-900"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-100 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300">
                <AntigravityLogo className="h-3.5 w-3.5" />
              </span>
              Trajectories
            </span>
            {antigravityOverview.activeSessionIds.length > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {antigravityOverview.activeSessionIds.length} live
              </span>
            ) : (
              <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
                conversations/
              </span>
            )}
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {antigravityOverview.sessionCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                chats
              </span>
            </div>
            <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
              {formatBytes(antigravityOverview.conversationsDirBytes)}
            </div>
          </div>

          <div className="mt-2.5 truncate text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
            {antigravityOverview.rootSessionCount} main ·{" "}
            {antigravityOverview.subagentCount} subagents ·{" "}
            {antigravityOverview.archivedCount} archived
          </div>
        </button>

        {/* Brain & Step Logs */}
        <button
          type="button"
          onClick={() => onOpenMaintenance("antigravity")}
          className="group flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 text-left shadow-xs transition duration-150 hover:-translate-y-0.5 hover:border-amber-300 hover:shadow-sm active:scale-[0.99] dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-amber-500/40 dark:hover:bg-zinc-900"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
                <FolderArchive className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Brain &amp; Step Logs
            </span>
            <span className="rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
              brain/
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {formatBytes(antigravityOverview.brainDirBytes)}
            </div>
            <div className="font-mono text-xs font-medium tabular-nums text-amber-700 dark:text-amber-300">
              {formatBytes(antigravityOverview.stepLogsBytes)} step logs
            </div>
          </div>

          <div className="mt-2.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
            Transcripts, artifacts, scratch &amp; prunable idle step outputs
          </div>
        </button>

        {/* Orphans & Protection */}
        <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                <History className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Orphans &amp; Logs
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
              aux state
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {antigravityOverview.orphanedBrainCount}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                orphans
              </span>
            </div>
            <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              Caches {formatBytes(antigravityOverview.auxCacheBytes.total)}
            </span>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="inline-flex items-center gap-1 truncate text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              builtin/, mcp/ &amp; plugins protected
            </span>
          </div>
        </div>

        {/* Antigravity Disk & Maintenance */}
        <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                <HardDrive className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Antigravity Disk
            </span>
            <button
              type="button"
              onClick={() => onOpenMaintenance("antigravity")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:border-zinc-400 hover:bg-zinc-100 active:scale-[0.97] dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-zinc-600 dark:hover:bg-zinc-700"
            >
              <Wrench className="h-3 w-3" />
              Maintain
            </button>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {formatBytes(agyDisk)}
            </div>
            <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              index {formatBytes(antigravityOverview.summariesDbBytes)}
            </span>
          </div>

          <div className="mt-2.5 space-y-1.5">
            {agyDisk > 0 && (
              <div
                className="flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800"
                title={`Trajectories: ${convPct}% · Idle step logs: ${stepPct}% · Brain & logs: ${brainRestPct}%`}
              >
                {convPct > 0 && (
                  <div
                    style={{ width: `${convPct}%` }}
                    className="bg-teal-500/85 dark:bg-teal-400/80"
                  />
                )}
                {brainRestPct > 0 && (
                  <div
                    style={{ width: `${brainRestPct}%` }}
                    className="bg-sky-500/85 dark:bg-sky-400/80"
                  />
                )}
                {stepPct > 0 && (
                  <div
                    style={{ width: `${stepPct}%` }}
                    className="bg-amber-500/85 dark:bg-amber-400/80"
                  />
                )}
              </div>
            )}
            <div className="flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="truncate tabular-nums">
                {agyBackupsBytes > 0
                  ? `${antigravityOverview.backups.length} backups (${formatBytes(
                      agyBackupsBytes
                    )})`
                  : "SQLite + brain/ artifacts"}
              </span>
              {agyReclaim > 0 && (
                <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-teal-700 dark:text-teal-300">
                  ~{formatBytes(agyReclaim)} freeable
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // View 1c: Pi Coding Agent Overview
  // ---------------------------------------------------------------------------
  if (activeAgent === "pi") {
    const sessPct =
      piDisk > 0 ? Math.round((piOverview.sessionsDirBytes / piDisk) * 100) : 0;
    const logPct = Math.max(0, 100 - sessPct);

    return (
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {/* Tree Sessions */}
        <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-pink-100 text-pink-700 dark:bg-pink-500/15 dark:text-pink-300">
                <PiLogo className="h-3.5 w-3.5" />
              </span>
              Tree Sessions
            </span>
            {piOverview.activeSessionIds.length > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {piOverview.activeSessionIds.length} live
              </span>
            ) : (
              <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
                sessions/
              </span>
            )}
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {piOverview.sessionCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                sessions
              </span>
            </div>
            <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
              {formatBytes(piOverview.sessionsDirBytes)}
            </div>
          </div>

          <div className="mt-2.5 truncate text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
            {piOverview.projectDirCount.toLocaleString()} project dirs ·{" "}
            {piOverview.forkedSessionCount.toLocaleString()} forked
          </div>
        </div>

        {/* Branches & Compactions */}
        <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-500/15 dark:text-fuchsia-300">
                <GitBranch className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Trees &amp; Compactions
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
              v1–v3 JSONL
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {piOverview.branchedSessionCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                branched
              </span>
            </div>
            <div className="font-mono text-xs font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
              {piOverview.compactedSessionCount.toLocaleString()} compacted
            </div>
          </div>

          <div className="mt-2.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
            In-place <code className="font-mono">/tree</code> branches &amp;{" "}
            <code className="font-mono">/compact</code> checkpoints
          </div>
        </div>

        {/* Workspace Hygiene & Protected Packages */}
        <button
          type="button"
          onClick={() => onOpenMaintenance("pi")}
          className="group flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 text-left shadow-xs transition duration-150 hover:-translate-y-0.5 hover:border-pink-300 hover:shadow-sm active:scale-[0.99] dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-pink-500/40 dark:hover:bg-zinc-900"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                <History className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Dirs &amp; Debug Log
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
              ~/.pi/agent
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {piOverview.emptyProjectDirCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                empty dirs
              </span>
            </div>
            <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              Log {formatBytes(piOverview.debugLogBytes)}
            </span>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="inline-flex items-center gap-1 truncate text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              auth, bin/ &amp; git/ ({formatBytes(piOverview.packagesAndBinBytes)}) protected
            </span>
          </div>
        </button>

        {/* Pi Disk & Maintenance */}
        <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                <HardDrive className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Pi Maintenance
            </span>
            <button
              type="button"
              onClick={() => onOpenMaintenance("pi")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:border-zinc-400 hover:bg-zinc-100 active:scale-[0.97] dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-zinc-600 dark:hover:bg-zinc-700"
            >
              <Wrench className="h-3 w-3" />
              Maintain
            </button>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {formatBytes(piDisk)}
            </div>
            <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              {piOverview.backups.length} backup
              {piOverview.backups.length === 1 ? "" : "s"}
            </span>
          </div>

          <div className="mt-2.5 space-y-1.5">
            {piDisk > 0 && (
              <div
                className="flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800"
                title={`Sessions: ${sessPct}% · Debug log: ${logPct}%`}
              >
                {sessPct > 0 && (
                  <div
                    style={{ width: `${sessPct}%` }}
                    className="bg-pink-500/85 dark:bg-pink-400/80"
                  />
                )}
                {logPct > 0 && (
                  <div
                    style={{ width: `${logPct}%` }}
                    className="bg-amber-500/85 dark:bg-amber-400/80"
                  />
                )}
              </div>
            )}
            <div className="flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="truncate tabular-nums">
                {piBackupsBytes > 0
                  ? `Backups ${formatBytes(piBackupsBytes)}`
                  : "Append-only JSONL trees"}
              </span>
              {piReclaim > 0 && (
                <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-pink-700 dark:text-pink-300">
                  ~{formatBytes(piReclaim)} freeable
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // View 2: DeepSeek Harness Overview
  // ---------------------------------------------------------------------------
  if (activeAgent === "deepseek-harness") {
    const activePct =
      dshDisk > 0
        ? Math.max(
            0,
            Math.round(
              ((deepseekOverview.sessionsDirBytes -
                deepseekOverview.legacyGenerationBytes) /
                dshDisk) *
                100
            )
          )
        : 0;
    const legacyPct =
      dshDisk > 0
        ? Math.round((deepseekOverview.legacyGenerationBytes / dshDisk) * 100)
        : 0;

    return (
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {/* Active Sessions */}
        <button
          type="button"
          onClick={() =>
            onToggleRoleFilter(activeRoleFilter === "root" ? "all" : "root")
          }
          className={`group flex flex-col justify-between rounded-xl border p-4 text-left transition duration-150 active:scale-[0.99] ${
            activeRoleFilter === "root"
              ? "border-sky-400 bg-sky-50/90 ring-2 ring-sky-400/20 dark:border-sky-400/70 dark:bg-sky-500/10 dark:ring-sky-400/15"
              : "border-zinc-200 bg-white shadow-xs hover:-translate-y-0.5 hover:border-sky-300 hover:shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-sky-500/40 dark:hover:bg-zinc-900"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
                <DeepSeekLogo className="h-3.5 w-3.5" />
              </span>
              Zstd Sessions
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
              .jsonl.zstd
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {deepseekOverview.sessionCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                sessions
              </span>
            </div>
            <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
              {formatBytes(deepseekOverview.sessionsDirBytes)}
            </div>
          </div>

          <div className="mt-2.5 truncate text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
            {deepseekOverview.rootSessionCount.toLocaleString()} root ·{" "}
            {deepseekOverview.subagentCount.toLocaleString()} subagents ·{" "}
            {deepseekOverview.archivedCount.toLocaleString()} archived
          </div>
        </button>

        {/* Superseded Legacy Generations */}
        <button
          type="button"
          onClick={() => onOpenMaintenance("deepseek-harness")}
          className="group flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 text-left shadow-xs transition duration-150 hover:-translate-y-0.5 hover:border-amber-300 hover:shadow-sm active:scale-[0.99] dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-amber-500/40 dark:hover:bg-zinc-900"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                <FolderArchive className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Old Generations
            </span>
            <span className="rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
              v0–v3 dupes
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-amber-700 dark:text-amber-300">
              {deepseekOverview.legacyGenerationFileCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                files
              </span>
            </div>
            <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
              {formatBytes(deepseekOverview.legacyGenerationBytes)}
            </div>
          </div>

          <div className="mt-2.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
            Superseded transcripts alongside newer schema versions
          </div>
        </button>

        {/* Projection Cache & Protected Runtimes */}
        <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                <History className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Caches &amp; Workspaces
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
              storages/
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {deepseekOverview.orphanedCacheCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                orphan caches
              </span>
            </div>
            <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              {deepseekOverview.emptyWorkspaceCount} empty ws
            </span>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="inline-flex items-center gap-1 truncate text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              skills/ &amp; runtimes ({formatBytes(deepseekOverview.runtimesBytes)})
              protected
            </span>
          </div>
        </div>

        {/* DeepSeek Disk & Maintenance */}
        <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                <HardDrive className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              DeepSeek Maintenance
            </span>
            <button
              type="button"
              onClick={() => onOpenMaintenance("deepseek-harness")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:border-zinc-400 hover:bg-zinc-100 active:scale-[0.97] dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-zinc-600 dark:hover:bg-zinc-700"
            >
              <Wrench className="h-3 w-3" />
              Maintain
            </button>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {formatBytes(dshDisk)}
            </div>
            <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              cache {formatBytes(deepseekOverview.projcacheBytes)}
            </span>
          </div>

          <div className="mt-2.5 space-y-1.5">
            {dshDisk > 0 && (
              <div
                className="flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800"
                title={`Active transcripts: ${activePct}% · Legacy generations: ${legacyPct}%`}
              >
                {activePct > 0 && (
                  <div
                    style={{ width: `${activePct}%` }}
                    className="bg-sky-500/85 dark:bg-sky-400/80"
                  />
                )}
                {legacyPct > 0 && (
                  <div
                    style={{ width: `${legacyPct}%` }}
                    className="bg-amber-500/85 dark:bg-amber-400/80"
                  />
                )}
              </div>
            )}
            <div className="flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="truncate tabular-nums">
                {dshBackupsBytes > 0
                  ? `${deepseekOverview.backups.length} backups (${formatBytes(
                      dshBackupsBytes
                    )})`
                  : "Session history & caches"}
              </span>
              {dshReclaim > 0 && (
                <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-sky-700 dark:text-sky-300">
                  ~{formatBytes(dshReclaim)} freeable
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // View 3: Cursor / Grok Build Overview
  // ---------------------------------------------------------------------------
  if (activeAgent === "cursor") {
    const grokPct =
      cursorDisk > 0
        ? Math.round((cursorOverview.grokSessionsBytes / cursorDisk) * 100)
        : 0;
    const vscdbPct =
      cursorDisk > 0
        ? Math.round((cursorOverview.vscdbBytes / cursorDisk) * 100)
        : 0;
    const cliPct =
      cursorDisk > 0
        ? Math.round(
            ((cursorOverview.cliChatsBytes + cursorOverview.transcriptsBytes) /
              cursorDisk) *
              100
          )
        : 0;

    return (
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {/* Grok Build Daemon Sessions */}
        <button
          type="button"
          onClick={() => onToggleSource("cursor-grok")}
          className={`group flex flex-col justify-between rounded-xl border p-4 text-left transition duration-150 active:scale-[0.99] ${
            isSelected("cursor-grok")
              ? "border-violet-400 bg-violet-50/90 ring-2 ring-violet-400/20 dark:border-violet-400/70 dark:bg-violet-500/10 dark:ring-violet-400/15"
              : "border-zinc-200 bg-white shadow-xs hover:-translate-y-0.5 hover:border-violet-300 hover:shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-violet-500/40 dark:hover:bg-zinc-900"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
                <CursorLogo className="h-3.5 w-3.5" />
              </span>
              Grok Build
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
              ~/.grok
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {cursorOverview.grokSessionCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                sessions
              </span>
            </div>
            <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
              {formatBytes(cursorOverview.grokSessionsBytes)}
            </div>
          </div>

          <div className="mt-2.5 truncate text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
            {cursorOverview.grokExists
              ? "Per-session session.sqlite + data.sqlite"
              : "Not detected"}
          </div>
        </button>

        {/* Cursor IDE state.vscdb */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => onToggleSource("cursor-vscdb")}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onToggleSource("cursor-vscdb");
            }
          }}
          className={`group flex cursor-pointer flex-col justify-between rounded-xl border p-4 text-left transition duration-150 ${
            isSelected("cursor-vscdb")
              ? "border-purple-400 bg-purple-50/90 ring-2 ring-purple-400/20 dark:border-purple-400/70 dark:bg-purple-500/10 dark:ring-purple-400/15"
              : "border-zinc-200 bg-white shadow-xs hover:-translate-y-0.5 hover:border-purple-300 hover:shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-purple-500/40 dark:hover:bg-zinc-900"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-purple-100 text-purple-700 dark:bg-purple-500/15 dark:text-purple-300">
                <Database className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Cursor IDE
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
              state.vscdb
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {cursorOverview.vscdbSessionCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                composers
              </span>
            </div>
            <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
              {formatBytes(cursorOverview.vscdbBytes)}
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="truncate tabular-nums">
              {cursorOverview.emptyDraftCount > 0
                ? `${cursorOverview.emptyDraftCount} empty drafts`
                : `Freelist ${formatBytes(cursorOverview.vscdbFreelistBytes)}`}
              {cursorOverview.archivedCount > 0
                ? ` · ${cursorOverview.archivedCount} archived`
                : ""}
            </span>
            {cursorOverview.migratedDuplicateCount > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onFilterLegacyDuplicates();
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-violet-300 bg-violet-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-violet-700 hover:bg-violet-100 dark:border-violet-500/40 dark:bg-violet-500/15 dark:text-violet-300"
              >
                <Copy className="h-3 w-3" />
                {cursorOverview.migratedDuplicateCount} in Grok
              </button>
            )}
          </div>
        </div>

        {/* Cursor CLI & Companion Transcripts */}
        <button
          type="button"
          onClick={() => onToggleSource("cursor-cli")}
          className={`group flex flex-col justify-between rounded-xl border p-4 text-left transition duration-150 active:scale-[0.99] ${
            isSelected("cursor-cli")
              ? "border-fuchsia-400 bg-fuchsia-50/90 ring-2 ring-fuchsia-400/20 dark:border-fuchsia-400/70 dark:bg-fuchsia-500/10 dark:ring-fuchsia-400/15"
              : "border-zinc-200 bg-white shadow-xs hover:-translate-y-0.5 hover:border-fuchsia-300 hover:shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none dark:hover:border-fuchsia-500/40 dark:hover:bg-zinc-900"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-500/15 dark:text-fuchsia-300">
                <Terminal className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              CLI &amp; Transcripts
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
              ~/.cursor
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {cursorOverview.cliSessionCount.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                CLI chats
              </span>
            </div>
            <div className="font-mono text-[13px] font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
              {formatBytes(
                cursorOverview.cliChatsBytes + cursorOverview.transcriptsBytes
              )}
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="inline-flex items-center gap-1 truncate text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              settings.json &amp; byok.json protected
            </span>
          </div>
        </button>

        {/* Cursor / Grok Disk & Maintenance */}
        <div className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                <HardDrive className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              Cursor / Grok Disk
            </span>
            <button
              type="button"
              onClick={() => onOpenMaintenance("cursor")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:border-zinc-400 hover:bg-zinc-100 active:scale-[0.97] dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-zinc-600 dark:hover:bg-zinc-700"
            >
              <Wrench className="h-3 w-3" />
              Maintain
            </button>
          </div>

          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
              {formatBytes(cursorDisk)}
            </div>
            <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              stores {formatBytes(cursorOverview.agentStoresBytes)}
            </span>
          </div>

          <div className="mt-2.5 space-y-1.5">
            {cursorDisk > 0 && (
              <div
                className="flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800"
                title={`Grok Build: ${grokPct}% · Cursor IDE: ${vscdbPct}% · CLI & Transcripts: ${cliPct}%`}
              >
                {grokPct > 0 && (
                  <div
                    style={{ width: `${grokPct}%` }}
                    className="bg-violet-500/85 dark:bg-violet-400/80"
                  />
                )}
                {vscdbPct > 0 && (
                  <div
                    style={{ width: `${vscdbPct}%` }}
                    className="bg-purple-500/85 dark:bg-purple-400/80"
                  />
                )}
                {cliPct > 0 && (
                  <div
                    style={{ width: `${cliPct}%` }}
                    className="bg-fuchsia-500/85 dark:bg-fuchsia-400/80"
                  />
                )}
              </div>
            )}
            <div className="flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="truncate tabular-nums">
                {cursorOverview.orphanedTranscriptCount > 0
                  ? `${cursorOverview.orphanedTranscriptCount} orphan dirs`
                  : `Caches ${formatBytes(cursorOverview.auxCacheBytes.total)}`}
                {cursorBackupsBytes > 0
                  ? ` · Backups ${formatBytes(cursorBackupsBytes)}`
                  : ""}
              </span>
              {cursorReclaim > 0 && (
                <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-violet-700 dark:text-violet-300">
                  ~{formatBytes(cursorReclaim)} freeable
                </span>
              )}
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
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                <CodexLogo className="h-3.5 w-3.5" />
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
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                <ClaudeLogo className="h-3.5 w-3.5" />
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
            {claudeOverview.archivedCount > 0 && (
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                {claudeOverview.archivedCount} archived
              </span>
            )}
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
              <OpenCodeLogo className="h-3.5 w-3.5" />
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
