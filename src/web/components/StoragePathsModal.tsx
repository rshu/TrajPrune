import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  Loader2,
  RotateCcw,
  X,
  XCircle,
} from "lucide-react";
import type {
  PathCheckStatus,
  PathsCheckResponse,
  ScanResponse,
} from "../../shared/types.js";
import { fetchPathChecks, type DirParams } from "../api.js";
import { AGENT_META } from "../utils/agents.js";

function PathStatusBadge({
  status,
  checking,
}: {
  status?: PathCheckStatus;
  checking: boolean;
}) {
  if (checking && !status) {
    return (
      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-zinc-400">
        <Loader2 className="h-2.5 w-2.5 animate-spin" />
        Checking
      </span>
    );
  }
  if (!status) return null;
  if (status.exists && status.isDirectory && status.readable) {
    return (
      <span
        title={`Resolved: ${status.resolvedPath}`}
        className="inline-flex items-center gap-1 rounded bg-emerald-100/90 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
      >
        <CheckCircle2 className="h-2.5 w-2.5" />
        Found
      </span>
    );
  }
  if (status.exists) {
    return (
      <span
        title={
          status.isDirectory
            ? `Directory not readable: ${status.resolvedPath}`
            : `Not a directory: ${status.resolvedPath}`
        }
        className="inline-flex items-center gap-1 rounded bg-rose-100/90 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800 dark:bg-rose-500/15 dark:text-rose-300"
      >
        <XCircle className="h-2.5 w-2.5" />
        {status.isDirectory ? "Unreadable" : "Not a dir"}
      </span>
    );
  }
  return (
    <span
      title={`Not found at: ${status.resolvedPath}`}
      className="inline-flex items-center gap-1 rounded bg-amber-100/80 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
    >
      <AlertTriangle className="h-2.5 w-2.5" />
      Not found
    </span>
  );
}

export interface AllDirsState {
  opencodeDir: string;
  claudeDir: string;
  codexDir: string;
  dshDir: string;
  cursorDir: string;
  cursorAppDir: string;
  grokDir: string;
  antigravityDir: string;
  piDir: string;
}

interface Props {
  open: boolean;
  scan: ScanResponse | null;
  currentDirs: AllDirsState;
  defaultDirs: AllDirsState;
  loading: boolean;
  onApply: (next: DirParams) => void;
  onClose: () => void;
}

export function StoragePathsModal({
  open,
  scan,
  currentDirs,
  defaultDirs,
  loading,
  onApply,
  onClose,
}: Props) {
  const [draft, setDraft] = useState<AllDirsState>(currentDirs);
  const [checks, setChecks] = useState<PathsCheckResponse>({});
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (open) setDraft(currentDirs);
  }, [open, currentDirs]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setChecking(true);
    const timer = window.setTimeout(() => {
      fetchPathChecks(draft)
        .then((res) => {
          if (!cancelled) setChecks(res);
        })
        .catch(() => {
          // ignore transient validation errors
        })
        .finally(() => {
          if (!cancelled) setChecking(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, draft]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const setField = (key: keyof AllDirsState, value: string) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  const inputClass =
    "h-8.5 w-full rounded-lg border border-zinc-300 bg-white px-2.5 font-mono text-xs text-zinc-900 focus:border-amber-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="storage-paths-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="animate-occ-fade fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs dark:bg-black/70"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onApply(draft);
          onClose();
        }}
        className="animate-occ-modal flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
              <FolderOpen className="h-4 w-4" />
            </span>
            <div>
              <h3
                id="storage-paths-modal-title"
                className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50"
              >
                Agent Storage Directories
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Override any local trajectory directory and rescan immediately
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close storage paths modal"
            className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(
              [
                {
                  key: "opencodeDir",
                  agent: "opencode",
                  label: "OpenCode",
                  flag: "--opencode-dir",
                  placeholder: "~/.local/share/opencode",
                },
                {
                  key: "claudeDir",
                  agent: "claude-code",
                  label: "Claude Code",
                  flag: "--claude-dir",
                  placeholder: "~/.claude",
                },
                {
                  key: "codexDir",
                  agent: "codex",
                  label: "Codex",
                  flag: "--codex-dir",
                  placeholder: "~/.codex",
                },
                {
                  key: "dshDir",
                  agent: "deepseek-harness",
                  label: "DeepSeek Harness",
                  flag: "--dsh-dir",
                  placeholder: "~/.dsh",
                },
                {
                  key: "antigravityDir",
                  agent: "antigravity",
                  label: "Antigravity",
                  flag: "--antigravity-dir",
                  placeholder: "~/.gemini/antigravity",
                },
                {
                  key: "piDir",
                  agent: "pi",
                  label: "Pi",
                  flag: "--pi-dir",
                  placeholder: "~/.pi/agent",
                },
              ] as const
            ).map((item) => {
              const meta = AGENT_META[item.agent];
              const Icon = meta.icon;
              const status = checks[item.key];
              const available = status
                ? status.exists && status.isDirectory && status.readable
                : scan?.agents[item.agent]?.available;
              return (
                <label
                  key={item.key}
                  className="block rounded-xl border border-zinc-200/90 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/50"
                >
                  <span className="mb-1.5 flex items-center justify-between gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${
                          available
                            ? meta.iconBadgeClass
                            : "bg-zinc-200/80 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-500"
                        }`}
                      >
                        <Icon className="h-3 w-3" />
                      </span>
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <PathStatusBadge status={status} checking={checking} />
                      <span className="font-mono text-[10px] text-zinc-500">
                        {item.flag}
                      </span>
                    </span>
                  </span>
                  <input
                    type="text"
                    value={draft[item.key]}
                    onChange={(e) => setField(item.key, e.target.value)}
                    placeholder={item.placeholder}
                    className={inputClass}
                  />
                </label>
              );
            })}
          </div>

          {/* Cursor / Grok Build grouped multi-path card */}
          <div className="space-y-2.5 rounded-xl border border-zinc-200/90 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/50">
            <div className="flex items-center justify-between text-xs font-semibold text-zinc-800 dark:text-zinc-200">
              <span className="inline-flex items-center gap-1.5">
                {(() => {
                  const CursorIcon = AGENT_META.cursor.icon;
                  return (
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-md ${
                        scan?.agents.cursor.available
                          ? AGENT_META.cursor.iconBadgeClass
                          : "bg-zinc-200/80 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-500"
                      }`}
                    >
                      <CursorIcon className="h-3 w-3" />
                    </span>
                  );
                })()}
                Cursor / Grok Build (3 Backends)
              </span>
              <span className="font-mono text-[10px] font-normal text-zinc-500">
                Grok · IDE · CLI
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 flex items-center justify-between gap-1.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        checks.grokDir
                          ? checks.grokDir.exists && checks.grokDir.isDirectory
                            ? "bg-violet-500"
                            : "bg-zinc-400"
                          : scan?.cursorOverview.grokExists
                          ? "bg-violet-500"
                          : "bg-zinc-400"
                      }`}
                    />
                    Grok Build Daemon
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <PathStatusBadge
                      status={checks.grokDir}
                      checking={checking}
                    />
                    <span className="font-mono text-[10px]">--grok-dir</span>
                  </span>
                </span>
                <input
                  type="text"
                  value={draft.grokDir}
                  onChange={(e) => setField("grokDir", e.target.value)}
                  placeholder="~/.grok"
                  className={inputClass}
                />
              </label>

              <label className="block">
                <span className="mb-1 flex items-center justify-between gap-1.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        checks.cursorDir
                          ? checks.cursorDir.exists &&
                            checks.cursorDir.isDirectory
                            ? "bg-fuchsia-500"
                            : "bg-zinc-400"
                          : scan?.cursorOverview.cliExists
                          ? "bg-fuchsia-500"
                          : "bg-zinc-400"
                      }`}
                    />
                    Cursor CLI &amp; Transcripts
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <PathStatusBadge
                      status={checks.cursorDir}
                      checking={checking}
                    />
                    <span className="font-mono text-[10px]">--cursor-dir</span>
                  </span>
                </span>
                <input
                  type="text"
                  value={draft.cursorDir}
                  onChange={(e) => setField("cursorDir", e.target.value)}
                  placeholder="~/.cursor"
                  className={inputClass}
                />
              </label>

              <label className="block sm:col-span-2">
                <span className="mb-1 flex items-center justify-between gap-1.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        checks.cursorAppDir
                          ? checks.cursorAppDir.exists &&
                            checks.cursorAppDir.isDirectory
                            ? "bg-purple-500"
                            : "bg-zinc-400"
                          : scan?.cursorOverview.vscdbExists
                          ? "bg-purple-500"
                          : "bg-zinc-400"
                      }`}
                    />
                    Cursor IDE App Data (state.vscdb)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <PathStatusBadge
                      status={checks.cursorAppDir}
                      checking={checking}
                    />
                    <span className="font-mono text-[10px]">
                      --cursor-app-dir
                    </span>
                  </span>
                </span>
                <input
                  type="text"
                  value={draft.cursorAppDir}
                  onChange={(e) => setField("cursorAppDir", e.target.value)}
                  placeholder="~/Library/Application Support/Cursor"
                  className={inputClass}
                />
              </label>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setDraft(defaultDirs)}
              className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset defaults
            </button>
            {Object.keys(checks).length > 0 && (
              <span className="hidden font-mono text-[11px] tabular-nums text-zinc-500 sm:inline">
                {
                  Object.values(checks).filter(
                    (c) => c.exists && c.isDirectory && c.readable
                  ).length
                }
                /{Object.keys(checks).length} valid
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8.5 rounded-lg border border-zinc-300 bg-white px-3.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-zinc-900 px-4 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              Apply &amp; Rescan
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
