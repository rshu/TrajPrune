import { useMemo, useState } from "react";
import {
  Activity,
  Bot,
  Brain,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  FileDiff,
  FolderOpen,
  GitBranch,
  Loader2,
  MessageSquare,
  Search,
  Square,
  Terminal,
  User,
  X,
} from "lucide-react";
import type { PeekPart, SessionDetail } from "../../shared/types.js";
import { getExportUrl } from "../api.js";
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
  selected: boolean;
  onToggleSelect: () => void;
  onPeekKey: (key: string) => void;
  onClose: () => void;
}

type PeekTab = "transcript" | "diffs" | "events" | "raw";

function PartCard({ part }: { part: PeekPart }) {
  const [expanded, setExpanded] = useState(part.type === "text");

  if (part.type === "text") {
    return (
      <div className="whitespace-pre-wrap break-words text-xs leading-relaxed text-zinc-200">
        {part.text}
      </div>
    );
  }

  if (part.type === "reasoning") {
    return (
      <div className="rounded-lg border border-violet-500/25 bg-violet-500/[0.06] text-xs">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left font-medium text-violet-300"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          <Brain className="h-3.5 w-3.5" />
          <span>Reasoning</span>
          {!expanded && part.text && (
            <span className="ml-1 truncate font-normal text-violet-300/60">
              {part.text.slice(0, 90)}
            </span>
          )}
        </button>
        {expanded && (
          <div className="border-t border-violet-500/20 px-2.5 py-2 whitespace-pre-wrap break-words font-mono text-[11px] text-violet-200/90">
            {part.text || "(empty)"}
          </div>
        )}
      </div>
    );
  }

  if (part.type === "tool") {
    return (
      <div className="rounded-lg border border-zinc-700/80 bg-zinc-950/80 text-xs">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left"
        >
          <span className="inline-flex items-center gap-1.5 font-mono text-amber-300">
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5 text-zinc-500" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-zinc-500" />
            )}
            <Terminal className="h-3.5 w-3.5" />
            {part.toolName || "tool"}
          </span>
          {part.toolStatus && (
            <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
              {part.toolStatus}
            </span>
          )}
        </button>
        {expanded && (
          <div className="space-y-2 border-t border-zinc-800 px-2.5 py-2 font-mono text-[11px]">
            {part.toolInput !== undefined && (
              <div>
                <div className="mb-1 text-[10px] uppercase text-zinc-500">
                  Input
                </div>
                <pre className="max-h-40 overflow-auto rounded bg-zinc-900 p-2 text-zinc-300">
                  {typeof part.toolInput === "string"
                    ? part.toolInput
                    : JSON.stringify(part.toolInput, null, 2)}
                </pre>
              </div>
            )}
            {part.toolOutput !== undefined && (
              <div>
                <div className="mb-1 text-[10px] uppercase text-zinc-500">
                  Output ({formatBytes(part.toolOutput.length)})
                </div>
                <pre className="max-h-56 overflow-auto rounded bg-zinc-900 p-2 text-zinc-300">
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
    <div className="rounded-md border border-zinc-800 bg-zinc-950/60 px-2.5 py-1.5 font-mono text-[11px] text-zinc-400">
      <span className="text-zinc-300">[{part.type}]</span>{" "}
      {part.filePath || part.text || JSON.stringify(part.raw).slice(0, 140)}
    </div>
  );
}

export function SessionPeekDrawer({
  detail,
  loading,
  error,
  dataDir,
  selected,
  onToggleSelect,
  onPeekKey,
  onClose,
}: Props) {
  const [tab, setTab] = useState<PeekTab>("transcript");
  const [search, setSearch] = useState("");
  const [showTools, setShowTools] = useState(true);
  const [showReasoning, setShowReasoning] = useState(true);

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
    <aside className="flex h-full flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/95 shadow-2xl">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-zinc-800 px-4 py-3">
        <div className="min-w-0 flex-1">
          {s ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${sourceBadgeClasses(
                    s.source
                  )}`}
                >
                  {sourceLabel(s.source)}
                </span>
                <span className="font-mono text-[11px] text-zinc-400">
                  {s.id}
                </span>
              </div>
              <h2 className="mt-1.5 truncate text-sm font-semibold text-zinc-100">
                {s.title}
              </h2>
            </>
          ) : (
            <h2 className="text-sm font-semibold text-zinc-200">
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
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  selected
                    ? "border-rose-500/60 bg-rose-500/20 text-rose-200"
                    : "border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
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
                href={getExportUrl(s.key, dataDir)}
                download
                title="Export full session JSON before deleting"
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-700"
              >
                <Download className="h-3.5 w-3.5" />
              </a>
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close peek drawer"
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {loading && (
        <div className="flex flex-1 items-center justify-center gap-2 text-xs text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading session transcript…
        </div>
      )}

      {!loading && error && (
        <div className="p-4 text-xs text-rose-300">{error}</div>
      )}

      {!loading && !error && detail && s && (
        <>
          {/* Metadata & Size Breakdown */}
          <div className="space-y-2.5 border-b border-zinc-800 bg-zinc-950/50 px-4 py-3 text-xs">
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
              <div className="text-zinc-500">
                Created:{" "}
                <span className="font-mono text-zinc-300">
                  {formatDateTime(s.timeCreated)}
                </span>
              </div>
              <div className="text-zinc-500">
                Updated:{" "}
                <span className="font-mono text-zinc-300">
                  {formatDateTime(s.timeUpdated)}
                </span>
              </div>
              {s.directory && (
                <div className="col-span-2 truncate text-zinc-500" title={s.directory}>
                  <FolderOpen className="mr-1 inline h-3 w-3" />
                  <span className="font-mono text-zinc-300">{s.directory}</span>
                </div>
              )}
              {s.model && (
                <div className="text-zinc-500">
                  Model:{" "}
                  <span className="font-mono text-zinc-300">{s.model}</span>
                </div>
              )}
              {s.cost !== null && s.cost > 0 && (
                <div className="text-zinc-500">
                  Cost:{" "}
                  <span className="font-mono text-zinc-300">
                    ${s.cost.toFixed(4)}
                  </span>
                </div>
              )}
            </div>

            {/* Parent / Child jump links */}
            {(s.parentKey || s.childKeys.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <GitBranch className="h-3 w-3 text-zinc-500" />
                {s.parentKey && (
                  <button
                    type="button"
                    onClick={() => onPeekKey(s.parentKey!)}
                    className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 font-mono text-zinc-300 hover:border-amber-500/50"
                  >
                    Parent: {s.parentId}
                  </button>
                )}
                {s.childKeys.map((ck) => (
                  <button
                    key={ck}
                    type="button"
                    onClick={() => onPeekKey(ck)}
                    className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 font-mono text-zinc-300 hover:border-amber-500/50"
                  >
                    Child: {ck.split(":")[1]}
                  </button>
                ))}
              </div>
            )}

            {/* Visual byte bar */}
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="text-zinc-400">
                  Estimated footprint:{" "}
                  <span className="font-mono font-medium text-zinc-100">
                    {formatBytes(s.bytes.total)}
                  </span>
                </span>
                <span className="font-mono text-[10px] text-zinc-500">
                  Msgs {formatBytes(s.bytes.messages)} · Parts{" "}
                  {formatBytes(s.bytes.parts)}
                  {s.bytes.events > 0
                    ? ` · Events ${formatBytes(s.bytes.events)}`
                    : ""}
                  {s.bytes.diffs > 0
                    ? ` · Diffs ${formatBytes(s.bytes.diffs)}`
                    : ""}
                </span>
              </div>
              <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                {[
                  { val: s.bytes.messages, cls: "bg-sky-400" },
                  { val: s.bytes.parts, cls: "bg-emerald-400" },
                  { val: s.bytes.events, cls: "bg-amber-400" },
                  { val: s.bytes.diffs, cls: "bg-violet-400" },
                ].map((seg, idx) => {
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
            </div>
          </div>

          {/* Tabs */}
          <div className="flex items-center gap-1 border-b border-zinc-800 px-4 pt-2 text-xs">
            {(
              [
                [
                  "transcript",
                  `Transcript (${detail.messages.length})`,
                  MessageSquare,
                ],
                ["diffs", `Diffs (${detail.diffs.length})`, FileDiff],
                ["events", `Events (${s.eventCount})`, Activity],
                ["raw", "Raw JSON", Code2],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 py-2 font-medium transition ${
                  tab === id
                    ? "border-amber-400 text-zinc-100"
                    : "border-transparent text-zinc-500 hover:text-zinc-300"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          {/* Tab Body */}
          <div className="flex-1 overflow-y-auto p-4">
            {tab === "transcript" && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                    <input
                      type="text"
                      placeholder="Filter inside transcript…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-1 pl-8 pr-2.5 text-xs text-zinc-200 placeholder:text-zinc-500 focus:border-zinc-600 focus:outline-none"
                    />
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-zinc-400">
                    <input
                      type="checkbox"
                      checked={showReasoning}
                      onChange={(e) => setShowReasoning(e.target.checked)}
                      className="accent-amber-500"
                    />
                    Reasoning
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-zinc-400">
                    <input
                      type="checkbox"
                      checked={showTools}
                      onChange={(e) => setShowTools(e.target.checked)}
                      className="accent-amber-500"
                    />
                    Tools
                  </label>
                </div>

                {filteredMessages.length === 0 ? (
                  <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-6 text-center text-xs text-zinc-500">
                    No messages to display.
                  </div>
                ) : (
                  filteredMessages.map((msg) => {
                    const isUser = msg.role === "user";
                    return (
                      <div
                        key={msg.id}
                        className={`rounded-xl border p-3 ${
                          isUser
                            ? "border-sky-500/25 bg-sky-500/[0.05]"
                            : "border-zinc-800 bg-zinc-950/60"
                        }`}
                      >
                        <div className="mb-2 flex items-center justify-between text-[11px]">
                          <span className="inline-flex items-center gap-1.5 font-semibold capitalize text-zinc-200">
                            {isUser ? (
                              <User className="h-3.5 w-3.5 text-sky-400" />
                            ) : (
                              <Bot className="h-3.5 w-3.5 text-emerald-400" />
                            )}
                            {msg.role}
                            {msg.seq !== null && (
                              <span className="font-mono font-normal text-zinc-500">
                                #{msg.seq}
                              </span>
                            )}
                          </span>
                          <div className="flex items-center gap-2 font-mono text-[10px] text-zinc-500">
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
              <div className="space-y-2.5">
                {detail.diffs.length === 0 ? (
                  <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-6 text-center text-xs text-zinc-500">
                    No stored file diffs for this session.
                  </div>
                ) : (
                  detail.diffs.map((d, idx) => (
                    <div
                      key={`${d.file}-${idx}`}
                      className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between font-mono">
                        <span className="text-zinc-200">{d.file}</span>
                        <span className="text-[11px]">
                          {d.additions !== undefined && (
                            <span className="text-emerald-400">
                              +{d.additions}
                            </span>
                          )}{" "}
                          {d.deletions !== undefined && (
                            <span className="text-rose-400">
                              -{d.deletions}
                            </span>
                          )}
                        </span>
                      </div>
                      {(d.before || d.after) && (
                        <div className="mt-2 grid grid-cols-1 gap-2 font-mono text-[11px]">
                          {d.before && (
                            <pre className="overflow-auto rounded bg-rose-950/40 p-2 text-rose-200">
                              - {d.before.slice(0, 1200)}
                            </pre>
                          )}
                          {d.after && (
                            <pre className="overflow-auto rounded bg-emerald-950/40 p-2 text-emerald-200">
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
              <div className="space-y-3 text-xs">
                {detail.eventBreakdown.length === 0 ? (
                  <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-6 text-center text-zinc-500">
                    No append-only 2.x event rows associated with this session.
                  </div>
                ) : (
                  <>
                    <div className="rounded-lg border border-zinc-800 bg-zinc-950/60">
                      <div className="border-b border-zinc-800 px-3 py-2 font-medium text-zinc-300">
                        Event log breakdown by type
                      </div>
                      <div className="divide-y divide-zinc-800/70">
                        {detail.eventBreakdown.map((ev) => (
                          <div
                            key={ev.type}
                            className="flex items-center justify-between px-3 py-2 font-mono text-[11px]"
                          >
                            <span className="text-zinc-200">{ev.type}</span>
                            <span className="text-zinc-400">
                              {ev.count} rows ·{" "}
                              <span className="text-amber-300">
                                {formatBytes(ev.bytes)}
                              </span>
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {detail.sampleEvents.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-zinc-400">
                          Latest {detail.sampleEvents.length} events (preview)
                        </div>
                        {detail.sampleEvents.map((ev, i) => (
                          <div
                            key={i}
                            className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-2 font-mono text-[11px]"
                          >
                            <div className="flex items-center justify-between text-zinc-400">
                              <span className="text-amber-300">{ev.type}</span>
                              <span>
                                {ev.seq !== null ? `seq ${ev.seq}` : ""}
                              </span>
                            </div>
                            <div className="mt-1 truncate text-zinc-500">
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
              <div className="space-y-3 font-mono text-[11px]">
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-2.5">
                  <div className="mb-1 text-[10px] uppercase text-zinc-500">
                    Storage Locations
                  </div>
                  {detail.storagePaths.map((p) => (
                    <div key={p} className="break-all text-zinc-300">
                      {p}
                    </div>
                  ))}
                </div>
                <pre className="overflow-auto rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-zinc-300">
                  {JSON.stringify(detail.rawSession, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
