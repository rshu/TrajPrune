import type { AgentId, ScanResponse } from "../../shared/types.js";
import {
  AntigravityLogo,
  ClaudeLogo,
  CodexLogo,
  CursorLogo,
  DeepSeekLogo,
  OpenCodeLogo,
  PiLogo,
  type AgentIconComponent,
} from "../components/AgentIcons.js";

export interface AgentMeta {
  id: AgentId;
  label: string;
  shortLabel: string;
  pathHint: string;
  envVarHint: string;
  cliFlagHint: string;
  icon: AgentIconComponent;
  dotClass: string;
  barClass: string;
  iconBadgeClass: string;
  activeNavClass: string;
  pillClass: string;
  borderHoverClass: string;
}

export const AGENT_ORDER: AgentId[] = [
  "opencode",
  "claude-code",
  "codex",
  "deepseek-harness",
  "cursor",
  "antigravity",
  "pi",
];

export const AGENT_META: Record<AgentId, AgentMeta> = {
  opencode: {
    id: "opencode",
    label: "OpenCode",
    shortLabel: "OpenCode",
    pathHint: "~/.local/share/opencode",
    envVarHint: "$XDG_DATA_HOME/opencode",
    cliFlagHint: "--opencode-dir",
    icon: OpenCodeLogo,
    dotClass: "bg-emerald-500",
    barClass: "bg-emerald-500/85 dark:bg-emerald-400/80",
    iconBadgeClass:
      "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
    activeNavClass:
      "bg-emerald-50 text-emerald-900 ring-1 ring-emerald-300/80 dark:bg-emerald-500/15 dark:text-emerald-100 dark:ring-emerald-500/40",
    pillClass:
      "border-emerald-300/80 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-300",
    borderHoverClass: "hover:border-emerald-300 dark:hover:border-emerald-500/40",
  },
  "claude-code": {
    id: "claude-code",
    label: "Claude Code",
    shortLabel: "Claude",
    pathHint: "~/.claude",
    envVarHint: "$CLAUDE_CONFIG_DIR",
    cliFlagHint: "--claude-dir",
    icon: ClaudeLogo,
    dotClass: "bg-orange-500",
    barClass: "bg-orange-500/85 dark:bg-orange-400/85",
    iconBadgeClass:
      "bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
    activeNavClass:
      "bg-orange-50 text-orange-900 ring-1 ring-orange-300/80 dark:bg-orange-500/15 dark:text-orange-100 dark:ring-orange-500/40",
    pillClass:
      "border-orange-300/80 bg-orange-50 text-orange-700 dark:border-orange-500/35 dark:bg-orange-500/10 dark:text-orange-300",
    borderHoverClass: "hover:border-orange-300 dark:hover:border-orange-500/40",
  },
  codex: {
    id: "codex",
    label: "Codex",
    shortLabel: "Codex",
    pathHint: "~/.codex",
    envVarHint: "$CODEX_HOME",
    cliFlagHint: "--codex-dir",
    icon: CodexLogo,
    dotClass: "bg-indigo-500",
    barClass: "bg-indigo-500/85 dark:bg-indigo-400/85",
    iconBadgeClass:
      "bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
    activeNavClass:
      "bg-indigo-50 text-indigo-900 ring-1 ring-indigo-300/80 dark:bg-indigo-500/15 dark:text-indigo-100 dark:ring-indigo-500/40",
    pillClass:
      "border-indigo-300/80 bg-indigo-50 text-indigo-700 dark:border-indigo-500/35 dark:bg-indigo-500/10 dark:text-indigo-300",
    borderHoverClass: "hover:border-indigo-300 dark:hover:border-indigo-500/40",
  },
  "deepseek-harness": {
    id: "deepseek-harness",
    label: "DeepSeek Harness",
    shortLabel: "DeepSeek",
    pathHint: "~/.dsh",
    envVarHint: "$DSH_HOME",
    cliFlagHint: "--dsh-dir",
    icon: DeepSeekLogo,
    dotClass: "bg-sky-500",
    barClass: "bg-sky-500/85 dark:bg-sky-400/85",
    iconBadgeClass:
      "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
    activeNavClass:
      "bg-sky-50 text-sky-900 ring-1 ring-sky-300/80 dark:bg-sky-500/15 dark:text-sky-100 dark:ring-sky-500/40",
    pillClass:
      "border-sky-300/80 bg-sky-50 text-sky-700 dark:border-sky-500/35 dark:bg-sky-500/10 dark:text-sky-300",
    borderHoverClass: "hover:border-sky-300 dark:hover:border-sky-500/40",
  },
  cursor: {
    id: "cursor",
    label: "Cursor / Grok",
    shortLabel: "Cursor",
    pathHint: "~/.grok, Cursor IDE & ~/.cursor",
    envVarHint: "$GROK_HOME / $CURSOR_HOME",
    cliFlagHint: "--grok-dir / --cursor-dir",
    icon: CursorLogo,
    dotClass: "bg-violet-500",
    barClass: "bg-violet-500/85 dark:bg-violet-400/85",
    iconBadgeClass:
      "bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300",
    activeNavClass:
      "bg-violet-50 text-violet-900 ring-1 ring-violet-300/80 dark:bg-violet-500/15 dark:text-violet-100 dark:ring-violet-500/40",
    pillClass:
      "border-violet-300/80 bg-violet-50 text-violet-700 dark:border-violet-500/35 dark:bg-violet-500/10 dark:text-violet-300",
    borderHoverClass: "hover:border-violet-300 dark:hover:border-violet-500/40",
  },
  antigravity: {
    id: "antigravity",
    label: "Antigravity",
    shortLabel: "Antigravity",
    pathHint: "~/.gemini/antigravity",
    envVarHint: "$ANTIGRAVITY_HOME",
    cliFlagHint: "--antigravity-dir",
    icon: AntigravityLogo,
    dotClass: "bg-teal-500",
    barClass: "bg-teal-500/85 dark:bg-teal-400/85",
    iconBadgeClass:
      "bg-teal-100 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300",
    activeNavClass:
      "bg-teal-50 text-teal-900 ring-1 ring-teal-300/80 dark:bg-teal-500/15 dark:text-teal-100 dark:ring-teal-500/40",
    pillClass:
      "border-teal-300/80 bg-teal-50 text-teal-700 dark:border-teal-500/35 dark:bg-teal-500/10 dark:text-teal-300",
    borderHoverClass: "hover:border-teal-300 dark:hover:border-teal-500/40",
  },
  pi: {
    id: "pi",
    label: "Pi",
    shortLabel: "Pi",
    pathHint: "~/.pi/agent",
    envVarHint: "$PI_CODING_AGENT_DIR",
    cliFlagHint: "--pi-dir",
    icon: PiLogo,
    dotClass: "bg-pink-500",
    barClass: "bg-pink-500/85 dark:bg-pink-400/85",
    iconBadgeClass:
      "bg-pink-100 text-pink-700 dark:bg-pink-500/15 dark:text-pink-300",
    activeNavClass:
      "bg-pink-50 text-pink-900 ring-1 ring-pink-300/80 dark:bg-pink-500/15 dark:text-pink-100 dark:ring-pink-500/40",
    pillClass:
      "border-pink-300/80 bg-pink-50 text-pink-700 dark:border-pink-500/35 dark:bg-pink-500/10 dark:text-pink-300",
    borderHoverClass: "hover:border-pink-300 dark:hover:border-pink-500/40",
  },
};

export function getAgentReclaimableBytes(
  scan: ScanResponse,
  agent: AgentId
): number {
  switch (agent) {
    case "opencode":
      return (
        scan.overview.dbFreelistBytes +
        scan.overview.orphanedEvents.bytes +
        scan.overview.logDirBytes
      );
    case "claude-code":
      return (
        scan.claudeOverview.subagentsBytes +
        scan.claudeOverview.toolResultsBytes +
        scan.claudeOverview.workflowsBytes +
        scan.claudeOverview.orphanedSessionEnv.bytes +
        scan.claudeOverview.orphanedFileHistory.bytes +
        scan.claudeOverview.auxCacheBytes.total
      );
    case "codex":
      return (
        scan.codexOverview.totalSqliteFreelistBytes +
        scan.codexOverview.logsDbBytes +
        scan.codexOverview.auxCacheBytes.total
      );
    case "deepseek-harness":
      return (
        scan.deepseekOverview.legacyGenerationBytes +
        scan.deepseekOverview.orphanedCacheBytes
      );
    case "cursor":
      return (
        scan.cursorOverview.vscdbFreelistBytes +
        scan.cursorOverview.orphanedTranscriptBytes +
        scan.cursorOverview.auxCacheBytes.total
      );
    case "antigravity":
      return (
        scan.antigravityOverview.summariesDbFreelistBytes +
        scan.antigravityOverview.stepLogsBytes +
        scan.antigravityOverview.orphanedBrainBytes +
        scan.antigravityOverview.auxCacheBytes.total
      );
    case "pi":
      return scan.piOverview.debugLogBytes;
  }
}

export function getAgentBackupCount(scan: ScanResponse, agent: AgentId): number {
  switch (agent) {
    case "opencode":
      return scan.overview.backups.length;
    case "claude-code":
      return scan.claudeOverview.backups.length;
    case "codex":
      return scan.codexOverview.backups.length;
    case "deepseek-harness":
      return scan.deepseekOverview.backups.length;
    case "cursor":
      return scan.cursorOverview.backups.length;
    case "antigravity":
      return scan.antigravityOverview.backups.length;
    case "pi":
      return scan.piOverview.backups.length;
  }
}

export function getTotalReclaimableBytes(scan: ScanResponse): number {
  return AGENT_ORDER.reduce(
    (sum, id) => sum + getAgentReclaimableBytes(scan, id),
    0
  );
}

export function getTotalBackupCount(scan: ScanResponse): number {
  return AGENT_ORDER.reduce((sum, id) => sum + getAgentBackupCount(scan, id), 0);
}
