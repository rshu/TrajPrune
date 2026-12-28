import type {
  AgentId,
  FilterParams,
  StorageSource,
} from "../../shared/types.js";

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const decimals = idx === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(decimals)} ${units[idx]}`;
}

export function formatShortDate(ms: number): string {
  if (!ms) return "—";
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(new Date(ms));
}

export function formatDateTime(ms: number): string {
  if (!ms) return "—";
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ms));
}

export function formatRelativeTime(ms: number, nowMs = Date.now()): string {
  if (!ms) return "—";
  const diffSec = Math.round((nowMs - ms) / 1000);
  if (diffSec < 0) return formatShortDate(ms);
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  const diffMo = Math.floor(diffDay / 30);
  if (diffMo < 12) return `${diffMo}mo ago`;
  return `${Math.floor(diffDay / 365)}y ago`;
}

export function shortenPath(fullPath: string | null): string {
  if (!fullPath) return "—";
  const normalized = fullPath.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
  if (normalized.length <= 42) return normalized;
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length <= 2) return normalized;
  return `…/${parts.slice(-2).join("/")}`;
}

export function agentLabel(agent: AgentId): string {
  switch (agent) {
    case "opencode":
      return "OpenCode";
    case "claude-code":
      return "Claude Code";
    case "codex":
      return "Codex";
    case "deepseek-harness":
      return "DeepSeek Harness";
    case "cursor":
      return "Cursor / Grok";
    case "antigravity":
      return "Antigravity";
    case "pi":
      return "Pi";
  }
}

export function sourceLabel(source: StorageSource): string {
  switch (source) {
    case "json-v1":
      return "1.x JSON";
    case "sqlite-v1":
      return "1.x SQLite";
    case "sqlite-v2":
      return "2.x SQLite";
    case "claude-jsonl":
      return "Claude Code";
    case "codex-sqlite":
      return "Codex";
    case "codex-jsonl":
      return "Codex JSONL";
    case "dsh-jsonl":
      return "DSH Zstd";
    case "cursor-grok":
      return "Grok Build";
    case "cursor-vscdb":
      return "Cursor IDE";
    case "cursor-cli":
      return "Cursor CLI";
    case "antigravity-db":
      return "Antigravity";
    case "pi-jsonl":
      return "Pi JSONL";
  }
}

export function sourceBadgeClasses(source: StorageSource): string {
  switch (source) {
    case "json-v1":
      return "bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30";
    case "sqlite-v1":
      return "bg-sky-50 text-sky-800 border-sky-300 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30";
    case "sqlite-v2":
      return "bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30";
    case "claude-jsonl":
      return "bg-orange-50 text-orange-800 border-orange-300 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/35";
    case "codex-sqlite":
      return "bg-indigo-50 text-indigo-800 border-indigo-300 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/35";
    case "codex-jsonl":
      return "bg-cyan-50 text-cyan-800 border-cyan-300 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/35";
    case "dsh-jsonl":
      return "bg-sky-50 text-sky-800 border-sky-300 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/35";
    case "cursor-grok":
      return "bg-violet-50 text-violet-800 border-violet-300 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/35";
    case "cursor-vscdb":
      return "bg-purple-50 text-purple-800 border-purple-300 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-500/35";
    case "cursor-cli":
      return "bg-fuchsia-50 text-fuchsia-800 border-fuchsia-300 dark:bg-fuchsia-500/15 dark:text-fuchsia-300 dark:border-fuchsia-500/35";
    case "antigravity-db":
      return "bg-teal-50 text-teal-800 border-teal-300 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/35";
    case "pi-jsonl":
      return "bg-pink-50 text-pink-800 border-pink-300 dark:bg-pink-500/15 dark:text-pink-300 dark:border-pink-500/35";
  }
}

export function describeDateFilter(filter: FilterParams): string {
  const mode = filter.dateMode ?? "all";
  const field = filter.dateField === "timeCreated" ? "Created" : "Updated";
  const inv = filter.invertDateRange ? "NOT " : "";

  if (mode === "all") return "All dates";
  if (mode === "within_days") {
    return `${field} ${inv}within last ${filter.days ?? 7}d`;
  }
  if (mode === "older_than_days") {
    return `${field} ${inv}older than ${filter.days ?? 30}d`;
  }
  const from = filter.dateFrom || "any";
  const to = filter.dateTo || "any";
  return `${field} ${inv}${from} → ${to}`;
}

export function toDateInputValue(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
