import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Bot,
  Brain,
  Check,
  CheckSquare,
  ChevronRight,
  Code2,
  Copy,
  Download,
  FileDiff,
  FolderOpen,
  GitBranch,
  HardDrive,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Square,
  Terminal,
  User,
  X,
} from "lucide-react";
import type { PeekPart, SessionDetail } from "../../shared/types.js";
import { getExportUrl } from "../api.js";
import { AGENT_META } from "../utils/agents.js";
import {
  formatBytes,
  formatDateTime,
  sourceBadgeClasses,
  sourceLabel,
} from "../utils/format.js";

interface Props {
  detail: SessionDetail | null;
  loading: boolean;
  error: string | null;
  dataDir: string;
  claudeDir: string;
  codexDir: string;
  dshDir: string;
  cursorDir: string;
  cursorAppDir: string;
  grokDir: string;
  antigravityDir: string;
  piDir: string;
  selected: boolean;
  onToggleSelect: () => void;
  onPeekKey: (key: string) => void;
  onRescan?: () => void;
  onClose: () => void;
}

type PeekTab = "transcript" | "diffs" | "events" | "raw";

function PartCard({ part }: { part: PeekPart }) {
  const [expanded, setExpanded] = useState(part.type === "text");

  if (part.type === "text") {
    return (
      <div className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-zinc-800 dark:text-zinc-200">
        {part.text}
      </div>
    );
  }

  if (part.type === "reasoning") {
    return (
      <div className="rounded-lg border border-violet-200 bg-violet-50/70 text-[13px] dark:border-violet-500/25 dark:bg-violet-500/[0.06]">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center gap-1.5 px-3 py-2 text-left font-medium text-violet-700 dark:text-violet-300"
        >
          <ChevronRight
            className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
              expanded ? "rotate-90" : ""
            }`}
          />
          <Brain className="h-3.5 w-3.5 shrink-0" />
          <span>Reasoning</span>
          {!expanded && part.text && (
            <span className="ml-1 truncate text-xs font-normal text-violet-600/75 dark:text-violet-300/60">
              {part.text.slice(0, 90)}
            </span>
          )}
        </button>
        {expanded && (
          <div className="animate-occ-fade border-t border-violet-200 px-3 py-2.5 whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-violet-900 dark:border-violet-500/20 dark:text-violet-200/90">
            {part.text || "(empty)"}
          </div>
        )}
      </div>
    );
  }

  if (part.type === "tool") {
    return (
      <div className="rounded-lg border border-zinc-200 bg-zinc-50 text-[13px] dark:border-zinc-700/80 dark:bg-zinc-950/80">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-xs font-medium text-amber-700 dark:text-amber-300">
            <ChevronRight
              className={`h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform duration-150 dark:text-zinc-500 ${
                expanded ? "rotate-90" : ""
              }`}
            />
            <Terminal className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{part.toolName || "tool"}</span>
          </span>
          {part.toolStatus && (
            <span className="shrink-0 rounded bg-zinc-200/90 px-1.5 py-0.5 font-mono text-[11px] text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400">
              {part.toolStatus}
            </span>
          )}
        </button>
        {expanded && (
          <div className="animate-occ-fade space-y-2.5 border-t border-zinc-200 px-3 py-2.5 font-mono text-xs dark:border-zinc-800">
            {part.toolInput !== undefined && (
              <div>
                <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                  Input
                </div>
                <pre className="max-h-44 overflow-auto rounded-md bg-white p-2.5 leading-relaxed text-zinc-800 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-0">
                  {typeof part.toolInput === "string"
                    ? part.toolInput
                    : JSON.stringify(part.toolInput, null, 2)}
                </pre>
              </div>
            )}
            {part.toolOutput !== undefined && (
              <div>
                <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                  Output ({formatBytes(part.toolOutput.length)})
                </div>
                <pre className="max-h-60 overflow-auto rounded-md bg-white p-2.5 leading-relaxed text-zinc-800 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-0">
                  {part.toolOutput.slice(0, 6000)}
                  {part.toolOutput.length > 6000
                    ? `\n… (truncated ${part.toolOutput.length - 6000} chars)`
                    : ""}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
      <span className="font-medium text-zinc-800 dark:text-zinc-300">
        [{part.type}]
      </span>{" "}
      {part.filePath || part.text || JSON.stringify(part.raw).slice(0, 140)}
    </div>
  );
}

export function SessionPeekDrawer({
  detail,
  loading,
  error,
  dataDir,
  claudeDir,
  codexDir,
  dshDir,
  cursorDir,
  cursorAppDir,
  grokDir,
  antigravityDir,
  piDir,
  selected,
  onToggleSelect,
  onPeekKey,
  onRescan,
  onClose,
}: Props) {
  const [tab, setTab] = useState<PeekTab>("transcript");
  const [search, setSearch] = useState("");
  const [showTools, setShowTools] = useState(true);
  const [showReasoning, setShowReasoning] = useState(true);
  const [copiedId, setCopiedId] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCopiedId(false);
    setSearch("");
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
    if (
      (detail?.summary.agent === "claude-code" ||
        detail?.summary.agent === "deepseek-harness" ||
        detail?.summary.agent === "cursor" ||
        detail?.summary.agent === "antigravity") &&
      tab === "diffs"
    ) {
      setTab("transcript");
    }
  }, [detail?.summary.key]);

  const handleCopyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1600);
    } catch {
      // ignore clipboard error
    }
  };

  const filteredMessages = useMemo(() => {
    if (!detail) return [];
    const q = search.trim().toLowerCase();
    return detail.messages
      .map((m) => ({
        ...m,
        parts: m.parts.filter((p) => {
          if (!showTools && p.type === "tool") return false;
          if (!showReasoning && p.type === "reasoning") return false;
          if (!q) return true;
          const hay = [
            p.text ?? "",
            p.toolName ?? "",
            p.toolOutput ?? "",
            p.filePath ?? "",
          ]
            .join(" ")
            .toLowerCase();
          return hay.includes(q);
        }),
      }))
      .filter((m) => m.parts.length > 0 || !q);
  }, [detail, search, showTools, showReasoning]);

  const s = detail?.summary;

  return (
    <aside className="flex h-full flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-lg dark:border-zinc-800 dark:bg-zinc-900/95 dark:shadow-2xl">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-zinc-200 px-4 py-3.5 dark:border-zinc-800">
        <div className="min-w-0 flex-1">
          {s ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {(() => {
                  const AgentIcon = AGENT_META[s.agent].icon;
                  return (
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${sourceBadgeClasses(
                        s.source
                      )}`}
                    >
                      <AgentIcon className="h-3 w-3 shrink-0" />
                      {sourceLabel(s.source)}
                    </span>
                  );
                })()}
                {s.isActive && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Live
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => handleCopyId(s.id)}
                  title="Copy session ID"
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-xs text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                >
                  <span className="truncate">{s.id}</span>
                  {copiedId ? (
                    <Check className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3 shrink-0 opacity-60" />
                  )}
                </button>
              </div>
              <h2 className="mt-1.5 truncate text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
                {s.title}
              </h2>
            </>
          ) : (
            <h2 className="text-[15px] font-semibold text-zinc-800 dark:text-zinc-200">
              Session Peek
            </h2>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {s && (
            <>
              <button
                type="button"
                onClick={onToggleSelect}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition active:scale-[0.97] ${
                  selected
                    ? "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/60 dark:bg-rose-500/20 dark:text-rose-200"
                    : "border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                }`}
              >
                {selected ? (
                  <CheckSquare className="h-3.5 w-3.5" />
                ) : (
                  <Square className="h-3.5 w-3.5" />
                )}
                {selected ? "Marked" : "Select"}
              </button>
              <a
                href={getExportUrl(s.key, {
                  opencodeDir: dataDir,
                  claudeDir,
                  codexDir,
                  dshDir,
                  cursorDir,
                  cursorAppDir,
                  grokDir,
                  antigravityDir,
                  piDir,
                })}
                download
                title="Export full session JSON before deleting"
                aria-label="Export session JSON"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-300 bg-white text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
              >
                <Download className="h-3.5 w-3.5" />
              </a>
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close peek drawer"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {loading && (
        <div className="flex flex-1 flex-col items-center justify-center gap-2.5 text-[13px] text-zinc-500 dark:text-zinc-400">
          <Loader2 className="h-5 w-5 animate-spin text-amber-500" />
          <span>Loading session transcript…</span>
        </div>
      )}

      {!loading && error && (
        <div className="space-y-3 p-5 text-[13px]">
          <div className="rounded-xl border border-rose-200 bg-rose-50/80 p-3.5 text-rose-900 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-200">
            <div className="font-semibold">Could not load session details</div>
            <p className="mt-1 font-mono text-xs opacity-90">{error}</p>
            <p className="mt-1.5 text-xs text-rose-800/80 dark:text-rose-200/75">
              This session file may have been removed or rotated by its agent
              since the last scan.
            </p>
          </div>
          {onRescan && (
            <button
              type="button"
              onClick={onRescan}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Rescan workspace
            </button>
          )}
        </div>
      )}

      {!loading && !error && detail && s && (
        <>
          {/* Metadata & Size Breakdown */}
          <div className="space-y-3 border-b border-zinc-200 bg-zinc-50/90 px-4 py-3 text-xs dark:border-zinc-800 dark:bg-zinc-950/50">
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
              <div className="text-zinc-500">
                Created:{" "}
                <span className="font-mono tabular-nums text-zinc-800 dark:text-zinc-300">
                  {formatDateTime(s.timeCreated)}
                </span>
              </div>
              <div className="text-zinc-500">
                Updated:{" "}
                <span className="font-mono tabular-nums text-zinc-800 dark:text-zinc-300">
                  {formatDateTime(s.timeUpdated)}
                </span>
              </div>
              {s.directory && (
                <div
                  className="col-span-2 flex items-center gap-1.5 truncate text-zinc-500"
                  title={s.directory}
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate font-mono text-zinc-800 dark:text-zinc-300">
                    {s.directory}
                  </span>
                </div>
              )}
              {s.gitBranch && (
                <div className="truncate text-zinc-500" title={s.gitBranch}>
                  Branch:{" "}
                  <span className="font-mono text-zinc-800 dark:text-zinc-300">
                    {s.gitBranch}
                  </span>
                </div>
              )}
              {s.model && (
                <div className="truncate text-zinc-500" title={s.model}>
                  Model:{" "}
                  <span className="font-mono text-zinc-800 dark:text-zinc-300">
                    {s.model}
                  </span>
                </div>
              )}
              {s.cost !== null && s.cost > 0 && (
                <div className="text-zinc-500">
                  Cost:{" "}
                  <span className="font-mono tabular-nums text-zinc-800 dark:text-zinc-300">
                    ${s.cost.toFixed(4)}
                  </span>
                </div>
              )}
            </div>

            {/* Parent / Child jump links */}
            {(s.parentKey || s.childKeys.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <GitBranch className="h-3.5 w-3.5 text-zinc-500" />
                {s.parentKey && (
                  <button
                    type="button"
                    onClick={() => onPeekKey(s.parentKey!)}
                    className="rounded-md border border-zinc-300 bg-white px-2 py-0.5 font-mono text-[11px] text-zinc-700 transition hover:border-amber-400 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:border-amber-500/50"
                  >
                    Parent: {s.parentId}
                  </button>
                )}
                {s.childKeys.map((ck) => (
                  <button
                    key={ck}
                    type="button"
                    onClick={() => onPeekKey(ck)}
                    className="rounded-md border border-zinc-300 bg-white px-2 py-0.5 font-mono text-[11px] text-zinc-700 transition hover:border-amber-400 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:border-amber-500/50"
                  >
                    Child: {ck.split(":")[1]}
                  </button>
                ))}
              </div>
            )}

            {/* Visual byte bar with legend */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-600 dark:text-zinc-400">
                  Estimated footprint
                </span>
                <span className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                  {formatBytes(s.bytes.total)}
                </span>
              </div>
              <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                {(s.agent === "claude-code"
                  ? [
                      {
                        val: s.bytes.messages,
                        cls: "bg-sky-500 dark:bg-sky-400",
                      },
                      {
                        val: s.bytes.subagents ?? 0,
                        cls: "bg-orange-500 dark:bg-orange-400",
                      },
                      {
                        val: s.bytes.toolResults ?? 0,
                        cls: "bg-amber-500 dark:bg-amber-400",
                      },
                      {
                        val: s.bytes.workflows ?? 0,
                        cls: "bg-violet-500 dark:bg-violet-400",
                      },
                      {
                        val: s.bytes.fileHistory ?? 0,
                        cls: "bg-emerald-500 dark:bg-emerald-400",
                      },
                    ]
                  : s.agent === "codex"
                  ? [
                      {
                        val: s.bytes.messages,
                        cls: "bg-sky-500 dark:bg-sky-400",
                      },
                      {
                        val: s.bytes.visualizations ?? 0,
                        cls: "bg-indigo-500 dark:bg-indigo-400",
                      },
                    ]
                  : s.agent === "antigravity"
                  ? [
                      {
                        val: s.bytes.session,
                        cls: "bg-teal-500 dark:bg-teal-400",
                      },
                      {
                        val: s.bytes.messages,
                        cls: "bg-sky-500 dark:bg-sky-400",
                      },
                      {
                        val: s.bytes.parts,
                        cls: "bg-emerald-500 dark:bg-emerald-400",
                      },
                      {
                        val: s.bytes.toolResults ?? 0,
                        cls: "bg-amber-500 dark:bg-amber-400",
                      },
                    ]
                  : s.agent === "pi"
                  ? [
                      {
                        val: s.bytes.messages,
                        cls: "bg-pink-500 dark:bg-pink-400",
                      },
                      {
                        val: s.bytes.parts,
                        cls: "bg-sky-500 dark:bg-sky-400",
                      },
                      {
                        val: s.bytes.events,
                        cls: "bg-amber-500 dark:bg-amber-400",
                      },
                    ]
                  : [
                      {
                        val: s.bytes.messages,
                        cls: "bg-sky-500 dark:bg-sky-400",
                      },
                      {
                        val: s.bytes.parts,
                        cls: "bg-emerald-500 dark:bg-emerald-400",
                      },
                      {
                        val: s.bytes.events,
                        cls: "bg-amber-500 dark:bg-amber-400",
                      },
                      {
                        val: s.bytes.diffs,
                        cls: "bg-violet-500 dark:bg-violet-400",
                      },
                    ]
                ).map((seg, idx) => {
                  const pct =
                    s.bytes.total > 0 ? (seg.val / s.bytes.total) * 100 : 0;
                  if (pct <= 0) return null;
                  return (
                    <div
                      key={idx}
                      style={{ width: `${Math.max(2, pct)}%` }}
                      className={seg.cls}
                    />
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-zinc-500">
                {s.agent === "claude-code" ? (
                  <>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-sky-500 dark:bg-sky-400" />
                      Transcript {formatBytes(s.bytes.messages)}
                    </span>
                    {(s.bytes.subagents ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-orange-500 dark:bg-orange-400" />
                        Subagents {formatBytes(s.bytes.subagents!)}
                      </span>
                    )}
                    {(s.bytes.toolResults ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-amber-500 dark:bg-amber-400" />
                        Tool results {formatBytes(s.bytes.toolResults!)}
                      </span>
                    )}
                    {(s.bytes.workflows ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-violet-500 dark:bg-violet-400" />
                        Workflows {formatBytes(s.bytes.workflows!)}
                      </span>
                    )}
                    {(s.bytes.fileHistory ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                        File history {formatBytes(s.bytes.fileHistory!)}
                      </span>
                    )}
                  </>
                ) : s.agent === "codex" ? (
                  <>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-sky-500 dark:bg-sky-400" />
                      Rollout {formatBytes(s.bytes.messages)}
                    </span>
                    {(s.bytes.visualizations ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-indigo-500 dark:bg-indigo-400" />
                        Visualizations &amp; images{" "}
                        {formatBytes(s.bytes.visualizations!)}
                      </span>
                    )}
                  </>
                ) : s.agent === "deepseek-harness" ? (
                  <>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-sky-500 dark:bg-sky-400" />
                      Active transcript {formatBytes(s.bytes.messages)}
                    </span>
                    {s.bytes.events > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-amber-500 dark:bg-amber-400" />
                        Old generations {formatBytes(s.bytes.events)}
                      </span>
                    )}
                  </>
                ) : s.agent === "cursor" ? (
                  <>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-sky-500 dark:bg-sky-400" />
                      Primary {formatBytes(s.bytes.messages)}
                    </span>
                    {s.bytes.parts > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                        Companions {formatBytes(s.bytes.parts)}
                      </span>
                    )}
                    {s.bytes.diffs > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-violet-500 dark:bg-violet-400" />
                        Checkpoints &amp; diffs {formatBytes(s.bytes.diffs)}
                      </span>
                    )}
                  </>
                ) : s.agent === "antigravity" ? (
                  <>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-teal-500 dark:bg-teal-400" />
                      Trajectory DB {formatBytes(s.bytes.session)}
                    </span>
                    {s.bytes.messages > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-sky-500 dark:bg-sky-400" />
                        Transcripts {formatBytes(s.bytes.messages)}
                      </span>
                    )}
                    {s.bytes.parts > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                        Artifacts &amp; scratch {formatBytes(s.bytes.parts)}
                      </span>
                    )}
                    {(s.bytes.toolResults ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-amber-500 dark:bg-amber-400" />
                        Step logs {formatBytes(s.bytes.toolResults!)}
                      </span>
                    )}
                  </>
                ) : s.agent === "pi" ? (
                  <>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-pink-500 dark:bg-pink-400" />
                      Messages {formatBytes(s.bytes.messages)}
                    </span>
                    {s.bytes.parts > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-sky-500 dark:bg-sky-400" />
                        Tools &amp; system {formatBytes(s.bytes.parts)}
                      </span>
                    )}
                    {s.bytes.events > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-amber-500 dark:bg-amber-400" />
                        Tree &amp; metadata {formatBytes(s.bytes.events)}
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-sky-500 dark:bg-sky-400" />
                      Msgs {formatBytes(s.bytes.messages)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                      Parts {formatBytes(s.bytes.parts)}
                    </span>
                    {s.bytes.events > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-amber-500 dark:bg-amber-400" />
                        Events {formatBytes(s.bytes.events)}
                      </span>
                    )}
                    {s.bytes.diffs > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-violet-500 dark:bg-violet-400" />
                        Diffs {formatBytes(s.bytes.diffs)}
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Tabs */}
          <div className="flex items-center gap-1 border-b border-zinc-200 px-4 pt-1.5 text-[13px] dark:border-zinc-800">
            {(s.agent === "claude-code"
              ? ([
                  [
                    "transcript",
                    "Transcript",
                    detail.messages.length,
                    MessageSquare,
                  ],
                  [
                    "events",
                    "Storage",
                    (s.subagentFileCount ?? 0) + (s.toolResultFileCount ?? 0),
                    HardDrive,
                  ],
                  ["raw", "Raw JSON", null, Code2],
                ] as const)
              : s.agent === "codex"
              ? ([
                  [
                    "transcript",
                    "Transcript",
                    detail.messages.length,
                    MessageSquare,
                  ],
                  ["diffs", "Diffs", detail.diffs.length, FileDiff],
                  [
                    "events",
                    "Items",
                    detail.eventBreakdown.reduce((acc, e) => acc + e.count, 0),
                    Activity,
                  ],
                  ["raw", "Raw JSON", null, Code2],
                ] as const)
              : s.agent === "deepseek-harness"
              ? ([
                  [
                    "transcript",
                    "Transcript",
                    detail.messages.length,
                    MessageSquare,
                  ],
                  [
                    "events",
                    "Storage",
                    detail.sampleEvents.length,
                    HardDrive,
                  ],
                  ["raw", "Raw JSON", null, Code2],
                ] as const)
              : s.agent === "cursor" || s.agent === "antigravity"
              ? ([
                  [
                    "transcript",
                    "Transcript",
                    detail.messages.length,
                    MessageSquare,
                  ],
                  [
                    "events",
                    "Storage",
                    detail.eventBreakdown.length + detail.sampleEvents.length,
                    HardDrive,
                  ],
                  ["raw", "Raw JSON", null, Code2],
                ] as const)
              : s.agent === "pi"
              ? ([
                  [
                    "transcript",
                    "Transcript",
                    detail.messages.length,
                    MessageSquare,
                  ],
                  ["diffs", "Diffs", detail.diffs.length, FileDiff],
                  [
                    "events",
                    "Tree",
                    detail.eventBreakdown.reduce((acc, e) => acc + e.count, 0),
                    GitBranch,
                  ],
                  ["raw", "Raw JSON", null, Code2],
                ] as const)
              : ([
                  [
                    "transcript",
                    "Transcript",
                    detail.messages.length,
                    MessageSquare,
                  ],
                  ["diffs", "Diffs", detail.diffs.length, FileDiff],
                  ["events", "Events", s.eventCount, Activity],
                  ["raw", "Raw JSON", null, Code2],
                ] as const)
            ).map(([id, label, count, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 py-2 font-medium transition ${
                  tab === id
                    ? "border-amber-500 text-zinc-900 dark:border-amber-400 dark:text-zinc-50"
                    : "border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
                {count !== null && (
                  <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                    {count.toLocaleString()}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Tab Body */}
          <div ref={bodyRef} className="flex-1 overflow-y-auto p-4">
            {tab === "transcript" && (
              <div className="animate-occ-fade space-y-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
                    <input
                      type="text"
                      placeholder="Filter inside transcript…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className="h-8 w-full rounded-lg border border-zinc-300 bg-white pl-8 pr-7 text-[13px] text-zinc-900 placeholder:text-zinc-400 focus:border-amber-500/70 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200 dark:placeholder:text-zinc-500 dark:focus:border-amber-400/60"
                    />
                    {search && (
                      <button
                        type="button"
                        onClick={() => setSearch("")}
                        aria-label="Clear transcript filter"
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
                    <input
                      type="checkbox"
                      checked={showReasoning}
                      onChange={(e) => setShowReasoning(e.target.checked)}
                      className="accent-amber-500"
                    />
                    Reasoning
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
                    <input
                      type="checkbox"
                      checked={showTools}
                      onChange={(e) => setShowTools(e.target.checked)}
                      className="accent-amber-500"
                    />
                    Tools
                  </label>
                </div>

                {detail.messagesTruncated && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                    Showing the latest {detail.messages.length.toLocaleString()}{" "}
                    conversation turns from this large JSONL transcript.
                  </div>
                )}

                {filteredMessages.length === 0 ? (
                  <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-6 text-center text-[13px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/40">
                    No messages to display.
                  </div>
                ) : (
                  filteredMessages.map((msg) => {
                    const isUser = msg.role === "user";
                    return (
                      <div
                        key={msg.id}
                        className={`rounded-xl border p-3.5 ${
                          isUser
                            ? "border-sky-200 bg-sky-50/60 dark:border-sky-500/25 dark:bg-sky-500/[0.05]"
                            : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950/60"
                        }`}
                      >
                        <div className="mb-2 flex items-center justify-between text-xs">
                          <span className="inline-flex items-center gap-1.5 font-semibold capitalize text-zinc-800 dark:text-zinc-200">
                            {isUser ? (
                              <User className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                            ) : (
                              <Bot className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                            )}
                            {msg.role}
                            {msg.seq !== null && (
                              <span className="font-mono text-[11px] font-normal tabular-nums text-zinc-500">
                                #{msg.seq}
                              </span>
                            )}
                          </span>
                          <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-zinc-500">
                            {msg.model && <span>{msg.model}</span>}
                            {msg.timeCreated && (
                              <span>{formatDateTime(msg.timeCreated)}</span>
                            )}
                          </div>
                        </div>
                        <div className="space-y-2">
                          {msg.parts.map((part) => (
                            <PartCard key={part.id} part={part} />
                          ))}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {tab === "diffs" && (
              <div className="animate-occ-fade space-y-2.5">
                {detail.diffs.length === 0 ? (
                  <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-6 text-center text-[13px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/40">
                    No stored file diffs for this session.
                  </div>
                ) : (
                  detail.diffs.map((d, idx) => (
                    <div
                      key={`${d.file}-${idx}`}
                      className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 text-xs dark:border-zinc-800 dark:bg-zinc-950/70"
                    >
                      <div className="flex items-center justify-between font-mono">
                        <span className="font-medium text-zinc-800 dark:text-zinc-200">
                          {d.file}
                        </span>
                        <span className="tabular-nums">
                          {d.additions !== undefined && (
                            <span className="text-emerald-600 dark:text-emerald-400">
                              +{d.additions}
                            </span>
                          )}{" "}
                          {d.deletions !== undefined && (
                            <span className="text-rose-600 dark:text-rose-400">
                              -{d.deletions}
                            </span>
                          )}
                        </span>
                      </div>
                      {(d.before || d.after) && (
                        <div className="mt-2.5 grid grid-cols-1 gap-2 font-mono text-xs leading-relaxed">
                          {d.before && (
                            <pre className="overflow-auto rounded-md bg-rose-50 p-2.5 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
                              - {d.before.slice(0, 1200)}
                            </pre>
                          )}
                          {d.after && (
                            <pre className="overflow-auto rounded-md bg-emerald-50 p-2.5 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
                              + {d.after.slice(0, 1200)}
                            </pre>
                          )}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {tab === "events" && (
              <div className="animate-occ-fade space-y-3 text-xs">
                {detail.eventBreakdown.length === 0 &&
                detail.sampleEvents.length === 0 ? (
                  <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-6 text-center text-[13px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/40">
                    No storage breakdown or event rows associated with this
                    session.
                  </div>
                ) : (
                  <>
                    {detail.eventBreakdown.length > 0 && (
                      <div className="rounded-xl border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950/60">
                        <div className="border-b border-zinc-200 px-3.5 py-2.5 text-[13px] font-medium text-zinc-800 dark:border-zinc-800 dark:text-zinc-200">
                          {s.agent === "claude-code"
                            ? "Companion storage breakdown"
                            : s.agent === "codex"
                            ? "Codex thread item breakdown"
                            : s.agent === "deepseek-harness"
                            ? "DeepSeek event breakdown"
                            : s.agent === "cursor"
                            ? "Cursor message & tool breakdown"
                            : s.agent === "antigravity"
                            ? "Antigravity step type breakdown"
                            : s.agent === "pi"
                            ? "Pi JSONL entry breakdown"
                            : "Event log breakdown by type"}
                        </div>
                        <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800/70">
                          {detail.eventBreakdown.map((ev) => (
                            <div
                              key={ev.type}
                              className="flex items-center justify-between px-3.5 py-2 font-mono text-xs tabular-nums"
                            >
                              <span className="text-zinc-800 dark:text-zinc-200">
                                {ev.type}
                              </span>
                              <span className="text-zinc-500 dark:text-zinc-400">
                                {ev.count.toLocaleString()}{" "}
                                {s.agent === "claude-code"
                                  ? "files"
                                  : s.agent === "codex" ||
                                    s.agent === "deepseek-harness" ||
                                    s.agent === "cursor" ||
                                    s.agent === "antigravity"
                                  ? "items"
                                  : s.agent === "pi"
                                  ? "entries"
                                  : "rows"}{" "}
                                ·{" "}
                                <span className="font-medium text-amber-700 dark:text-amber-300">
                                  {formatBytes(ev.bytes)}
                                </span>
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {detail.sampleEvents.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                          {s.agent === "claude-code"
                            ? `Largest ${detail.sampleEvents.length} subagent transcripts`
                            : s.agent === "codex"
                            ? "Rollout & media artifacts"
                            : s.agent === "deepseek-harness"
                            ? "Session generations on disk"
                            : s.agent === "cursor"
                            ? "Companion transcripts & AgentStores"
                            : s.agent === "antigravity"
                            ? "Trajectory DB & brain/ artifacts"
                            : s.agent === "pi"
                            ? "Session tree & lineage"
                            : `Latest ${detail.sampleEvents.length} events (preview)`}
                        </div>
                        {detail.sampleEvents.map((ev, i) => (
                          <div
                            key={i}
                            className="rounded-lg border border-zinc-200 bg-zinc-50 p-2.5 font-mono text-xs dark:border-zinc-800 dark:bg-zinc-950/60"
                          >
                            <div className="flex items-center justify-between text-zinc-500 dark:text-zinc-400">
                              <span className="font-medium text-amber-700 dark:text-amber-300">
                                {ev.type}
                              </span>
                              <span className="tabular-nums">
                                {ev.seq !== null ? `seq ${ev.seq}` : ""}
                              </span>
                            </div>
                            <div className="mt-1 truncate text-zinc-600 dark:text-zinc-500">
                              {ev.preview}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {tab === "raw" && (
              <div className="animate-occ-fade space-y-3 font-mono text-xs">
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                    Storage Locations
                  </div>
                  {detail.storagePaths.map((p) => (
                    <div
                      key={p}
                      className="break-all leading-relaxed text-zinc-700 dark:text-zinc-300"
                    >
                      {p}
                    </div>
                  ))}
                </div>
                <pre className="overflow-auto rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 leading-relaxed text-zinc-800 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
                  {JSON.stringify(detail.rawSession, null, 2)}
                </pre>
              </div>
            )}
          </div>

          {/* Subtle keyboard shortcut footer */}
          <div className="flex items-center justify-between border-t border-zinc-200 bg-zinc-50/70 px-4 py-2 text-[11px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/50">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded border border-zinc-300 bg-white px-1 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400">
                  ↑
                </kbd>
                <kbd className="rounded border border-zinc-300 bg-white px-1 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400">
                  ↓
                </kbd>
                <span>navigate</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded border border-zinc-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400">
                  Esc
                </kbd>
                <span>close</span>
              </span>
            </div>
            <span className="font-mono tabular-nums">
              {detail.messages.length.toLocaleString()} turns
            </span>
          </div>
        </>
      )}
    </aside>
  );
}
