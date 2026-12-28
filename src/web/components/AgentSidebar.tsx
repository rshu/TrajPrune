import { useState } from "react";
import {
  ChevronDown,
  FolderKanban,
  FolderOpen,
  LayoutGrid,
  List,
  PanelLeftClose,
  PanelLeftOpen,
  Wrench,
} from "lucide-react";
import type { AgentId, ScanResponse } from "../../shared/types.js";
import {
  AGENT_META,
  AGENT_ORDER,
  getTotalBackupCount,
  getTotalReclaimableBytes,
} from "../utils/agents.js";
import { formatBytes } from "../utils/format.js";

export type AgentTab = "all" | AgentId;
export type WorkspaceView = "sessions" | "projects";

interface Props {
  scan: ScanResponse;
  activeAgent: AgentTab;
  viewMode: WorkspaceView;
  collapsed: boolean;
  projectsCount: number;
  missingProjectCount: number;
  onSelectAgent: (agent: AgentTab) => void;
  onSelectView: (view: WorkspaceView) => void;
  onToggleCollapse: () => void;
  onOpenMaintenance: (agent?: AgentId) => void;
  onOpenPaths: () => void;
}

export function AgentSidebar({
  scan,
  activeAgent,
  viewMode,
  collapsed,
  projectsCount,
  missingProjectCount,
  onSelectAgent,
  onSelectView,
  onToggleCollapse,
  onOpenMaintenance,
  onOpenPaths,
}: Props) {
  const [showUnavailable, setShowUnavailable] = useState(false);

  const detectedAgents = AGENT_ORDER.filter((id) => scan.agents[id]?.available);
  const undetectedAgents = AGENT_ORDER.filter(
    (id) => !scan.agents[id]?.available
  );
  const totalBytes = AGENT_ORDER.reduce(
    (sum, id) => sum + (scan.agents[id]?.totalBytes ?? 0),
    0
  );
  const totalReclaim = getTotalReclaimableBytes(scan);
  const totalBackups = getTotalBackupCount(scan);

  const isLiveAgent = (id: AgentId): boolean => {
    if (id === "claude-code") {
      return scan.claudeOverview.activeSessionIds.length > 0;
    }
    if (id === "antigravity") {
      return (
        scan.antigravityOverview.activeSessionIds.length > 0 ||
        scan.antigravityOverview.runningProcesses.length > 0
      );
    }
    if (id === "pi") {
      return (
        scan.piOverview.activeSessionIds.length > 0 ||
        scan.piOverview.runningProcesses.length > 0
      );
    }
    return (scan.agents[id]?.runningCount ?? 0) > 0;
  };

  return (
    <>
      {/* Mobile & Tablet Compact Top Navigation Strip (< lg) */}
      <div className="space-y-2.5 lg:hidden">
        <div className="flex items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Workspace view"
            className="inline-flex items-center gap-1 rounded-xl border border-zinc-200 bg-white p-1 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/80 dark:shadow-none"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "sessions"}
              onClick={() => onSelectView("sessions")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                viewMode === "sessions"
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                  : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              <List className="h-3.5 w-3.5" />
              Sessions
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "projects"}
              onClick={() => onSelectView("projects")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                viewMode === "projects"
                  ? "bg-amber-600 text-white dark:bg-amber-500 dark:text-zinc-950"
                  : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              <FolderKanban className="h-3.5 w-3.5" />
              Projects
              <span className="rounded bg-black/10 px-1 py-0.5 font-mono text-[10px] leading-none dark:bg-white/10">
                {projectsCount}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                onOpenMaintenance(
                  activeAgent === "all" ? "opencode" : activeAgent
                )
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-2.5 text-xs font-medium text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
            >
              <Wrench className="h-3.5 w-3.5" />
              Maintain
            </button>
            <button
              type="button"
              onClick={onOpenPaths}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-zinc-300 bg-white px-2.5 font-mono text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              {detectedAgents.length}/{AGENT_ORDER.length}
            </button>
          </div>
        </div>

        {/* Horizontal Scrollable Agent Chips */}
        <div
          role="tablist"
          aria-label="Coding agents"
          className="flex items-center gap-1.5 overflow-x-auto pb-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeAgent === "all"}
            onClick={() => onSelectAgent("all")}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              activeAgent === "all"
                ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950"
                : "border-zinc-200 bg-white text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            All ({scan.sessions.length.toLocaleString()})
          </button>
          {AGENT_ORDER.map((id) => {
            const meta = AGENT_META[id];
            const info = scan.agents[id];
            const Icon = meta.icon;
            const active = activeAgent === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectAgent(id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  active
                    ? meta.activeNavClass
                    : info.available
                    ? "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    : "border-zinc-200/70 bg-zinc-50/70 text-zinc-400 dark:border-zinc-800/70 dark:bg-zinc-950/60 dark:text-zinc-500"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{meta.shortLabel}</span>
                <span className="font-mono text-[10px] opacity-75">
                  {info.sessionCount.toLocaleString()}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Desktop Adaptive Sticky Left Sidebar (lg+) */}
      <aside
        aria-label="Workspace navigation"
        className={`hidden shrink-0 lg:block ${
          collapsed ? "w-[68px]" : "w-[244px]"
        } transition-[width] duration-200`}
      >
        <div
          className={`sticky top-[4.5rem] flex max-h-[calc(100vh-5.5rem)] flex-col rounded-xl border border-zinc-200 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none ${
            collapsed ? "overflow-visible" : "overflow-hidden"
          }`}
        >
          {/* Top Views + Collapse Toggle */}
          <div className="border-b border-zinc-200/80 p-2 dark:border-zinc-800/80">
            <div
              className={`mb-1.5 flex items-center ${
                collapsed ? "justify-center" : "justify-between px-1.5"
              }`}
            >
              {!collapsed && (
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                  Workspace
                </span>
              )}
              <button
                type="button"
                onClick={onToggleCollapse}
                title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                {collapsed ? (
                  <PanelLeftOpen className="h-3.5 w-3.5" />
                ) : (
                  <PanelLeftClose className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            <div className="space-y-1">
              <button
                type="button"
                onClick={() => onSelectView("sessions")}
                title="Sessions view"
                className={`flex w-full items-center rounded-lg px-2 py-1.5 text-[13px] font-medium transition ${
                  collapsed ? "justify-center" : "justify-between gap-2"
                } ${
                  viewMode === "sessions"
                    ? "bg-zinc-900 text-white shadow-2xs dark:bg-zinc-100 dark:text-zinc-950"
                    : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <List className="h-4 w-4 shrink-0" />
                  {!collapsed && <span>Sessions</span>}
                </span>
                {!collapsed && (
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] leading-none tabular-nums ${
                      viewMode === "sessions"
                        ? "bg-white/15 text-white dark:bg-zinc-950/15 dark:text-zinc-950"
                        : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                    }`}
                  >
                    {scan.sessions.length.toLocaleString()}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => onSelectView("projects")}
                title="Clean by Project view"
                className={`flex w-full items-center rounded-lg px-2 py-1.5 text-[13px] font-medium transition ${
                  collapsed ? "justify-center" : "justify-between gap-2"
                } ${
                  viewMode === "projects"
                    ? "bg-amber-600 text-white shadow-2xs dark:bg-amber-500 dark:text-zinc-950"
                    : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <FolderKanban className="h-4 w-4 shrink-0" />
                  {!collapsed && <span>Projects</span>}
                </span>
                {!collapsed && (
                  <span className="inline-flex items-center gap-1">
                    {missingProjectCount > 0 && viewMode !== "projects" && (
                      <span
                        title={`${missingProjectCount} project folders missing on disk`}
                        className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[10px] font-semibold leading-none text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                      >
                        {missingProjectCount}!
                      </span>
                    )}
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] leading-none tabular-nums ${
                        viewMode === "projects"
                          ? "bg-white/20 text-white dark:bg-zinc-950/15 dark:text-zinc-950"
                          : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                      }`}
                    >
                      {projectsCount}
                    </span>
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Scrollable Agents List */}
          <div
            className={`flex-1 p-2 ${
              collapsed ? "overflow-visible" : "overflow-y-auto"
            }`}
          >
            {!collapsed && (
              <div className="mb-1.5 flex items-center justify-between px-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                <span>Agents</span>
                <span className="font-mono font-normal normal-case tabular-nums">
                  {detectedAgents.length}/{AGENT_ORDER.length}
                </span>
              </div>
            )}

            <div role="tablist" aria-label="Coding agents" className="space-y-1">
              {/* All Agents */}
              <button
                type="button"
                role="tab"
                aria-selected={activeAgent === "all"}
                title={`All Agents · ${scan.sessions.length.toLocaleString()} sessions · ${formatBytes(
                  totalBytes
                )}`}
                onClick={() => onSelectAgent("all")}
                className={`group relative flex w-full items-center rounded-lg px-2 py-2 text-left transition ${
                  collapsed ? "justify-center" : "gap-2.5"
                } ${
                  activeAgent === "all"
                    ? "bg-zinc-100 text-zinc-950 ring-1 ring-zinc-300 dark:bg-zinc-800 dark:text-zinc-50 dark:ring-zinc-700"
                    : "text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800/50"
                }`}
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-zinc-200/80 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                  <LayoutGrid className="h-3.5 w-3.5" />
                </span>
                {collapsed && (
                  <span className="pointer-events-none absolute left-full top-1/2 z-40 ml-2 -translate-y-1/2 whitespace-nowrap rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-800 opacity-0 shadow-md transition-opacity duration-100 group-hover:opacity-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100">
                    All Agents{" "}
                    <span className="ml-1 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                      {scan.sessions.length.toLocaleString()} · {formatBytes(totalBytes)}
                    </span>
                  </span>
                )}
                {!collapsed && (
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-[13px] font-semibold">
                        All Agents
                      </span>
                      <span className="font-mono text-[11px] font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
                        {formatBytes(totalBytes)}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[10.5px] tabular-nums text-zinc-500 dark:text-zinc-400">
                      {scan.sessions.length.toLocaleString()} sessions
                    </div>
                  </div>
                )}
              </button>

              {/* Detected Agents */}
              {detectedAgents.map((id) => {
                const meta = AGENT_META[id];
                const info = scan.agents[id];
                const Icon = meta.icon;
                const active = activeAgent === id;
                const live = isLiveAgent(id);
                const sharePct =
                  totalBytes > 0
                    ? Math.max(
                        info.totalBytes > 0 ? 3 : 0,
                        Math.round((info.totalBytes / totalBytes) * 100)
                      )
                    : 0;

                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    title={`${meta.label} · ${info.sessionCount.toLocaleString()} sessions · ${formatBytes(
                      info.totalBytes
                    )}`}
                    onClick={() => onSelectAgent(id)}
                    className={`group relative flex w-full items-center rounded-lg px-2 py-2 text-left transition ${
                      collapsed ? "justify-center" : "gap-2.5"
                    } ${
                      active
                        ? meta.activeNavClass
                        : "text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800/50"
                    }`}
                  >
                    <span
                      className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${meta.iconBadgeClass}`}
                    >
                      <Icon className="h-3.5 w-3.5" strokeWidth={2} />
                      {live && (
                        <span
                          title="Running or active session detected"
                          className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-zinc-900"
                        />
                      )}
                    </span>
                    {collapsed && (
                      <span className="pointer-events-none absolute left-full top-1/2 z-40 ml-2 -translate-y-1/2 whitespace-nowrap rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-800 opacity-0 shadow-md transition-opacity duration-100 group-hover:opacity-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100">
                        {meta.label}{" "}
                        <span className="ml-1 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                          {info.sessionCount.toLocaleString()} · {formatBytes(info.totalBytes)}
                        </span>
                      </span>
                    )}
                    {!collapsed && (
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate text-[13px] font-medium">
                            {meta.shortLabel}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] tabular-nums opacity-85">
                            {formatBytes(info.totalBytes)}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-2">
                          <div className="h-1 flex-1 overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800">
                            <div
                              style={{ width: `${sharePct}%` }}
                              className={`h-full rounded-full ${meta.barClass}`}
                            />
                          </div>
                          <span className="shrink-0 font-mono text-[10px] tabular-nums text-zinc-500 dark:text-zinc-400">
                            {info.sessionCount.toLocaleString()}
                          </span>
                        </div>
                      </div>
                    )}
                  </button>
                );
              })}

              {/* Undetected Agents (muted / collapsible) */}
              {undetectedAgents.length > 0 && !collapsed && (
                <div className="pt-1.5">
                  <button
                    type="button"
                    onClick={() => setShowUnavailable((v) => !v)}
                    className="flex w-full items-center justify-between rounded-md px-1.5 py-1 text-[11px] font-medium text-zinc-400 transition hover:text-zinc-600 dark:text-zinc-500 dark:hover:text-zinc-300"
                  >
                    <span>Not detected ({undetectedAgents.length})</span>
                    <ChevronDown
                      className={`h-3 w-3 transition-transform ${
                        showUnavailable ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  {showUnavailable && (
                    <div className="mt-1 space-y-0.5">
                      {undetectedAgents.map((id) => {
                        const meta = AGENT_META[id];
                        const Icon = meta.icon;
                        const active = activeAgent === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => onSelectAgent(id)}
                            className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                              active
                                ? meta.activeNavClass
                                : "text-zinc-400 hover:bg-zinc-50 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-800/50 dark:hover:text-zinc-300"
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5 shrink-0 opacity-75" />
                            <span className="truncate">{meta.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Sidebar Footer Actions */}
          <div className="space-y-1 border-t border-zinc-200/80 p-2 dark:border-zinc-800/80">
            <button
              type="button"
              onClick={() =>
                onOpenMaintenance(
                  activeAgent === "all" ? "opencode" : activeAgent
                )
              }
              title="Storage maintenance, compaction, and safety backups"
              className={`flex w-full items-center rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/80 ${
                collapsed ? "justify-center" : "justify-between gap-2"
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Wrench className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                {!collapsed && <span>Maintenance</span>}
              </span>
              {!collapsed && (
                <span className="truncate font-mono text-[10.5px] tabular-nums text-amber-700 dark:text-amber-300">
                  {totalReclaim > 0
                    ? formatBytes(totalReclaim)
                    : totalBackups > 0
                    ? `${totalBackups} bkp`
                    : ""}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenPaths}
              title="Configure agent storage directories"
              className={`flex w-full items-center rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100 ${
                collapsed ? "justify-center" : "justify-between gap-2"
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-75" />
                {!collapsed && <span>Storage Paths</span>}
              </span>
              {!collapsed && (
                <span className="font-mono text-[10.5px] tabular-nums text-zinc-400">
                  {detectedAgents.length}/{AGENT_ORDER.length}
                </span>
              )}
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
