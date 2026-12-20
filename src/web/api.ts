import type {
  DeleteBackupsRequest,
  DeleteBackupsResult,
  DeleteRequest,
  DeleteResult,
  MaintenanceRequest,
  MaintenanceResult,
  RunningProcessInfo,
  ScanResponse,
  SessionDetail,
} from "../shared/types.js";

export interface BootstrapInfo {
  token: string;
  dataDir: string;
  defaultDataDir: string;
  opencodeDir: string;
  defaultOpencodeDir: string;
  claudeDir: string;
  defaultClaudeDir: string;
  codexDir: string;
  defaultCodexDir: string;
  initialProject?: string | null;
  demoMode: boolean;
}

export interface DirParams {
  opencodeDir?: string;
  claudeDir?: string;
  codexDir?: string;
}

export interface ProcessesResponse {
  runningProcesses: RunningProcessInfo[];
  opencodeProcesses: RunningProcessInfo[];
  claudeProcesses: RunningProcessInfo[];
  codexProcesses: RunningProcessInfo[];
  activeClaudeSessionIds: string[];
}

let cachedToken: string | null = null;

function readMetaToken(): string | null {
  const el = document.querySelector<HTMLMetaElement>('meta[name="occ-token"]');
  const val = el?.content?.trim();
  if (!val || val === "__OCC_TOKEN__") return null;
  return val;
}

async function ensureToken(): Promise<string> {
  if (cachedToken) return cachedToken;
  const meta = readMetaToken();
  if (meta) {
    cachedToken = meta;
    return meta;
  }
  const boot = await fetchBootstrap();
  cachedToken = boot.token;
  return boot.token;
}

async function handleJson<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed with HTTP ${res.status}`);
  }
  return data;
}

function appendDirParams(params: URLSearchParams, dirs?: DirParams): void {
  if (dirs?.opencodeDir && dirs.opencodeDir.trim()) {
    params.set("opencodeDir", dirs.opencodeDir.trim());
  }
  if (dirs?.claudeDir && dirs.claudeDir.trim()) {
    params.set("claudeDir", dirs.claudeDir.trim());
  }
  if (dirs?.codexDir && dirs.codexDir.trim()) {
    params.set("codexDir", dirs.codexDir.trim());
  }
}

export async function fetchBootstrap(): Promise<BootstrapInfo> {
  const res = await fetch("/api/bootstrap");
  const data = await handleJson<BootstrapInfo>(res);
  cachedToken = data.token;
  return data;
}

export async function fetchScan(dirs?: DirParams): Promise<ScanResponse> {
  const params = new URLSearchParams();
  appendDirParams(params, dirs);
  const qs = params.toString();
  const res = await fetch(`/api/scan${qs ? `?${qs}` : ""}`);
  return handleJson<ScanResponse>(res);
}

export async function fetchSessionDetail(
  key: string,
  dirs?: DirParams
): Promise<SessionDetail> {
  const params = new URLSearchParams({ key });
  appendDirParams(params, dirs);
  const res = await fetch(`/api/session?${params.toString()}`);
  return handleJson<SessionDetail>(res);
}

export function getExportUrl(key: string, dirs?: DirParams): string {
  const params = new URLSearchParams({ key });
  appendDirParams(params, dirs);
  return `/api/session/export?${params.toString()}`;
}

export async function fetchRunningProcesses(
  dirs?: DirParams
): Promise<ProcessesResponse> {
  const params = new URLSearchParams();
  if (dirs?.claudeDir && dirs.claudeDir.trim()) {
    params.set("claudeDir", dirs.claudeDir.trim());
  }
  const qs = params.toString();
  const res = await fetch(`/api/processes${qs ? `?${qs}` : ""}`);
  return handleJson<ProcessesResponse>(res);
}

export async function postDeleteSessions(
  req: DeleteRequest,
  dirs?: DirParams
): Promise<DeleteResult> {
  const token = await ensureToken();
  const res = await fetch("/api/sessions/delete", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-TrajPrune-Token": token,
    },
    body: JSON.stringify({
      ...req,
      opencodeDir: dirs?.opencodeDir,
      claudeDir: dirs?.claudeDir,
      codexDir: dirs?.codexDir,
    }),
  });
  return handleJson<DeleteResult>(res);
}

export async function postMaintenance(
  req: MaintenanceRequest,
  dirs?: DirParams
): Promise<MaintenanceResult> {
  const token = await ensureToken();
  const res = await fetch("/api/maintenance", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-TrajPrune-Token": token,
    },
    body: JSON.stringify({
      ...req,
      opencodeDir: dirs?.opencodeDir,
      claudeDir: dirs?.claudeDir,
      codexDir: dirs?.codexDir,
    }),
  });
  return handleJson<MaintenanceResult>(res);
}

export async function postDeleteBackups(
  req: DeleteBackupsRequest,
  dirs?: DirParams
): Promise<DeleteBackupsResult> {
  const token = await ensureToken();
  const res = await fetch("/api/backups/delete", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-TrajPrune-Token": token,
    },
    body: JSON.stringify({
      ...req,
      opencodeDir: dirs?.opencodeDir,
      claudeDir: dirs?.claudeDir,
      codexDir: dirs?.codexDir,
    }),
  });
  return handleJson<DeleteBackupsResult>(res);
}
