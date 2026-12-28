import type {
  DeleteBackupsRequest,
  DeleteBackupsResult,
  DeleteRequest,
  DeleteResult,
  MaintenanceRequest,
  MaintenanceResult,
  PathsCheckResponse,
  RestoreBackupRequest,
  RestoreBackupResult,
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
  dshDir: string;
  defaultDshDir: string;
  cursorDir: string;
  defaultCursorDir: string;
  cursorAppDir: string;
  defaultCursorAppDir: string;
  grokDir: string;
  defaultGrokDir: string;
  antigravityDir: string;
  defaultAntigravityDir: string;
  piDir: string;
  defaultPiDir: string;
  initialProject?: string | null;
  demoMode: boolean;
}

export interface DirParams {
  opencodeDir?: string;
  claudeDir?: string;
  codexDir?: string;
  dshDir?: string;
  cursorDir?: string;
  cursorAppDir?: string;
  grokDir?: string;
  antigravityDir?: string;
  piDir?: string;
}

export interface ProcessesResponse {
  runningProcesses: RunningProcessInfo[];
  opencodeProcesses: RunningProcessInfo[];
  claudeProcesses: RunningProcessInfo[];
  codexProcesses: RunningProcessInfo[];
  deepseekProcesses: RunningProcessInfo[];
  cursorProcesses: RunningProcessInfo[];
  antigravityProcesses: RunningProcessInfo[];
  piProcesses: RunningProcessInfo[];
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
  if (dirs?.dshDir && dirs.dshDir.trim()) {
    params.set("dshDir", dirs.dshDir.trim());
  }
  if (dirs?.cursorDir && dirs.cursorDir.trim()) {
    params.set("cursorDir", dirs.cursorDir.trim());
  }
  if (dirs?.cursorAppDir && dirs.cursorAppDir.trim()) {
    params.set("cursorAppDir", dirs.cursorAppDir.trim());
  }
  if (dirs?.grokDir && dirs.grokDir.trim()) {
    params.set("grokDir", dirs.grokDir.trim());
  }
  if (dirs?.antigravityDir && dirs.antigravityDir.trim()) {
    params.set("antigravityDir", dirs.antigravityDir.trim());
  }
  if (dirs?.piDir && dirs.piDir.trim()) {
    params.set("piDir", dirs.piDir.trim());
  }
}

function dirBodyFields(dirs?: DirParams) {
  return {
    opencodeDir: dirs?.opencodeDir,
    claudeDir: dirs?.claudeDir,
    codexDir: dirs?.codexDir,
    dshDir: dirs?.dshDir,
    cursorDir: dirs?.cursorDir,
    cursorAppDir: dirs?.cursorAppDir,
    grokDir: dirs?.grokDir,
    antigravityDir: dirs?.antigravityDir,
    piDir: dirs?.piDir,
  };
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
  if (dirs?.grokDir && dirs.grokDir.trim()) {
    params.set("grokDir", dirs.grokDir.trim());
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
      ...dirBodyFields(dirs),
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
      ...dirBodyFields(dirs),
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
      ...dirBodyFields(dirs),
    }),
  });
  return handleJson<DeleteBackupsResult>(res);
}

export async function postRestoreBackup(
  req: RestoreBackupRequest,
  dirs?: DirParams
): Promise<RestoreBackupResult> {
  const token = await ensureToken();
  const res = await fetch("/api/backups/restore", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-TrajPrune-Token": token,
    },
    body: JSON.stringify({
      ...req,
      ...dirBodyFields(dirs),
    }),
  });
  return handleJson<RestoreBackupResult>(res);
}

export async function fetchPathChecks(
  dirs: DirParams
): Promise<PathsCheckResponse> {
  const params = new URLSearchParams();
  appendDirParams(params, dirs);
  const qs = params.toString();
  const res = await fetch(`/api/paths/check${qs ? `?${qs}` : ""}`);
  return handleJson<PathsCheckResponse>(res);
}
