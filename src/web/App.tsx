import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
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
  clearSelectionState,
  createSelectionState,
  invertSelectionKeys,
  moveSelectionCursor,
  pruneSelectionState,
  selectAllKeys,
  selectRangeTo,
  toggleSingleSelection,
  type SelectionState,
} from "../shared/selection.js";
import type {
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
} from "./api.js";
import { DeleteModal } from "./components/DeleteModal.js";
import { FilterBar } from "./components/FilterBar.js";
import { MaintenanceModal } from "./components/MaintenanceModal.js";
import { SessionPeekDrawer } from "./components/SessionPeekDrawer.js";
import { SessionTable } from "./components/SessionTable.js";
import { StorageOverviewCards } from "./components/StorageOverview.js";
import { formatBytes } from "./utils/format.js";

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

function getInitialTheme(): Theme {
  if (typeof window === "undefined") return "dark";
  try {
    const saved = window.localStorage.getItem("occ-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore storage errors
  }
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function App() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [dataDir, setDataDir] = useState("");
  const [dirInput, setDirInput] = useState("");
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
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);
  const [maintenanceBusy, setMaintenanceBusy] =
    useState<MaintenanceAction | null>(null);
  const [backupsBusy, setBackupsBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      window.localStorage.setItem("occ-theme", theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  };

  const loadDirectory = useCallback(async (targetDir?: string) => {
    setLoading(true);
    setScanError(null);
    try {
      const result = await fetchScan(targetDir);
      setScan(result);
      setDataDir(result.overview.dataDir);
      setDirInput(result.overview.dataDir);
      // Prune selections that no longer exist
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
        setDataDir(boot.dataDir);
        setDirInput(boot.dataDir);
        await loadDirectory(boot.dataDir);
      } catch (err) {
        setScanError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    })();
  }, [loadDirectory]);

  // Load peek detail whenever peekKey changes
  useEffect(() => {
    if (!peekKey || !dataDir) {
      setPeekDetail(null);
      setPeekError(null);
      return;
    }
    let cancelled = false;
    setPeekLoading(true);
    setPeekError(null);
    fetchSessionDetail(peekKey, dataDir)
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
  }, [peekKey, dataDir]);

  const filteredSessions = useMemo(() => {
    if (!scan) return [];
    return filterSessions(scan.sessions, filter);
  }, [scan, filter]);

  const orderedFilteredKeys = useMemo(
    () => filteredSessions.map((s) => s.key),
    [filteredSessions]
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
    if (deleteOpen || maintenanceOpen) return;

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
        setSelection((prev) => selectAllKeys(prev, orderedFilteredKeys));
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

  const handleRecheckProcesses = async () => {
    try {
      const res = await fetchRunningProcesses();
      setScan((prev) =>
        prev
          ? {
              ...prev,
              overview: {
                ...prev.overview,
                runningProcesses: res.runningProcesses,
              },
            }
          : prev
      );
    } catch {
      // ignore
    }
  };

  const handleConfirmDelete = async (opts: {
    includeChildren: boolean;
    createBackup: boolean;
    vacuumAfter: boolean;
    forceWhileRunning: boolean;
  }) => {
    setDeleteBusy(true);
    try {
      const res = await postDeleteSessions(
        {
          keys: Array.from(selectedKeys),
          ...opts,
        },
        dataDir
      );
      const dbSaved = Math.max(0, res.dbBytesBefore - res.dbBytesAfter);
      const totalSaved = dbSaved + res.jsonBytesFreed;
      const parts: string[] = [
        `Removed ${res.deletedKeys.length} session${
          res.deletedKeys.length === 1 ? "" : "s"
        }`,
      ];
      if (res.eventsRemoved > 0) {
        parts.push(`${res.eventsRemoved.toLocaleString()} event rows`);
      }
      if (res.filesRemoved > 0) {
        parts.push(`${res.filesRemoved} JSON files`);
      }
      if (totalSaved > 0) {
        parts.push(`${formatBytes(totalSaved)} freed on disk`);
      }
      setNotice({
        kind: "success",
        title: parts.join(" · "),
        detail: res.backupPath
          ? `Backup saved to ${res.backupPath}`
          : res.vacuumRan
          ? "SQLite VACUUM completed."
          : undefined,
      });
      setDeleteOpen(false);
      setSelection((prev) => clearSelectionState(prev));
      await loadDirectory(dataDir);
    } catch (err) {
      setNotice({
        kind: "error",
        title: "Failed to delete sessions",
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
        dataDir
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
      await loadDirectory(dataDir);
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

  const handleDeleteBackups = async (names: string[]) => {
    setBackupsBusy(true);
    try {
      const res = await postDeleteBackups({ names }, dataDir);
      const count = res.deletedNames.length;
      setNotice({
        kind: "success",
        title: `Removed ${count} backup${count === 1 ? "" : "s"}${
          res.bytesFreed > 0 ? ` (${formatBytes(res.bytesFreed)} freed)` : ""
        }`,
        detail:
          res.warnings.length > 0 ? res.warnings.join(" · ") : undefined,
      });
      await loadDirectory(dataDir);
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

  const runningCount = scan?.overview.runningProcesses.length ?? 0;

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 transition-colors duration-200 dark:bg-zinc-950 dark:text-zinc-100">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-200/90 bg-white/85 backdrop-blur-md dark:border-zinc-800/80 dark:bg-zinc-950/85">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500/20 to-orange-500/10 text-amber-600 ring-1 ring-amber-500/30 dark:from-amber-500/20 dark:to-amber-600/5 dark:text-amber-400 dark:ring-amber-400/25">
              <Layers className="h-[18px] w-[18px]" strokeWidth={2} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
                  OpenCode Cleaner
                </h1>
                <span className="rounded-md border border-zinc-200 bg-zinc-100/90 px-1.5 py-0.5 font-mono text-[11px] font-medium text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                  1.x &amp; 2.x
                </span>
                {demoMode && (
                  <span className="rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300">
                    DEMO
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Inspect, filter, and safely prune Early 1.x JSON, SQLite v1, and
                SQLite v2 sessions
              </p>
            </div>
          </div>

          {/* Directory Switcher + Utilities + Status */}
          <div className="flex flex-wrap items-center gap-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                loadDirectory(dirInput);
              }}
              className="flex items-center gap-1.5"
            >
              <div className="relative flex items-center">
                <FolderOpen className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500" />
                <input
                  type="text"
                  aria-label="OpenCode data directory"
                  value={dirInput}
                  onChange={(e) => setDirInput(e.target.value)}
                  placeholder="~/.local/share/opencode"
                  className="h-8.5 w-60 rounded-lg border border-zinc-300 bg-white pl-8 pr-2.5 font-mono text-xs text-zinc-900 shadow-2xs transition focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/15 focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:shadow-none dark:focus:border-amber-400/60 sm:w-72"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="h-8.5 rounded-lg border border-zinc-300 bg-white px-3 text-[13px] font-medium text-zinc-700 shadow-2xs transition hover:bg-zinc-100 active:scale-[0.98] disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:shadow-none dark:hover:bg-zinc-700"
              >
                Load
              </button>
            </form>

            <button
              type="button"
              onClick={() => loadDirectory(dataDir)}
              disabled={loading}
              title="Rescan OpenCode storage"
              aria-label="Rescan OpenCode storage"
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
              title="Click to re-check running OpenCode processes"
              className={`inline-flex h-8.5 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition active:scale-[0.98] ${
                runningCount > 0
                  ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100/80 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/15"
                  : "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/80 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300 dark:hover:bg-emerald-500/15"
              }`}
            >
              {runningCount > 0 ? (
                <>
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500 dark:bg-amber-400" />
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>OpenCode running ({runningCount})</span>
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
            <div className="font-semibold">Unable to scan directory</div>
            <div className="mt-1 font-mono text-xs">{scanError}</div>
          </div>
        )}

        {loading && !scan && (
          <div className="animate-occ-fade space-y-4">
            <div className="flex items-center gap-2 text-[13px] font-medium text-zinc-500 dark:text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-amber-500" />
              <span>Scanning OpenCode 1.x &amp; 2.x storage…</span>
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
            <StorageOverviewCards
              overview={scan.overview}
              activeSources={filter.sources ?? []}
              onToggleSource={handleToggleOverviewSource}
              onOpenMaintenance={() => setMaintenanceOpen(true)}
              onFilterLegacyDuplicates={() =>
                setFilter((prev) => ({
                  ...prev,
                  onlyLegacyDuplicates: !prev.onlyLegacyDuplicates,
                }))
              }
            />

            <FilterBar
              filter={filter}
              projects={scan.projects}
              migratedLegacyCount={scan.overview.migratedLegacyCount}
              onChange={setFilter}
              onReset={() => setFilter(INITIAL_FILTER)}
            />

            {/* Main Split Workspace: Table + Optional Peek Drawer */}
            <div
              className={`grid gap-4 ${
                peekKey ? "grid-cols-1 lg:grid-cols-12" : "grid-cols-1"
              }`}
            >
              <div className={peekKey ? "lg:col-span-7" : ""}>
                <SessionTable
                  sessions={filteredSessions}
                  totalCount={scan.sessions.length}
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
                      selectAllKeys(prev, orderedFilteredKeys)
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
                  onRequestDelete={() => setDeleteOpen(true)}
                />
              </div>

              {peekKey && (
                <div className="animate-occ-drawer h-[calc(100vh-5.75rem)] lg:sticky lg:top-[4.75rem] lg:col-span-5">
                  <SessionPeekDrawer
                    detail={peekDetail}
                    loading={peekLoading}
                    error={peekError}
                    dataDir={dataDir}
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
          </>
        )}
      </main>

      {scan && (
        <>
          <DeleteModal
            open={deleteOpen}
            allSessions={scan.sessions}
            selectedKeys={selectedKeys}
            runningProcesses={scan.overview.runningProcesses}
            busy={deleteBusy}
            onRecheckProcesses={handleRecheckProcesses}
            onConfirm={handleConfirmDelete}
            onClose={() => setDeleteOpen(false)}
          />
          <MaintenanceModal
            open={maintenanceOpen}
            overview={scan.overview}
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
