import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  HelpCircle,
  Layers,
  Loader2,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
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
  postRestoreBackup,
  type DirParams,
} from "./api.js";
import {
  AgentSidebar,
  type AgentTab,
  type WorkspaceView,
} from "./components/AgentSidebar.js";
import { DeleteModal } from "./components/DeleteModal.js";
import { FilterBar } from "./components/FilterBar.js";
import { MaintenanceModal } from "./components/MaintenanceModal.js";
import { ProjectsTable } from "./components/ProjectsTable.js";
import { SessionPeekDrawer } from "./components/SessionPeekDrawer.js";
import { SessionTable } from "./components/SessionTable.js";
import { StorageOverviewCards } from "./components/StorageOverview.js";
import {
  StoragePathsModal,
  type AllDirsState,
} from "./components/StoragePathsModal.js";
import { ShortcutsModal } from "./components/UiPrimitives.js";
import { AGENT_ORDER } from "./utils/agents.js";
import { formatBytes, formatRelativeTime } from "./utils/format.js";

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

const EMPTY_DIRS: AllDirsState = {
  opencodeDir: "",
  claudeDir: "",
  codexDir: "",
  dshDir: "",
  cursorDir: "",
  cursorAppDir: "",
  grokDir: "",
  antigravityDir: "",
  piDir: "",
};

interface NoticeAction {
  label: string;
  onClick: () => void;
  tone?: "default" | "primary";
}

interface Notice {
  id: number;
  kind: "success" | "error";
  title: string;
  detail?: string;
  action?: NoticeAction;
}

function backupBaseName(p: string): string {
  return p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? p;
}

type Theme = "dark" | "light";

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

function getInitialSidebarCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem("trajprune-sidebar-collapsed") === "1";
  } catch {
    return false;
  }
}

export function App() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    getInitialSidebarCollapsed
  );
  const [activeAgent, setActiveAgent] = useState<AgentTab>("all");
  const [viewMode, setViewMode] = useState<WorkspaceView>("sessions");

  const [dirs, setDirs] = useState<AllDirsState>(EMPTY_DIRS);
  const [defaultDirs, setDefaultDirs] = useState<AllDirsState>(EMPTY_DIRS);
  const [pathsModalOpen, setPathsModalOpen] = useState(false);
  const [demoMode, setDemoMode] = useState(false);

  const [scan, setScan] = useState<ScanResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanError, setScanError] = useState<string | null>(null);
  const [lastScannedAt, setLastScannedAt] = useState<number | null>(null);
  const [overviewCollapsed, setOverviewCollapsed] = useState(false);

  const [filter, setFilter] = useState<FilterParams>(INITIAL_FILTER);
  const [onlySelected, setOnlySelected] = useState(false);
  const [selection, setSelection] = useState<SelectionState>(() =>
    createSelectionState()
  );
  const [shiftHeld, setShiftHeld] = useState(false);

  const selectedKeys = selection.selected;
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const noticeIdRef = useRef(0);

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
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [processChecking, setProcessChecking] = useState(false);
  const [processJustChecked, setProcessJustChecked] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const showNotice = useCallback((next: Omit<Notice, "id">) => {
    noticeIdRef.current += 1;
    setNotice({ ...next, id: noticeIdRef.current });
  }, []);

  useEffect(() => {
    if (!notice || notice.kind !== "success") return;
    const ms = notice.action ? 18000 : 8000;
    const id = notice.id;
    const timer = window.setTimeout(() => {
      setNotice((cur) => (cur?.id === id ? null : cur));
    }, ms);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (onlySelected && selectedKeys.size === 0) {
      setOnlySelected(false);
    }
  }, [onlySelected, selectedKeys.size]);

  const prevPeekOpenRef = useRef(false);
  useEffect(() => {
    const isOpen = Boolean(peekKey);
    if (isOpen && !prevPeekOpenRef.current) {
      setOverviewCollapsed(true);
    } else if (!isOpen && prevPeekOpenRef.current) {
      setOverviewCollapsed(false);
    }
    prevPeekOpenRef.current = isOpen;
  }, [peekKey]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      window.localStorage.setItem("trajprune-theme", theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        "trajprune-sidebar-collapsed",
        sidebarCollapsed ? "1" : "0"
      );
    } catch {
      // ignore
    }
  }, [sidebarCollapsed]);

  const loadWorkspace = useCallback(async (targetDirs?: DirParams) => {
    setLoading(true);
    setScanError(null);
    try {
      const result = await fetchScan(targetDirs);
      setScan(result);
      setLastScannedAt(Date.now());
      setDirs({
        opencodeDir: result.overview.dataDir,
        claudeDir: result.claudeOverview.dataDir,
        codexDir: result.codexOverview.dataDir,
        dshDir: result.deepseekOverview.dataDir,
        cursorDir: result.cursorOverview.cursorDir,
        cursorAppDir: result.cursorOverview.cursorAppDir,
        grokDir: result.cursorOverview.grokDir,
        antigravityDir: result.antigravityOverview.dataDir,
        piDir: result.piOverview.dataDir,
      });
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
        const initDirs: AllDirsState = {
          opencodeDir: boot.opencodeDir || boot.dataDir,
          claudeDir: boot.claudeDir || boot.defaultClaudeDir,
          codexDir: boot.codexDir || boot.defaultCodexDir,
          dshDir: boot.dshDir || boot.defaultDshDir,
          cursorDir: boot.cursorDir || boot.defaultCursorDir,
          cursorAppDir: boot.cursorAppDir || boot.defaultCursorAppDir,
          grokDir: boot.grokDir || boot.defaultGrokDir,
          antigravityDir: boot.antigravityDir || boot.defaultAntigravityDir,
          piDir: boot.piDir || boot.defaultPiDir,
        };
        setDefaultDirs({
          opencodeDir: boot.defaultOpencodeDir || boot.defaultDataDir,
          claudeDir: boot.defaultClaudeDir,
          codexDir: boot.defaultCodexDir,
          dshDir: boot.defaultDshDir,
          cursorDir: boot.defaultCursorDir,
          cursorAppDir: boot.defaultCursorAppDir,
          grokDir: boot.defaultGrokDir,
          antigravityDir: boot.defaultAntigravityDir,
          piDir: boot.defaultPiDir,
        });
        setDirs(initDirs);
        if (boot.initialProject) {
          setFilter((prev) => ({ ...prev, project: boot.initialProject! }));
        }
        await loadWorkspace(initDirs);
      } catch (err) {
        setScanError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    })();
  }, [loadWorkspace]);

  // Load peek detail whenever peekKey changes
  useEffect(() => {
    const hasAnyDir = Object.values(dirs).some(Boolean);
    if (!peekKey || !hasAnyDir) {
      setPeekDetail(null);
      setPeekError(null);
      return;
    }
    let cancelled = false;
    setPeekLoading(true);
    setPeekError(null);
    fetchSessionDetail(peekKey, dirs)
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
  }, [peekKey, dirs]);

  const handleSelectAgent = (next: AgentTab) => {
    setActiveAgent(next);
    setFilter((prev) => {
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
          next === "opencode" || next === "cursor" || next === "all"
            ? prev.onlyLegacyDuplicates
            : false,
        roleFilter:
          next === "claude-code" || next === "pi"
            ? "all"
            : next !== "codex" &&
              next !== "all" &&
              prev.roleFilter === "guardian"
            ? "all"
            : prev.roleFilter,
        archivedFilter:
          next === "claude-code" || next === "pi" ? "all" : prev.archivedFilter,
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
    const base = filterSessions(scan.sessions, effectiveFilter);
    if (!onlySelected) return base;
    return base.filter((s) => selectedKeys.has(s.key));
  }, [scan, effectiveFilter, onlySelected, selectedKeys]);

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
          filter.minBytes ||
          onlySelected
      ),
    [filter, onlySelected]
  );

  const hasAnyActiveFilter = Boolean(
    hasActiveNonProjectFilters || filter.project
  );

  const orderedFilteredKeys = useMemo(
    () => filteredSessions.map((s) => s.key),
    [filteredSessions]
  );

  const visibleSelectedKeys = useMemo(
    () => new Set(orderedFilteredKeys.filter((k) => selectedKeys.has(k))),
    [orderedFilteredKeys, selectedKeys]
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
        onlySelected,
      ]),
    [activeAgent, filter, onlySelected]
  );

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

  const cycleAgentTabs = useMemo<AgentTab[]>(() => {
    if (!scan) return ["all"];
    const detected = AGENT_ORDER.filter((id) => scan.agents[id]?.available);
    return ["all", ...(detected.length > 0 ? detected : AGENT_ORDER)];
  }, [scan]);

  useEffect(() => {
    if (deleteOpen || maintenanceOpen || pathsModalOpen) {
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (isEditable) {
        if (e.key === "Escape") {
          target.blur();
        }
        return;
      }

      if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      if (shortcutsOpen) return;

      const isInteractiveControl =
        target && (target.tagName === "BUTTON" || target.tagName === "A");

      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (
        e.key.toLowerCase() === "m" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        setMaintenanceAgent(activeAgent === "all" ? "opencode" : activeAgent);
        setMaintenanceOpen(true);
        return;
      }

      if (
        e.key.toLowerCase() === "p" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        setViewMode((cur) => {
          const next = cur === "sessions" ? "projects" : "sessions";
          if (next === "projects") setPeekKey(null);
          return next;
        });
        return;
      }

      if (
        (e.key === "[" || e.key === "]") &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        cycleAgentTabs.length > 1
      ) {
        e.preventDefault();
        const idx = Math.max(0, cycleAgentTabs.indexOf(activeAgent));
        const delta = e.key === "]" ? 1 : -1;
        const nextTab =
          cycleAgentTabs[
            (idx + delta + cycleAgentTabs.length) % cycleAgentTabs.length
          ];
        handleSelectAgent(nextTab);
        return;
      }

      if (viewMode !== "sessions") return;

      if (e.key === "Escape") {
        if (peekKey) {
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

      if (
        (e.metaKey || e.ctrlKey) &&
        (e.key === "Backspace" || e.key === "Delete")
      ) {
        if (selection.selected.size === 0) return;
        e.preventDefault();
        setDeleteTargetKeys(null);
        setDeleteInitialMode("delete");
        setDeleteOpen(true);
        return;
      }

      const isVimNav =
        (e.key === "j" || e.key === "k") &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey;
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || isVimNav) {
        if (orderedFilteredKeys.length === 0) return;
        e.preventDefault();
        const dir =
          e.key === "ArrowDown" || e.key === "j" ? "down" : "up";
        const useShift = !isVimNav && e.shiftKey;
        const nextSel = moveSelectionCursor(
          selection,
          dir,
          useShift,
          orderedFilteredKeys,
          peekKey
        );
        setSelection(nextSel);
        if (!useShift && peekKey && nextSel.focusKey) {
          setPeekKey(nextSel.focusKey);
        }
        return;
      }

      if (e.key === " " && !isInteractiveControl) {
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

      if (
        e.key.toLowerCase() === "x" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        const activeKey =
          selection.focusKey ?? peekKey ?? orderedFilteredKeys[0] ?? null;
        if (!activeKey) return;
        e.preventDefault();
        const toggled = toggleSingleSelection(selection, activeKey);
        const curIdx = orderedFilteredKeys.indexOf(activeKey);
        const nextFocus =
          curIdx >= 0 && curIdx + 1 < orderedFilteredKeys.length
            ? orderedFilteredKeys[curIdx + 1]
            : activeKey;
        setSelection({ ...toggled, focusKey: nextFocus });
        if (peekKey && nextFocus !== activeKey) {
          setPeekKey(nextFocus);
        }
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
    pathsModalOpen,
    shortcutsOpen,
    viewMode,
    activeAgent,
    cycleAgentTabs,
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
    setProcessChecking(true);
    try {
      const res = await fetchRunningProcesses({
        claudeDir: dirs.claudeDir,
        grokDir: dirs.grokDir,
      });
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
              deepseekOverview: {
                ...prev.deepseekOverview,
                runningProcesses: res.deepseekProcesses,
              },
              cursorOverview: {
                ...prev.cursorOverview,
                runningProcesses: res.cursorProcesses,
              },
              antigravityOverview: {
                ...prev.antigravityOverview,
                runningProcesses: res.antigravityProcesses,
              },
              piOverview: {
                ...prev.piOverview,
                runningProcesses: res.piProcesses,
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
                "deepseek-harness": {
                  ...prev.agents["deepseek-harness"],
                  runningCount: res.deepseekProcesses.length,
                },
                cursor: {
                  ...prev.agents.cursor,
                  runningCount: res.cursorProcesses.length,
                },
                antigravity: {
                  ...prev.agents.antigravity,
                  runningCount: res.antigravityProcesses.length,
                },
                pi: {
                  ...prev.agents.pi,
                  runningCount: res.piProcesses.length,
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
      setProcessJustChecked(true);
      window.setTimeout(() => setProcessJustChecked(false), 1800);
    } catch {
      // ignore
    } finally {
      setProcessChecking(false);
    }
  };

  const handleRestoreBackup = async (
    name: string,
    agent: AgentId,
    forceWhileRunning = false
  ) => {
    setRestoreBusy(true);
    try {
      const res = await postRestoreBackup(
        { name, agent, forceWhileRunning },
        dirs
      );
      showNotice({
        kind: "success",
        title: `Restored backup ${res.restoredName} (${res.filesRestored} file${
          res.filesRestored === 1 ? "" : "s"
        }${res.bytesRestored > 0 ? ` · ${formatBytes(res.bytesRestored)}` : ""})`,
        detail:
          res.warnings.length > 0
            ? res.warnings.join(" · ")
            : "Original backup snapshot was kept intact.",
      });
      await loadWorkspace(dirs);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showNotice({
        kind: "error",
        title: `Failed to restore ${name}`,
        detail: msg,
        action: /running|active|locked/i.test(msg)
          ? {
              label: "Re-check processes",
              onClick: () => void handleRecheckProcesses(),
            }
          : undefined,
      });
    } finally {
      setRestoreBusy(false);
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
    keysOverride?: string[];
  }) => {
    setDeleteBusy(true);
    try {
      const keysToDelete = opts.keysOverride ?? Array.from(activeDeleteKeys);
      const { keysOverride: _ignored, ...deleteOpts } = opts;
      const res = await postDeleteSessions(
        {
          keys: keysToDelete,
          ...deleteOpts,
        },
        dirs
      );
      const dbSaved = Math.max(0, res.dbBytesBefore - res.dbBytesAfter);
      const totalSaved =
        dbSaved +
        res.jsonBytesFreed +
        (res.claudeBytesFreed ?? 0) +
        (res.codexBytesFreed ?? 0) +
        (res.deepseekBytesFreed ?? 0) +
        (res.cursorBytesFreed ?? 0) +
        (res.antigravityBytesFreed ?? 0) +
        (res.piBytesFreed ?? 0);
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
      const createdBackups: Array<{ agent: AgentId; path: string }> = [
        res.claudeBackupPath
          ? { agent: "claude-code", path: res.claudeBackupPath }
          : null,
        res.codexBackupPath
          ? { agent: "codex", path: res.codexBackupPath }
          : null,
        res.deepseekBackupPath
          ? { agent: "deepseek-harness", path: res.deepseekBackupPath }
          : null,
        res.cursorBackupPath
          ? { agent: "cursor", path: res.cursorBackupPath }
          : null,
        res.antigravityBackupPath
          ? { agent: "antigravity", path: res.antigravityBackupPath }
          : null,
        res.piBackupPath ? { agent: "pi", path: res.piBackupPath } : null,
        res.backupPath ? { agent: "opencode", path: res.backupPath } : null,
      ].filter(
        (v, idx, arr): v is { agent: AgentId; path: string } =>
          Boolean(v) && arr.findIndex((o) => o?.path === v?.path) === idx
      );
      const backupNotes = createdBackups.map(
        (b) => `Backup saved to ${b.path}`
      );
      const noticeAction: NoticeAction | undefined =
        createdBackups.length === 1
          ? {
              label: "Restore backup",
              tone: "primary",
              onClick: () =>
                void handleRestoreBackup(
                  backupBaseName(createdBackups[0].path),
                  createdBackups[0].agent
                ),
            }
          : createdBackups.length > 1
          ? {
              label: "View backups",
              onClick: () => handleOpenMaintenance(createdBackups[0].agent),
            }
          : undefined;
      showNotice({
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
        action: noticeAction,
      });
      setDeleteOpen(false);
      if (deleteTargetKeys === null) {
        if (opts.keysOverride) {
          setSelection((prev) => deselectKeysInView(prev, keysToDelete));
        } else {
          setSelection((prev) => clearSelectionState(prev));
        }
      }
      setDeleteTargetKeys(null);
      await loadWorkspace(dirs);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showNotice({
        kind: "error",
        title:
          opts.mode === "prune_bloat"
            ? "Failed to prune Claude Code bloat"
            : "Failed to remove sessions",
        detail: msg,
        action: /running|active|locked/i.test(msg)
          ? {
              label: "Re-check processes",
              onClick: () => void handleRecheckProcesses(),
            }
          : undefined,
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
        dirs
      );
      showNotice({
        kind: "success",
        title: `${res.message}${
          res.bytesFreed > 0 ? ` (${formatBytes(res.bytesFreed)} freed)` : ""
        }`,
        detail: res.backupPath
          ? `Backup saved to ${res.backupPath}`
          : undefined,
      });
      await loadWorkspace(dirs);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showNotice({
        kind: "error",
        title: "Maintenance failed",
        detail: msg,
        action: /running|active|locked/i.test(msg)
          ? {
              label: "Re-check processes",
              onClick: () => void handleRecheckProcesses(),
            }
          : undefined,
      });
    } finally {
      setMaintenanceBusy(null);
    }
  };

  const handleDeleteBackups = async (names: string[], agent: AgentId) => {
    setBackupsBusy(true);
    try {
      const res = await postDeleteBackups({ names, agent }, dirs);
      const count = res.deletedNames.length;
      showNotice({
        kind: "success",
        title: `Removed ${count} backup${count === 1 ? "" : "s"}${
          res.bytesFreed > 0 ? ` (${formatBytes(res.bytesFreed)} freed)` : ""
        }`,
        detail:
          res.warnings.length > 0 ? res.warnings.join(" · ") : undefined,
      });
      await loadWorkspace(dirs);
    } catch (err) {
      showNotice({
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
  const deepseekRunningCount =
    scan?.deepseekOverview.runningProcesses.length ?? 0;
  const cursorRunningCount = scan?.cursorOverview.runningProcesses.length ?? 0;
  const agyRunningCount =
    (scan?.antigravityOverview.runningProcesses.length ?? 0) +
    (scan?.antigravityOverview.activeSessionIds.length ?? 0);
  const piRunningCount =
    (scan?.piOverview.runningProcesses.length ?? 0) +
    (scan?.piOverview.activeSessionIds.length ?? 0);
  const anyRunning =
    opencodeRunningCount > 0 ||
    claudeActiveCount > 0 ||
    codexRunningCount > 0 ||
    deepseekRunningCount > 0 ||
    cursorRunningCount > 0 ||
    agyRunningCount > 0 ||
    piRunningCount > 0;

  const runningSummaryLabel = useMemo(() => {
    const parts: string[] = [];
    if (opencodeRunningCount > 0) parts.push(`OpenCode (${opencodeRunningCount})`);
    if (claudeActiveCount > 0) parts.push(`Claude (${claudeActiveCount})`);
    if (codexRunningCount > 0) parts.push(`Codex (${codexRunningCount})`);
    if (deepseekRunningCount > 0) parts.push(`DSH (${deepseekRunningCount})`);
    if (cursorRunningCount > 0) parts.push(`Cursor (${cursorRunningCount})`);
    if (agyRunningCount > 0) {
      const liveCount = scan?.antigravityOverview.activeSessionIds.length ?? 0;
      parts.push(
        liveCount > 0
          ? `Antigravity (${liveCount} live)`
          : `Antigravity (${scan?.antigravityOverview.runningProcesses.length ?? 0})`
      );
    }
    if (piRunningCount > 0) {
      const liveCount = scan?.piOverview.activeSessionIds.length ?? 0;
      parts.push(
        liveCount > 0
          ? `Pi (${liveCount} live)`
          : `Pi (${scan?.piOverview.runningProcesses.length ?? 0})`
      );
    }
    return parts.join(" · ");
  }, [
    opencodeRunningCount,
    claudeActiveCount,
    codexRunningCount,
    deepseekRunningCount,
    cursorRunningCount,
    agyRunningCount,
    piRunningCount,
    scan?.antigravityOverview.activeSessionIds.length,
    scan?.antigravityOverview.runningProcesses.length,
    scan?.piOverview.activeSessionIds.length,
    scan?.piOverview.runningProcesses.length,
  ]);

  const detectedCount = scan
    ? AGENT_ORDER.filter((id) => scan.agents[id]?.available).length
    : 0;

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 transition-colors duration-200 dark:bg-zinc-950 dark:text-zinc-100">
      {/* Slim Focused Single-Row Top Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-200/90 bg-white/85 backdrop-blur-md dark:border-zinc-800/80 dark:bg-zinc-950/85">
        <div className="mx-auto flex max-w-[1720px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
          <div className="flex items-center gap-3">
            <div className="flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500/20 to-teal-500/20 text-amber-600 ring-1 ring-amber-500/30 dark:from-amber-500/20 dark:to-teal-500/20 dark:text-amber-400 dark:ring-amber-400/25">
              <Layers className="h-[17px] w-[17px]" strokeWidth={2} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
                  TrajPrune
                </h1>
                {demoMode && (
                  <span className="rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300">
                    DEMO
                  </span>
                )}
              </div>
              <p className="hidden text-xs text-zinc-500 dark:text-zinc-400 sm:block">
                Inspect, filter, and safely prune local AI coding agent
                trajectories
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Shown on compact screens; desktop uses the Sidebar Paths footer */}
            <button
              type="button"
              onClick={() => setPathsModalOpen(true)}
              title="Configure agent storage directories"
              className="hidden h-8.5 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-2.5 font-mono text-xs text-zinc-700 shadow-2xs transition hover:bg-zinc-100 active:scale-[0.98] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:shadow-none dark:hover:bg-zinc-800 sm:inline-flex lg:hidden"
            >
              <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-75" />
              <span>
                Paths ({detectedCount}/{AGENT_ORDER.length})
              </span>
            </button>

            {lastScannedAt && (
              <span
                title={`Last scanned ${new Date(lastScannedAt).toLocaleTimeString()}`}
                className="hidden font-mono text-[11px] text-zinc-400 dark:text-zinc-500 xl:inline"
              >
                {loading
                  ? "Scanning…"
                  : `Scanned ${formatRelativeTime(lastScannedAt)}`}
              </span>
            )}

            <button
              type="button"
              onClick={() => loadWorkspace(dirs)}
              disabled={loading}
              title="Rescan all agent storage directories"
              aria-label="Rescan all agent storage directories"
              className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-lg border border-zinc-300 bg-white text-zinc-600 shadow-2xs transition hover:bg-zinc-100 hover:text-zinc-900 active:scale-[0.97] disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:shadow-none dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              />
            </button>

            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              title="Keyboard shortcuts (?)"
              aria-label="Keyboard shortcuts"
              className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-lg border border-zinc-300 bg-white text-zinc-600 shadow-2xs transition hover:bg-zinc-100 hover:text-zinc-900 active:scale-[0.97] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:shadow-none dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <HelpCircle className="h-3.5 w-3.5" />
            </button>

            <div className="hidden h-5 w-px bg-zinc-200 dark:bg-zinc-800 sm:block" />

            {/* Light / Dark Switcher */}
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
              disabled={processChecking}
              title={
                anyRunning
                  ? `Running/active: ${runningSummaryLabel}. Click to re-check.`
                  : "All monitored agents idle. Click to re-check."
              }
              className={`inline-flex h-8.5 max-w-[260px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition active:scale-[0.98] disabled:opacity-70 ${
                anyRunning
                  ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100/80 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/15"
                  : "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/80 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300 dark:hover:bg-emerald-500/15"
              }`}
            >
              {processChecking ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  <span>Checking…</span>
                </>
              ) : anyRunning ? (
                <>
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500 dark:bg-amber-400" />
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{runningSummaryLabel}</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  <span>{processJustChecked ? "Verified safe" : "Safe to edit"}</span>
                </>
              )}
            </button>
          </div>
        </div>
        {loading && scan && (
          <div className="h-0.5 w-full overflow-hidden bg-zinc-200/70 dark:bg-zinc-800/70">
            <div className="h-full w-1/2 animate-pulse bg-amber-500 dark:bg-amber-400" />
          </div>
        )}
      </header>

      <main className="mx-auto max-w-[1720px] px-4 py-4 sm:px-5">
        {scanError && (
          <div className="animate-occ-slide-down mb-4 flex flex-wrap items-start justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 p-4 text-[13px] text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
            <div>
              <div className="font-semibold">Unable to scan agent storage</div>
              <div className="mt-1 font-mono text-xs">{scanError}</div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPathsModalOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-2.5 text-xs font-medium text-rose-800 transition hover:bg-rose-50 dark:border-rose-500/40 dark:bg-zinc-900 dark:text-rose-200"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Configure Paths
              </button>
              <button
                type="button"
                onClick={() => loadWorkspace(dirs)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white transition hover:bg-rose-500"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry Scan
              </button>
            </div>
          </div>
        )}

        {loading && !scan && (
          <div className="animate-occ-fade space-y-4">
            <div className="flex items-center gap-2 text-[13px] font-medium text-zinc-500 dark:text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-amber-500" />
              <span>
                Scanning OpenCode, Claude Code, Codex, DeepSeek, Cursor,
                Antigravity &amp; Pi storage…
              </span>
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
          </div>
        )}

        {scan && (
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
            {/* Scalable Adaptive Agent Navigation Sidebar (desktop) + Horizontal Strip (mobile) */}
            <AgentSidebar
              scan={scan}
              activeAgent={activeAgent}
              viewMode={viewMode}
              collapsed={sidebarCollapsed}
              projectsCount={projectsViewSummaries.length}
              missingProjectCount={missingProjectCount}
              onSelectAgent={handleSelectAgent}
              onSelectView={(next) => {
                setViewMode(next);
                if (next === "projects") setPeekKey(null);
              }}
              onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
              onOpenMaintenance={handleOpenMaintenance}
              onOpenPaths={() => setPathsModalOpen(true)}
            />

            {/* Main Content Column */}
            <div className="min-w-0 flex-1 space-y-4">
              <StorageOverviewCards
                activeAgent={activeAgent}
                overview={scan.overview}
                claudeOverview={scan.claudeOverview}
                codexOverview={scan.codexOverview}
                deepseekOverview={scan.deepseekOverview}
                cursorOverview={scan.cursorOverview}
                antigravityOverview={scan.antigravityOverview}
                piOverview={scan.piOverview}
                agents={scan.agents}
                activeSources={filter.sources ?? []}
                activeRoleFilter={filter.roleFilter ?? "all"}
                collapsed={overviewCollapsed}
                onToggleCollapsed={() => setOverviewCollapsed((v) => !v)}
                onSelectAgent={handleSelectAgent}
                onToggleSource={handleToggleOverviewSource}
                onToggleRoleFilter={(role) =>
                  setFilter((prev) => ({ ...prev, roleFilter: role }))
                }
                onOpenMaintenance={handleOpenMaintenance}
                onOpenPaths={() => setPathsModalOpen(true)}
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
                sourcesStats={scan.overview.sources}
                migratedLegacyCount={
                  activeAgent === "cursor"
                    ? scan.cursorOverview.migratedDuplicateCount
                    : activeAgent === "opencode"
                    ? scan.overview.migratedLegacyCount
                    : scan.overview.migratedLegacyCount +
                      scan.cursorOverview.migratedDuplicateCount
                }
                codexGuardianCount={scan.codexOverview.guardianReviewCount}
                hasCodexJsonl={
                  scan.overview.sources["codex-jsonl"].sessionCount > 0
                }
                selectedCount={selectedKeys.size}
                onlySelected={onlySelected}
                searchInputRef={searchInputRef}
                onToggleOnlySelected={() => setOnlySelected((v) => !v)}
                onChange={setFilter}
                onReset={() => {
                  setFilter(INITIAL_FILTER);
                  setOnlySelected(false);
                }}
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
                    peekKey ? "grid-cols-1 xl:grid-cols-12" : "grid-cols-1"
                  }`}
                >
                  <div className={peekKey ? "xl:col-span-7" : ""}>
                    <SessionTable
                      sessions={filteredSessions}
                      totalCount={agentScopedSessions.length}
                      hasActiveFilters={hasAnyActiveFilter}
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
                      onSelectPage={(pageKeys) =>
                        setSelection((prev) => selectKeysInView(prev, pageKeys))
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
                      onInspectHiddenSelection={() => {
                        setActiveAgent("all");
                        setFilter(INITIAL_FILTER);
                        setOnlySelected(true);
                        setViewMode("sessions");
                      }}
                      onResetFilters={() => {
                        setFilter(INITIAL_FILTER);
                        setOnlySelected(false);
                      }}
                      onOpenPaths={() => setPathsModalOpen(true)}
                      onOpenShortcuts={() => setShortcutsOpen(true)}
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
                    <div className="animate-occ-drawer h-[calc(100vh-5.5rem)] xl:sticky xl:top-[4.5rem] xl:col-span-5">
                      <SessionPeekDrawer
                        detail={peekDetail}
                        loading={peekLoading}
                        error={peekError}
                        dataDir={dirs.opencodeDir}
                        claudeDir={dirs.claudeDir}
                        codexDir={dirs.codexDir}
                        dshDir={dirs.dshDir}
                        cursorDir={dirs.cursorDir}
                        cursorAppDir={dirs.cursorAppDir}
                        grokDir={dirs.grokDir}
                        antigravityDir={dirs.antigravityDir}
                        piDir={dirs.piDir}
                        selected={selectedKeys.has(peekKey)}
                        onToggleSelect={() =>
                          handleToggleSelect(
                            peekKey,
                            false,
                            filteredSessions.map((s) => s.key)
                          )
                        }
                        onPeekKey={(nextKey) => setPeekKey(nextKey)}
                        onRescan={() => loadWorkspace(dirs)}
                        onClose={() => setPeekKey(null)}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Floating Non-Disruptive Toast Stack */}
      {notice && (
        <div
          role="status"
          aria-live="polite"
          className={`animate-occ-slide-down fixed right-5 bottom-5 z-50 w-[calc(100vw-2.5rem)] max-w-md rounded-xl border px-4 py-3 text-[13px] shadow-xl backdrop-blur-md ${
            notice.kind === "success"
              ? "border-emerald-300 bg-emerald-50/95 text-emerald-900 dark:border-emerald-500/40 dark:bg-zinc-900/95 dark:text-emerald-200"
              : "border-rose-300 bg-rose-50/95 text-rose-900 dark:border-rose-500/40 dark:bg-zinc-900/95 dark:text-rose-200"
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2.5">
              {notice.kind === "success" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
              )}
              <div className="min-w-0">
                <div className="font-semibold">{notice.title}</div>
                {notice.detail && (
                  <div className="mt-0.5 break-all font-mono text-[11px] opacity-85">
                    {notice.detail}
                  </div>
                )}
                {notice.action && (
                  <div className="mt-2">
                    <button
                      type="button"
                      disabled={restoreBusy || processChecking}
                      onClick={notice.action.onClick}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition active:scale-[0.98] disabled:opacity-50 ${
                        notice.action.tone === "primary"
                          ? "bg-emerald-600 text-white hover:bg-emerald-500"
                          : "border border-current/25 bg-white/70 hover:bg-white dark:bg-white/10 dark:hover:bg-white/15"
                      }`}
                    >
                      {notice.action.label}
                    </button>
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss notification"
              className="shrink-0 rounded-md p-1 opacity-70 transition hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      <ShortcutsModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />

      <StoragePathsModal
        open={pathsModalOpen}
        scan={scan}
        currentDirs={dirs}
        defaultDirs={defaultDirs}
        loading={loading}
        onApply={(next) => loadWorkspace(next)}
        onClose={() => setPathsModalOpen(false)}
      />

      {scan && (
        <>
          <DeleteModal
            open={deleteOpen}
            initialMode={deleteInitialMode}
            allSessions={scan.sessions}
            selectedKeys={activeDeleteKeys}
            visibleSelectedKeys={
              deleteTargetKeys === null ? visibleSelectedKeys : undefined
            }
            opencodeRunningProcesses={scan.overview.runningProcesses}
            codexRunningProcesses={scan.codexOverview.runningProcesses}
            deepseekRunningProcesses={scan.deepseekOverview.runningProcesses}
            cursorRunningProcesses={scan.cursorOverview.runningProcesses}
            antigravityRunningProcesses={
              scan.antigravityOverview.runningProcesses
            }
            piRunningProcesses={scan.piOverview.runningProcesses}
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
            deepseekOverview={scan.deepseekOverview}
            cursorOverview={scan.cursorOverview}
            antigravityOverview={scan.antigravityOverview}
            piOverview={scan.piOverview}
            busyAction={maintenanceBusy}
            backupsBusy={backupsBusy}
            restoreBusy={restoreBusy}
            onRecheckProcesses={handleRecheckProcesses}
            onRunAction={handleRunMaintenance}
            onDeleteBackups={handleDeleteBackups}
            onRestoreBackup={handleRestoreBackup}
            onClose={() => setMaintenanceOpen(false)}
          />
        </>
      )}
    </div>
  );
}
