import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { filterSessions } from "../shared/filter.js";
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

export function App() {
  const [dataDir, setDataDir] = useState("");
  const [dirInput, setDirInput] = useState("");
  const [demoMode, setDemoMode] = useState(false);

  const [scan, setScan] = useState<ScanResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanError, setScanError] = useState<string | null>(null);

  const [filter, setFilter] = useState<FilterParams>(INITIAL_FILTER);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const lastClickedKeyRef = useRef<string | null>(null);

  const [peekKey, setPeekKey] = useState<string | null>(null);
  const [peekDetail, setPeekDetail] = useState<SessionDetail | null>(null);
  const [peekLoading, setPeekLoading] = useState(false);
  const [peekError, setPeekError] = useState<string | null>(null);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);
  const [maintenanceBusy, setMaintenanceBusy] =
    useState<MaintenanceAction | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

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
      setSelectedKeys((prev) => {
        const next = new Set<string>();
        for (const k of prev) {
          if (validKeys.has(k)) next.add(k);
        }
        return next;
      });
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

  // Keyboard navigation when peek drawer is open (Esc / ArrowUp / ArrowDown)
  useEffect(() => {
    if (!peekKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }
      if (e.key === "Escape") {
        setPeekKey(null);
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const idx = filteredSessions.findIndex((s) => s.key === peekKey);
        if (idx === -1) return;
        e.preventDefault();
        const nextIdx =
          e.key === "ArrowDown"
            ? Math.min(filteredSessions.length - 1, idx + 1)
            : Math.max(0, idx - 1);
        setPeekKey(filteredSessions[nextIdx].key);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [peekKey, filteredSessions]);

  const handleToggleSelect = (
    key: string,
    shiftKey: boolean,
    orderedKeys: string[]
  ) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastClickedKeyRef.current) {
        const start = orderedKeys.indexOf(lastClickedKeyRef.current);
        const end = orderedKeys.indexOf(key);
        if (start !== -1 && end !== -1) {
          const [lo, hi] = start < end ? [start, end] : [end, start];
          const shouldSelect = !prev.has(key);
          for (let i = lo; i <= hi; i++) {
            if (shouldSelect) next.add(orderedKeys[i]);
            else next.delete(orderedKeys[i]);
          }
          return next;
        }
      }
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    lastClickedKeyRef.current = key;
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
      setSelectedKeys(new Set());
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
    createBackup: boolean
  ) => {
    setMaintenanceBusy(action);
    try {
      const res = await postMaintenance({ action, createBackup }, dataDir);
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

  const runningCount = scan?.overview.runningProcesses.length ?? 0;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-semibold tracking-tight text-zinc-100">
                  OpenCode Cleaner
                </h1>
                <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  1.x &amp; 2.x
                </span>
                {demoMode && (
                  <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                    DEMO DATASET
                  </span>
                )}
              </div>
              <p className="text-[11px] text-zinc-500">
                Inspect, filter by date range, and safely prune Early 1.x JSON,
                SQLite v1, and SQLite v2 sessions
              </p>
            </div>
          </div>

          {/* Directory Switcher + Status */}
          <div className="flex flex-wrap items-center gap-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                loadDirectory(dirInput);
              }}
              className="flex items-center gap-1.5"
            >
              <div className="relative flex items-center">
                <FolderOpen className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-zinc-500" />
                <input
                  type="text"
                  aria-label="OpenCode data directory"
                  value={dirInput}
                  onChange={(e) => setDirInput(e.target.value)}
                  placeholder="~/.local/share/opencode"
                  className="w-64 rounded-lg border border-zinc-800 bg-zinc-900 py-1.5 pl-8 pr-2.5 font-mono text-xs text-zinc-200 focus:border-zinc-600 focus:outline-none sm:w-80"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
              >
                Load
              </button>
            </form>

            <button
              type="button"
              onClick={() => loadDirectory(dataDir)}
              disabled={loading}
              title="Rescan OpenCode storage"
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-300 transition hover:bg-zinc-800"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              />
            </button>

            <div
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                runningCount > 0
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                  : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              }`}
            >
              {runningCount > 0 ? (
                <>
                  <AlertTriangle className="h-3.5 w-3.5" />
                  OpenCode running ({runningCount})
                </>
              ) : (
                <>
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Safe to edit
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] space-y-4 px-4 py-4">
        {/* Toast Notice */}
        {notice && (
          <div
            className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
              notice.kind === "success"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                : "border-rose-500/40 bg-rose-500/10 text-rose-200"
            }`}
          >
            <div className="flex items-start gap-2">
              {notice.kind === "success" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              )}
              <div>
                <div className="font-semibold">{notice.title}</div>
                {notice.detail && (
                  <div className="mt-0.5 font-mono text-[11px] opacity-85">
                    {notice.detail}
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="rounded p-0.5 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {scanError && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">
            <div className="font-semibold">Unable to scan directory</div>
            <div className="mt-1 font-mono">{scanError}</div>
          </div>
        )}

        {loading && !scan && (
          <div className="flex items-center justify-center gap-2 py-24 text-sm text-zinc-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            Scanning OpenCode 1.x &amp; 2.x storage…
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
                  activePeekKey={peekKey}
                  sortBy={filter.sortBy ?? "timeUpdated"}
                  sortDir={filter.sortDir ?? "desc"}
                  onSort={handleSort}
                  onToggleSelect={handleToggleSelect}
                  onSelectAllFiltered={() =>
                    setSelectedKeys(new Set(filteredSessions.map((s) => s.key)))
                  }
                  onClearSelection={() => setSelectedKeys(new Set())}
                  onInvertSelection={() =>
                    setSelectedKeys((prev) => {
                      const next = new Set(prev);
                      for (const s of filteredSessions) {
                        if (next.has(s.key)) next.delete(s.key);
                        else next.add(s.key);
                      }
                      return next;
                    })
                  }
                  onPeek={(k) => setPeekKey(k)}
                  onRequestDelete={() => setDeleteOpen(true)}
                />
              </div>

              {peekKey && (
                <div className="h-[calc(100vh-14rem)] lg:sticky lg:top-20 lg:col-span-5">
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
            onRunAction={handleRunMaintenance}
            onClose={() => setMaintenanceOpen(false)}
          />
        </>
      )}
    </div>
  );
}
