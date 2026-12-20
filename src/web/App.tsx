import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Cpu,
  FolderKanban,
  FolderOpen,
  LayoutGrid,
  Layers,
  List,
  Loader2,
  Moon,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sun,
  Terminal,
  X,
} from "lucide-react";
import { filterSessions } from "../shared/filter.js";
import {
  getSessionProjectKey,
  groupSessionsByProject,
  sortProjects,
} from "../shared/projects.js";
import {
  clearSelectionState,
  createSelectionState,
  deselectKeysInView,
  invertSelectionKeys,
  moveSelectionCursor,
  pruneSelectionState,
  selectKeysInView,
  selectRangeTo,
  toggleSingleSelection,
  type SelectionState,
} from "../shared/selection.js";
import type {
  AgentId,
  DeleteMode,
  FilterParams,
  MaintenanceAction,
  ScanResponse,
  SessionDetail,
  SortField,
  StorageSource,
} from "../shared/types.js";
import {
  fetchBootstrap,
  fetchRunningProcesses,
  fetchScan,
  fetchSessionDetail,
  postDeleteBackups,
  postDeleteSessions,
  postMaintenance,
  type DirParams,
} from "./api.js";
import { DeleteModal } from "./components/DeleteModal.js";
import { FilterBar } from "./components/FilterBar.js";
import { MaintenanceModal } from "./components/MaintenanceModal.js";
import { ProjectsTable } from "./components/ProjectsTable.js";
import { SessionPeekDrawer } from "./components/SessionPeekDrawer.js";
import { SessionTable } from "./components/SessionTable.js";
import { StorageOverviewCards } from "./components/StorageOverview.js";
import { formatBytes, shortenPath } from "./utils/format.js";

const INITIAL_FILTER: FilterParams = {
  sources: [],
  dateMode: "all",
  dateField: "timeUpdated",
  days: 7,
  dateFrom: null,
  dateTo: null,
  invertDateRange: false,
  project: null,
  search: "",
  roleFilter: "all",
  archivedFilter: "all",
  onlyLegacyDuplicates: false,
  minBytes: null,
  sortBy: "timeUpdated",
  sortDir: "desc",
};

interface Notice {
  kind: "success" | "error";
  title: string;
  detail?: string;
}

type Theme = "dark" | "light";
type AgentTab = "all" | AgentId;
type WorkspaceView = "sessions" | "projects";

function getInitialTheme(): Theme {
  if (typeof window === "undefined") return "dark";
  try {
    const saved =
      window.localStorage.getItem("trajprune-theme") ??
      window.localStorage.getItem("ac-theme") ??
      window.localStorage.getItem("occ-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore storage errors
  }
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function App() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [activeAgent, setActiveAgent] = useState<AgentTab>("all");
  const [viewMode, setViewMode] = useState<WorkspaceView>("sessions");

  const [opencodeDir, setOpencodeDir] = useState("");
  const [claudeDir, setClaudeDir] = useState("");
  const [codexDir, setCodexDir] = useState("");
  const [defaultDirs, setDefaultDirs] = useState({
    opencode: "",
    claude: "",
    codex: "",
  });
  const [opencodeDirInput, setOpencodeDirInput] = useState("");
  const [claudeDirInput, setClaudeDirInput] = useState("");
  const [codexDirInput, setCodexDirInput] = useState("");
  const [pathsPanelOpen, setPathsPanelOpen] = useState(false);
  const [demoMode, setDemoMode] = useState(false);

  const [scan, setScan] = useState<ScanResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanError, setScanError] = useState<string | null>(null);

  const [filter, setFilter] = useState<FilterParams>(INITIAL_FILTER);
  const [selection, setSelection] = useState<SelectionState>(() =>
    createSelectionState()
  );
  const [shiftHeld, setShiftHeld] = useState(false);

  const selectedKeys = selection.selected;

  const [peekKey, setPeekKey] = useState<string | null>(null);
  const [peekDetail, setPeekDetail] = useState<SessionDetail | null>(null);
  const [peekLoading, setPeekLoading] = useState(false);
  const [peekError, setPeekError] = useState<string | null>(null);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteTargetKeys, setDeleteTargetKeys] = useState<Set<string> | null>(
    null
  );
  const [deleteInitialMode, setDeleteInitialMode] =
    useState<DeleteMode>("delete");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);
  const [maintenanceAgent, setMaintenanceAgent] = useState<AgentId>("opencode");
  const [maintenanceBusy, setMaintenanceBusy] =
    useState<MaintenanceAction | null>(null);
  const [backupsBusy, setBackupsBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      window.localStorage.setItem("trajprune-theme", theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const loadWorkspace = useCallback(async (dirs?: DirParams) => {
    setLoading(true);
    setScanError(null);
    try {
      const result = await fetchScan(dirs);
      setScan(result);
      setOpencodeDir(result.overview.dataDir);
      setOpencodeDirInput(result.overview.dataDir);
      setClaudeDir(result.claudeOverview.dataDir);
      setClaudeDirInput(result.claudeOverview.dataDir);
      setCodexDir(result.codexOverview.dataDir);
      setCodexDirInput(result.codexOverview.dataDir);
      const validKeys = new Set(result.sessions.map((s) => s.key));
      setSelection((prev) => pruneSelectionState(prev, validKeys));
      setPeekKey((prev) => (prev && validKeys.has(prev) ? prev : null));
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const boot = await fetchBootstrap();
        setDemoMode(boot.demoMode);
        const oc = boot.opencodeDir || boot.dataDir;
        const cc = boot.claudeDir || boot.defaultClaudeDir;
        const cx = boot.codexDir || boot.defaultCodexDir;
        setDefaultDirs({
          opencode: boot.defaultOpencodeDir || boot.defaultDataDir,
          claude: boot.defaultClaudeDir,
          codex: boot.defaultCodexDir,
        });
        setOpencodeDir(oc);
        setOpencodeDirInput(oc);
        setClaudeDir(cc);
        setClaudeDirInput(cc);
        setCodexDir(cx);
        setCodexDirInput(cx);
        if (boot.initialProject) {
          setFilter((prev) => ({ ...prev, project: boot.initialProject! }));
        }
        await loadWorkspace({ opencodeDir: oc, claudeDir: cc, codexDir: cx });
      } catch (err) {
        setScanError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    })();
  }, [loadWorkspace]);

  // Load peek detail whenever peekKey changes
  useEffect(() => {
    if (!peekKey || (!opencodeDir && !claudeDir && !codexDir)) {
      setPeekDetail(null);
      setPeekError(null);
      return;
    }
    let cancelled = false;
    setPeekLoading(true);
    setPeekError(null);
    fetchSessionDetail(peekKey, { opencodeDir, claudeDir, codexDir })
      .then((detail) => {
        if (!cancelled) setPeekDetail(detail);
      })
      .catch((err) => {
        if (!cancelled) {
          setPeekError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setPeekLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [peekKey, opencodeDir, claudeDir, codexDir]);

  const handleSelectAgent = (next: AgentTab) => {
    setActiveAgent(next);
    setFilter((prev) => {
      // Clear project filter if the selected project doesn't exist in the target agent tab
      let nextProject = prev.project ?? null;
      if (nextProject && scan && next !== "all") {
        const existsInTarget = scan.sessions.some(
          (s) => s.agent === next && getSessionProjectKey(s) === nextProject
        );
        if (!existsInTarget) nextProject = null;
      }
      return {
        ...prev,
        project: nextProject,
        sources: [],
        onlyLegacyDuplicates:
          next === "opencode" || next === "all"
            ? prev.onlyLegacyDuplicates
            : false,
        roleFilter:
          next === "claude-code"
            ? "all"
            : next === "opencode" && prev.roleFilter === "guardian"
            ? "all"
            : prev.roleFilter,
        archivedFilter: next === "claude-code" ? "all" : prev.archivedFilter,
      };
    });
  };

  const agentScopedSessions = useMemo(() => {
    if (!scan) return [];
    if (activeAgent === "all") return scan.sessions;
    return scan.sessions.filter((s) => s.agent === activeAgent);
  }, [scan, activeAgent]);

  const scopedProjects = useMemo(() => {
    return sortProjects(
      groupSessionsByProject(
        agentScopedSessions,
        scan?.projectDirectoryExists
      ),
      "totalBytes",
      "desc"
    );
  }, [agentScopedSessions, scan?.projectDirectoryExists]);

  const effectiveFilter = useMemo<FilterParams>(
    () => ({
      ...filter,
      agents: activeAgent === "all" ? undefined : [activeAgent],
    }),
    [filter, activeAgent]
  );

  const filteredSessions = useMemo(() => {
    if (!scan) return [];
    return filterSessions(scan.sessions, effectiveFilter);
  }, [scan, effectiveFilter]);

  // Projects view groups all sessions matching active agent/date/role/size/search filters
  // (ignoring only the single-project dropdown filter so all matching projects stay visible).
  const projectsViewSummaries = useMemo(() => {
    if (!scan) return [];
    const baseSessions = filterSessions(scan.sessions, {
      ...effectiveFilter,
      project: null,
    });
    return sortProjects(
      groupSessionsByProject(baseSessions, scan.projectDirectoryExists),
      "totalBytes",
      "desc"
    );
  }, [scan, effectiveFilter]);

  const missingProjectCount = useMemo(
    () =>
      projectsViewSummaries.filter((p) => p.directoryExists === false).length,
    [projectsViewSummaries]
  );

  const hasActiveNonProjectFilters = useMemo(
    () =>
      Boolean(
        (filter.dateMode && filter.dateMode !== "all") ||
          (filter.sources && filter.sources.length > 0) ||
          filter.search?.trim() ||
          (filter.roleFilter && filter.roleFilter !== "all") ||
          (filter.archivedFilter && filter.archivedFilter !== "all") ||
          filter.onlyLegacyDuplicates ||
          filter.minBytes
      ),
    [filter]
  );

  const orderedFilteredKeys = useMemo(
    () => filteredSessions.map((s) => s.key),
    [filteredSessions]
  );

  const tableFilterKey = useMemo(
    () =>
      JSON.stringify([
        activeAgent,
        filter.sources,
        filter.dateMode,
        filter.dateField,
        filter.days,
        filter.dateFrom,
        filter.dateTo,
        filter.invertDateRange,
        filter.project,
        filter.search,
        filter.roleFilter,
        filter.archivedFilter,
        filter.onlyLegacyDuplicates,
        filter.minBytes,
      ]),
    [activeAgent, filter]
  );

  // Track Shift key state for live range-selection preview and text-select prevention
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Shift") setShiftHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Shift") setShiftHeld(false);
    };
    const onBlur = () => setShiftHeld(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  // Keyboard navigation & Shift-range selection across the session table
  useEffect(() => {
    if (deleteOpen || maintenanceOpen || viewMode !== "sessions") return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (isEditable) return;

      const isInteractiveControl =
        target && (target.tagName === "BUTTON" || target.tagName === "A");

      if (e.key === "Escape") {
        if (pathsPanelOpen) {
          setPathsPanelOpen(false);
        } else if (peekKey) {
          setPeekKey(null);
        } else if (selection.selected.size > 0) {
          setSelection((prev) => clearSelectionState(prev));
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        if (orderedFilteredKeys.length === 0) return;
        e.preventDefault();
        setSelection((prev) => selectKeysInView(prev, orderedFilteredKeys));
        return;
      }

      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (orderedFilteredKeys.length === 0) return;
        e.preventDefault();
        const dir = e.key === "ArrowDown" ? "down" : "up";
        const nextSel = moveSelectionCursor(
          selection,
          dir,
          e.shiftKey,
          orderedFilteredKeys,
          peekKey
        );
        setSelection(nextSel);
        if (!e.shiftKey && peekKey && nextSel.focusKey) {
          setPeekKey(nextSel.focusKey);
        }
        return;
      }

      if (
        (e.key === " " && !isInteractiveControl) ||
        (e.key.toLowerCase() === "x" && !e.metaKey && !e.ctrlKey && !e.altKey)
      ) {
        const activeKey =
          selection.focusKey ?? peekKey ?? orderedFilteredKeys[0] ?? null;
        if (!activeKey) return;
        e.preventDefault();
        setSelection((prev) =>
          e.shiftKey
            ? selectRangeTo(prev, activeKey, orderedFilteredKeys, peekKey)
            : toggleSingleSelection(prev, activeKey)
        );
        return;
      }

      if (e.key === "Enter" && !isInteractiveControl && selection.focusKey) {
        e.preventDefault();
        setPeekKey(selection.focusKey);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    deleteOpen,
    maintenanceOpen,
    viewMode,
    pathsPanelOpen,
    peekKey,
    selection,
    orderedFilteredKeys,
  ]);

  const handleToggleSelect = (
    key: string,
    shiftKey: boolean,
    orderedKeys: string[]
  ) => {
    setSelection((prev) =>
      shiftKey
        ? selectRangeTo(prev, key, orderedKeys, prev.focusKey ?? peekKey)
        : toggleSingleSelection(prev, key)
    );
  };

  const handleRowClick = (
    key: string,
    modifiers: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean },
    orderedKeys: string[]
  ) => {
    if (modifiers.shiftKey) {
      setSelection((prev) =>
        selectRangeTo(prev, key, orderedKeys, prev.focusKey ?? peekKey)
      );
      return;
    }
    if (modifiers.metaKey || modifiers.ctrlKey) {
      setSelection((prev) => toggleSingleSelection(prev, key));
      return;
    }
    setSelection((prev) => ({ ...prev, focusKey: key }));
    setPeekKey(key);
  };

  const handleSort = (field: SortField) => {
    setFilter((prev) => {
      if (prev.sortBy === field) {
        return { ...prev, sortDir: prev.sortDir === "asc" ? "desc" : "asc" };
      }
      return {
        ...prev,
        sortBy: field,
        sortDir: field === "title" ? "asc" : "desc",
      };
    });
  };

  const handleToggleOverviewSource = (src: StorageSource) => {
    setFilter((prev) => {
      const cur = prev.sources ?? [];
      if (cur.length === 1 && cur[0] === src) {
        return { ...prev, sources: [] };
      }
      return { ...prev, sources: [src] };
    });
  };

  const handleOpenMaintenance = (agent?: AgentId) => {
    setMaintenanceAgent(
      agent ?? (activeAgent === "all" ? "opencode" : activeAgent)
    );
    setMaintenanceOpen(true);
  };

  const handleRecheckProcesses = async () => {
    try {
      const res = await fetchRunningProcesses({ claudeDir });
      const activeSet = new Set(res.activeClaudeSessionIds);
      setScan((prev) =>
        prev
          ? {
              ...prev,
              overview: {
                ...prev.overview,
                runningProcesses: res.opencodeProcesses,
              },
              claudeOverview: {
                ...prev.claudeOverview,
                runningProcesses: res.claudeProcesses,
                activeSessionIds: res.activeClaudeSessionIds,
              },
              codexOverview: {
                ...prev.codexOverview,
                runningProcesses: res.codexProcesses,
              },
              agents: {
                ...prev.agents,
                opencode: {
                  ...prev.agents.opencode,
                  runningCount: res.opencodeProcesses.length,
                },
                "claude-code": {
                  ...prev.agents["claude-code"],
                  runningCount: res.claudeProcesses.length,
                },
                codex: {
                  ...prev.agents.codex,
                  runningCount: res.codexProcesses.length,
                },
              },
              sessions: prev.sessions.map((s) =>
                s.agent === "claude-code"
                  ? { ...s, isActive: activeSet.has(s.id) }
                  : s
              ),
            }
          : prev
      );
    } catch {
      // ignore
    }
  };

  const activeDeleteKeys = deleteTargetKeys ?? selectedKeys;

  const handleConfirmDelete = async (opts: {
    mode: DeleteMode;
    includeChildren: boolean;
    createBackup: boolean;
    vacuumAfter: boolean;
    cleanHistoryJsonl: boolean;
    cleanVisualizations: boolean;
    forceWhileRunning: boolean;
  }) => {
    setDeleteBusy(true);
    try {
      const res = await postDeleteSessions(
        {
          keys: Array.from(activeDeleteKeys),
          ...opts,
        },
        { opencodeDir, claudeDir, codexDir }
      );
      const dbSaved = Math.max(0, res.dbBytesBefore - res.dbBytesAfter);
      const totalSaved =
        dbSaved +
        res.jsonBytesFreed +
        (res.claudeBytesFreed ?? 0) +
        (res.codexBytesFreed ?? 0);
      const verb = res.mode === "prune_bloat" ? "Pruned bloat from" : "Removed";
      const parts: string[] = [
        `${verb} ${res.deletedKeys.length} session${
          res.deletedKeys.length === 1 ? "" : "s"
        }`,
      ];
      if (res.eventsRemoved > 0) {
        parts.push(`${res.eventsRemoved.toLocaleString()} event rows`);
      }
      if (res.rowsRemoved > 0) {
        parts.push(`${res.rowsRemoved.toLocaleString()} DB rows`);
      }
      if (res.filesRemoved > 0) {
        parts.push(`${res.filesRemoved.toLocaleString()} files`);
      }
      if (totalSaved > 0) {
        parts.push(`${formatBytes(totalSaved)} freed on disk`);
      }
      const backupNotes = [
        res.backupPath,
        res.claudeBackupPath,
        res.codexBackupPath,
      ]
        .filter(
          (v, idx, arr): v is string => Boolean(v) && arr.indexOf(v) === idx
        )
        .map((p) => `Backup saved to ${p}`);
      setNotice({
        kind: "success",
        title: parts.join(" · "),
        detail:
          backupNotes.length > 0
            ? backupNotes.join(" · ")
            : res.vacuumRan
            ? "SQLite VACUUM completed."
            : res.warnings.length > 0
            ? res.warnings.join(" · ")
            : undefined,
      });
      setDeleteOpen(false);
      if (deleteTargetKeys === null) {
        setSelection((prev) => clearSelectionState(prev));
      }
      setDeleteTargetKeys(null);
      await loadWorkspace({ opencodeDir, claudeDir, codexDir });
    } catch (err) {
      setNotice({
        kind: "error",
        title:
          opts.mode === "prune_bloat"
            ? "Failed to prune Claude Code bloat"
            : "Failed to remove sessions",
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleRunMaintenance = async (
    action: MaintenanceAction,
    createBackup: boolean,
    forceWhileRunning = false
  ) => {
    setMaintenanceBusy(action);
    try {
      const res = await postMaintenance(
        { action, createBackup, forceWhileRunning },
        { opencodeDir, claudeDir, codexDir }
      );
      setNotice({
        kind: "success",
        title: `${res.message}${
          res.bytesFreed > 0 ? ` (${formatBytes(res.bytesFreed)} freed)` : ""
        }`,
        detail: res.backupPath
          ? `Backup saved to ${res.backupPath}`
          : undefined,
      });
      await loadWorkspace({ opencodeDir, claudeDir, codexDir });
    } catch (err) {
      setNotice({
        kind: "error",
        title: "Maintenance failed",
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setMaintenanceBusy(null);
    }
  };

  const handleDeleteBackups = async (names: string[], agent: AgentId) => {
    setBackupsBusy(true);
    try {
      const res = await postDeleteBackups(
        { names, agent },
        { opencodeDir, claudeDir, codexDir }
      );
      const count = res.deletedNames.length;
      setNotice({
        kind: "success",
        title: `Removed ${count} backup${count === 1 ? "" : "s"}${
          res.bytesFreed > 0 ? ` (${formatBytes(res.bytesFreed)} freed)` : ""
        }`,
        detail:
          res.warnings.length > 0 ? res.warnings.join(" · ") : undefined,
      });
      await loadWorkspace({ opencodeDir, claudeDir, codexDir });
    } catch (err) {
      setNotice({
        kind: "error",
        title: "Failed to remove backups",
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBackupsBusy(false);
    }
  };

  const selectedBytes = useMemo(() => {
    if (!scan || selectedKeys.size === 0) return 0;
    let sum = 0;
    for (const s of scan.sessions) {
      if (selectedKeys.has(s.key)) sum += s.bytes.total;
    }
    return sum;
  }, [scan, selectedKeys]);

  const opencodeRunningCount = scan?.overview.runningProcesses.length ?? 0;
  const claudeActiveCount = scan?.claudeOverview.activeSessionIds.length ?? 0;
  const codexRunningCount = scan?.codexOverview.runningProcesses.length ?? 0;
  const anyRunning =
    opencodeRunningCount > 0 || claudeActiveCount > 0 || codexRunningCount > 0;

  const runningSummaryLabel = useMemo(() => {
    const parts: string[] = [];
    if (opencodeRunningCount > 0) parts.push(`OpenCode (${opencodeRunningCount})`);
    if (claudeActiveCount > 0) parts.push(`Claude (${claudeActiveCount})`);
    if (codexRunningCount > 0) parts.push(`Codex (${codexRunningCount})`);
    return parts.join(" · ");
  }, [opencodeRunningCount, claudeActiveCount, codexRunningCount]);

  const activePathPillLabel = useMemo(() => {
    if (activeAgent === "opencode") return shortenPath(opencodeDir || null);
    if (activeAgent === "claude-code") return shortenPath(claudeDir || null);
    if (activeAgent === "codex") return shortenPath(codexDir || null);
    const availableCount = scan
      ? Object.values(scan.agents).filter((a) => a.available).length
      : 3;
    return `Paths (${availableCount}/3 detected)`;
  }, [activeAgent, opencodeDir, claudeDir, codexDir, scan]);

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 transition-colors duration-200 dark:bg-zinc-950 dark:text-zinc-100">
      {/* Sleek Single-Row Top Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-200/90 bg-white/85 backdrop-blur-md dark:border-zinc-800/80 dark:bg-zinc-950/85">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500/20 to-indigo-500/15 text-amber-600 ring-1 ring-amber-500/30 dark:from-amber-500/20 dark:to-indigo-500/15 dark:text-amber-400 dark:ring-amber-400/25">
              <Layers className="h-[18px] w-[18px]" strokeWidth={2} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
                  TrajPrune
                </h1>
                {demoMode && (
                  <span className="rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300">
                    DEMO
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Inspect, filter, and safely prune OpenCode, Claude Code &amp;
                Codex sessions
              </p>
            </div>
          </div>

          {/* Right Utilities: Collapsible Storage Paths + Refresh + Theme + Running Guard */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPathsPanelOpen((v) => !v)}
              aria-expanded={pathsPanelOpen}
              title="Configure OpenCode, Claude Code, and Codex storage directories"
              className={`inline-flex h-8.5 items-center gap-1.5 rounded-lg border px-2.5 font-mono text-xs transition active:scale-[0.98] ${
                pathsPanelOpen
                  ? "border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-500/50 dark:bg-amber-500/15 dark:text-amber-200"
                  : "border-zinc-300 bg-white text-zinc-700 shadow-2xs hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:shadow-none dark:hover:bg-zinc-800"
              }`}
            >
              <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-75" />
              <span className="max-w-[200px] truncate">
                {activePathPillLabel}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 opacity-60 transition-transform duration-150 ${
                  pathsPanelOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            <button
              type="button"
              onClick={() =>
                loadWorkspace({ opencodeDir, claudeDir, codexDir })
              }
              disabled={loading}
              title="Rescan all agent storage directories"
              aria-label="Rescan all agent storage directories"
              className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-lg border border-zinc-300 bg-white text-zinc-600 shadow-2xs transition hover:bg-zinc-100 hover:text-zinc-900 active:scale-[0.97] disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:shadow-none dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              />
            </button>

            <div className="hidden h-5 w-px bg-zinc-200 dark:bg-zinc-800 sm:block" />

            {/* Segmented Light / Dark Switcher */}
            <div
              role="group"
              aria-label="Color theme"
              className="inline-flex h-8.5 items-center rounded-lg border border-zinc-200 bg-zinc-100/90 p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
            >
              <button
                type="button"
                onClick={() => setTheme("light")}
                aria-pressed={theme === "light"}
                title="Light theme"
                aria-label="Light theme"
                className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition ${
                  theme === "light"
                    ? "bg-white text-amber-600 shadow-xs"
                    : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                }`}
              >
                <Sun className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
              <button
                type="button"
                onClick={() => setTheme("dark")}
                aria-pressed={theme === "dark"}
                title="Dark theme"
                aria-label="Dark theme"
                className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition ${
                  theme === "dark"
                    ? "bg-zinc-800 text-amber-400 shadow-xs"
                    : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                }`}
              >
                <Moon className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            </div>

            <button
              type="button"
              onClick={handleRecheckProcesses}
              title="Click to re-check running OpenCode, Claude Code, and Codex processes"
              className={`inline-flex h-8.5 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition active:scale-[0.98] ${
                anyRunning
                  ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100/80 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/15"
                  : "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/80 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300 dark:hover:bg-emerald-500/15"
              }`}
            >
              {anyRunning ? (
                <>
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500 dark:bg-amber-400" />
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>{runningSummaryLabel}</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>Safe to edit</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Collapsible Storage Paths Configuration Bar */}
        {pathsPanelOpen && (
          <div className="animate-occ-slide-down border-t border-zinc-200/90 bg-zinc-50/95 dark:border-zinc-800/80 dark:bg-zinc-900/90">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setPathsPanelOpen(false);
                loadWorkspace({
                  opencodeDir: opencodeDirInput,
                  claudeDir: claudeDirInput,
                  codexDir: codexDirInput,
                });
              }}
              className="mx-auto max-w-[1600px] px-4 py-3.5 sm:px-5"
            >
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <label className="block">
                  <span className="mb-1 flex items-center justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          scan?.agents.opencode.available
                            ? "bg-emerald-500"
                            : "bg-zinc-400"
                        }`}
                      />
                      OpenCode Directory
                    </span>
                    <span className="font-mono text-[10px] text-zinc-500">
                      --opencode-dir
                    </span>
                  </span>
                  <input
                    type="text"
                    value={opencodeDirInput}
                    onChange={(e) => setOpencodeDirInput(e.target.value)}
                    placeholder="~/.local/share/opencode"
                    className="h-8.5 w-full rounded-lg border border-zinc-300 bg-white px-2.5 font-mono text-xs text-zinc-900 focus:border-emerald-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 flex items-center justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          scan?.agents["claude-code"].available
                            ? "bg-orange-500"
                            : "bg-zinc-400"
                        }`}
                      />
                      Claude Code Directory
                    </span>
                    <span className="font-mono text-[10px] text-zinc-500">
                      --claude-dir
                    </span>
                  </span>
                  <input
                    type="text"
                    value={claudeDirInput}
                    onChange={(e) => setClaudeDirInput(e.target.value)}
                    placeholder="~/.claude"
                    className="h-8.5 w-full rounded-lg border border-zinc-300 bg-white px-2.5 font-mono text-xs text-zinc-900 focus:border-orange-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 flex items-center justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          scan?.agents.codex.available
                            ? "bg-indigo-500"
                            : "bg-zinc-400"
                        }`}
                      />
                      Codex Directory
                    </span>
                    <span className="font-mono text-[10px] text-zinc-500">
                      --codex-dir
                    </span>
                  </span>
                  <input
                    type="text"
                    value={codexDirInput}
                    onChange={(e) => setCodexDirInput(e.target.value)}
                    placeholder="~/.codex"
                    className="h-8.5 w-full rounded-lg border border-zinc-300 bg-white px-2.5 font-mono text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
                  />
                </label>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setOpencodeDirInput(defaultDirs.opencode);
                    setClaudeDirInput(defaultDirs.claude);
                    setCodexDirInput(defaultDirs.codex);
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-2.5 text-xs font-medium text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset defaults
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpencodeDirInput(opencodeDir);
                    setClaudeDirInput(claudeDir);
                    setCodexDirInput(codexDir);
                    setPathsPanelOpen(false);
                  }}
                  className="h-8 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                >
                  Apply &amp; Rescan
                </button>
              </div>
            </form>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-[1600px] space-y-4 px-4 py-5 sm:px-5">
        {/* Toast Notice */}
        {notice && (
          <div
            role="status"
            className={`animate-occ-slide-down flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-[13px] shadow-xs ${
              notice.kind === "success"
                ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200"
                : "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200"
            }`}
          >
            <div className="flex items-start gap-2.5">
              {notice.kind === "success" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
              )}
              <div>
                <div className="font-semibold">{notice.title}</div>
                {notice.detail && (
                  <div className="mt-0.5 font-mono text-xs opacity-85">
                    {notice.detail}
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss notification"
              className="rounded-md p-1 opacity-70 transition hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {scanError && (
          <div className="animate-occ-slide-down rounded-xl border border-rose-300 bg-rose-50 p-4 text-[13px] text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
            <div className="font-semibold">Unable to scan agent storage</div>
            <div className="mt-1 font-mono text-xs">{scanError}</div>
          </div>
        )}

        {loading && !scan && (
          <div className="animate-occ-fade space-y-4">
            <div className="flex items-center gap-2 text-[13px] font-medium text-zinc-500 dark:text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-amber-500" />
              <span>Scanning OpenCode, Claude Code &amp; Codex storage…</span>
            </div>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/70"
                >
                  <div className="occ-skeleton h-4 w-28 rounded" />
                  <div className="occ-skeleton mt-3 h-7 w-24 rounded" />
                  <div className="occ-skeleton mt-2.5 h-3 w-40 rounded" />
                </div>
              ))}
            </div>
            <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/60">
              <div className="occ-skeleton h-8 w-full max-w-2xl rounded-lg" />
              <div className="occ-skeleton mt-3 h-8 w-full rounded-lg" />
            </div>
            <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/50">
              <div className="border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
                <div className="occ-skeleton h-5 w-64 rounded" />
              </div>
              <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
                {[0, 1, 2, 3, 4, 5].map((r) => (
                  <div key={r} className="flex items-center gap-4 px-4 py-3.5">
                    <div className="occ-skeleton h-4 w-4 rounded" />
                    <div className="flex-1 space-y-2">
                      <div className="occ-skeleton h-4 w-2/5 rounded" />
                      <div className="occ-skeleton h-3 w-1/4 rounded" />
                    </div>
                    <div className="occ-skeleton h-5 w-20 rounded-md" />
                    <div className="occ-skeleton h-4 w-16 rounded" />
                    <div className="occ-skeleton h-4 w-24 rounded" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {scan && (
          <>
            {/* 4-Tab Agent Switcher */}
            <div
              role="tablist"
              aria-label="Coding agents"
              className="flex flex-wrap items-center justify-between gap-3"
            >
              <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-zinc-200 bg-white p-1 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/80 dark:shadow-none">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeAgent === "all"}
                  onClick={() => handleSelectAgent("all")}
                  className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
                    activeAgent === "all"
                      ? "bg-zinc-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-950"
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span>All Agents</span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums ${
                      activeAgent === "all"
                        ? "bg-white/15 text-white dark:bg-zinc-900/15 dark:text-zinc-950"
                        : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                    }`}
                  >
                    {scan.sessions.length.toLocaleString()}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeAgent === "opencode"}
                  onClick={() => handleSelectAgent("opencode")}
                  className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
                    activeAgent === "opencode"
                      ? "bg-emerald-600 text-white shadow-xs dark:bg-emerald-500 dark:text-zinc-950"
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                  }`}
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>OpenCode</span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums ${
                      activeAgent === "opencode"
                        ? "bg-white/20 text-white dark:bg-zinc-950/15 dark:text-zinc-950"
                        : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                    }`}
                  >
                    {scan.agents.opencode.sessionCount.toLocaleString()} ·{" "}
                    {formatBytes(scan.agents.opencode.totalBytes)}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeAgent === "claude-code"}
                  onClick={() => handleSelectAgent("claude-code")}
                  className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
                    activeAgent === "claude-code"
                      ? "bg-orange-600 text-white shadow-xs dark:bg-orange-500 dark:text-zinc-950"
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                  }`}
                >
                  <Terminal className="h-3.5 w-3.5" />
                  <span>Claude Code</span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums ${
                      activeAgent === "claude-code"
                        ? "bg-white/20 text-white dark:bg-zinc-950/15 dark:text-zinc-950"
                        : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                    }`}
                  >
                    {scan.agents["claude-code"].sessionCount.toLocaleString()} ·{" "}
                    {formatBytes(scan.agents["claude-code"].totalBytes)}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeAgent === "codex"}
                  onClick={() => handleSelectAgent("codex")}
                  className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
                    activeAgent === "codex"
                      ? "bg-indigo-600 text-white shadow-xs dark:bg-indigo-500 dark:text-white"
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                  }`}
                >
                  <Cpu className="h-3.5 w-3.5" />
                  <span>Codex</span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums ${
                      activeAgent === "codex"
                        ? "bg-white/20 text-white"
                        : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                    }`}
                  >
                    {scan.agents.codex.sessionCount.toLocaleString()} ·{" "}
                    {formatBytes(scan.agents.codex.totalBytes)}
                  </span>
                </button>
              </div>

              {/* Workspace View Switcher: Sessions vs Projects */}
              <div
                role="tablist"
                aria-label="Workspace view"
                className="inline-flex items-center gap-1 rounded-xl border border-zinc-200 bg-white p-1 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/80 dark:shadow-none"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "sessions"}
                  onClick={() => setViewMode("sessions")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
                    viewMode === "sessions"
                      ? "bg-zinc-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-950"
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                  <span>Sessions</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "projects"}
                  onClick={() => {
                    setViewMode("projects");
                    setPeekKey(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
                    viewMode === "projects"
                      ? "bg-amber-600 text-white shadow-xs dark:bg-amber-500 dark:text-zinc-950"
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                  }`}
                >
                  <FolderKanban className="h-3.5 w-3.5" />
                  <span>Projects</span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums ${
                      viewMode === "projects"
                        ? "bg-white/20 text-white dark:bg-zinc-950/15 dark:text-zinc-950"
                        : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                    }`}
                  >
                    {projectsViewSummaries.length}
                  </span>
                  {missingProjectCount > 0 && viewMode !== "projects" && (
                    <span
                      title={`${missingProjectCount} project folder${
                        missingProjectCount === 1 ? "" : "s"
                      } missing on disk`}
                      className="rounded-md bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                    >
                      {missingProjectCount} missing
                    </span>
                  )}
                </button>
              </div>
            </div>

            <StorageOverviewCards
              activeAgent={activeAgent}
              overview={scan.overview}
              claudeOverview={scan.claudeOverview}
              codexOverview={scan.codexOverview}
              agents={scan.agents}
              activeSources={filter.sources ?? []}
              activeRoleFilter={filter.roleFilter ?? "all"}
              onSelectAgent={handleSelectAgent}
              onToggleSource={handleToggleOverviewSource}
              onToggleRoleFilter={(role) =>
                setFilter((prev) => ({ ...prev, roleFilter: role }))
              }
              onOpenMaintenance={handleOpenMaintenance}
              onFilterLegacyDuplicates={() =>
                setFilter((prev) => ({
                  ...prev,
                  onlyLegacyDuplicates: !prev.onlyLegacyDuplicates,
                }))
              }
            />

            <FilterBar
              activeAgent={activeAgent}
              filter={filter}
              projects={scopedProjects}
              migratedLegacyCount={scan.overview.migratedLegacyCount}
              codexGuardianCount={scan.codexOverview.guardianReviewCount}
              hasCodexJsonl={scan.overview.sources["codex-jsonl"].sessionCount > 0}
              onChange={setFilter}
              onReset={() => setFilter(INITIAL_FILTER)}
            />

            {/* Main Workspace: Projects View or Split Sessions Table + Peek Drawer */}
            {viewMode === "projects" ? (
              <ProjectsTable
                projects={projectsViewSummaries}
                activeProjectFilter={filter.project ?? null}
                hasActiveFilters={hasActiveNonProjectFilters}
                shiftHeld={shiftHeld}
                onInspectProject={(projectKey) => {
                  setFilter((prev) => ({ ...prev, project: projectKey }));
                  setViewMode("sessions");
                }}
                onCleanSessions={(sessionKeys, mode) => {
                  if (sessionKeys.length === 0) return;
                  setDeleteTargetKeys(new Set(sessionKeys));
                  setDeleteInitialMode(mode);
                  setDeleteOpen(true);
                }}
              />
            ) : (
              <div
                className={`grid gap-4 ${
                  peekKey ? "grid-cols-1 lg:grid-cols-12" : "grid-cols-1"
                }`}
              >
                <div className={peekKey ? "lg:col-span-7" : ""}>
                  <SessionTable
                    sessions={filteredSessions}
                    totalCount={agentScopedSessions.length}
                    filterKey={tableFilterKey}
                    selectedKeys={selectedKeys}
                    selectedBytes={selectedBytes}
                    anchorKey={selection.anchorKey}
                    focusKey={selection.focusKey}
                    anchorMode={selection.anchorMode}
                    shiftHeld={shiftHeld}
                    activePeekKey={peekKey}
                    compact={Boolean(peekKey)}
                    sortBy={filter.sortBy ?? "timeUpdated"}
                    sortDir={filter.sortDir ?? "desc"}
                    onSort={handleSort}
                    onToggleSelect={handleToggleSelect}
                    onRowClick={handleRowClick}
                    onSelectAllFiltered={() =>
                      setSelection((prev) =>
                        selectKeysInView(prev, orderedFilteredKeys)
                      )
                    }
                    onUnselectAllFiltered={() =>
                      setSelection((prev) =>
                        deselectKeysInView(prev, orderedFilteredKeys)
                      )
                    }
                    onClearSelection={() =>
                      setSelection((prev) => clearSelectionState(prev))
                    }
                    onInvertSelection={() =>
                      setSelection((prev) =>
                        invertSelectionKeys(prev, orderedFilteredKeys)
                      )
                    }
                    onPeek={(k) => {
                      setSelection((prev) => ({ ...prev, focusKey: k }));
                      setPeekKey(k);
                    }}
                    onRequestDelete={() => {
                      setDeleteTargetKeys(null);
                      setDeleteInitialMode("delete");
                      setDeleteOpen(true);
                    }}
                  />
                </div>

                {peekKey && (
                  <div className="animate-occ-drawer h-[calc(100vh-5.75rem)] lg:sticky lg:top-[4.75rem] lg:col-span-5">
                    <SessionPeekDrawer
                      detail={peekDetail}
                      loading={peekLoading}
                      error={peekError}
                      dataDir={opencodeDir}
                      claudeDir={claudeDir}
                      codexDir={codexDir}
                      selected={selectedKeys.has(peekKey)}
                      onToggleSelect={() =>
                        handleToggleSelect(
                          peekKey,
                          false,
                          filteredSessions.map((s) => s.key)
                        )
                      }
                      onPeekKey={(nextKey) => setPeekKey(nextKey)}
                      onClose={() => setPeekKey(null)}
                    />
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </main>

      {scan && (
        <>
          <DeleteModal
            open={deleteOpen}
            initialMode={deleteInitialMode}
            allSessions={scan.sessions}
            selectedKeys={activeDeleteKeys}
            opencodeRunningProcesses={scan.overview.runningProcesses}
            codexRunningProcesses={scan.codexOverview.runningProcesses}
            busy={deleteBusy}
            onRecheckProcesses={handleRecheckProcesses}
            onConfirm={handleConfirmDelete}
            onClose={() => {
              setDeleteOpen(false);
              setDeleteTargetKeys(null);
            }}
          />
          <MaintenanceModal
            open={maintenanceOpen}
            initialAgent={maintenanceAgent}
            overview={scan.overview}
            claudeOverview={scan.claudeOverview}
            codexOverview={scan.codexOverview}
            busyAction={maintenanceBusy}
            backupsBusy={backupsBusy}
            onRecheckProcesses={handleRecheckProcesses}
            onRunAction={handleRunMaintenance}
            onDeleteBackups={handleDeleteBackups}
            onClose={() => setMaintenanceOpen(false)}
          />
        </>
      )}
    </div>
  );
}
