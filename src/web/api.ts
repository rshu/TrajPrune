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
  demoMode: boolean;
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

export async function fetchBootstrap(): Promise<BootstrapInfo> {
  const res = await fetch("/api/bootstrap");
  const data = await handleJson<BootstrapInfo>(res);
  cachedToken = data.token;
  return data;
}

export async function fetchScan(dir?: string): Promise<ScanResponse> {
  const params = new URLSearchParams();
  if (dir && dir.trim()) params.set("dir", dir.trim());
  const qs = params.toString();
  const res = await fetch(`/api/scan${qs ? `?${qs}` : ""}`);
  return handleJson<ScanResponse>(res);
}

export async function fetchSessionDetail(
  key: string,
  dir?: string
): Promise<SessionDetail> {
  const params = new URLSearchParams({ key });
  if (dir && dir.trim()) params.set("dir", dir.trim());
  const res = await fetch(`/api/session?${params.toString()}`);
  return handleJson<SessionDetail>(res);
}

export function getExportUrl(key: string, dir?: string): string {
  const params = new URLSearchParams({ key });
  if (dir && dir.trim()) params.set("dir", dir.trim());
  return `/api/session/export?${params.toString()}`;
}

export async function fetchRunningProcesses(): Promise<{
  runningProcesses: RunningProcessInfo[];
}> {
  const res = await fetch("/api/processes");
  return handleJson<{ runningProcesses: RunningProcessInfo[] }>(res);
}

export async function postDeleteSessions(
  req: DeleteRequest,
  dir?: string
): Promise<DeleteResult> {
  const token = await ensureToken();
  const res = await fetch("/api/sessions/delete", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-OpenCode-Cleaner-Token": token,
    },
    body: JSON.stringify({ ...req, dir }),
  });
  return handleJson<DeleteResult>(res);
}

export async function postMaintenance(
  req: MaintenanceRequest,
  dir?: string
): Promise<MaintenanceResult> {
  const token = await ensureToken();
  const res = await fetch("/api/maintenance", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-OpenCode-Cleaner-Token": token,
    },
    body: JSON.stringify({ ...req, dir }),
  });
  return handleJson<MaintenanceResult>(res);
}

export async function postDeleteBackups(
  req: DeleteBackupsRequest,
  dir?: string
): Promise<DeleteBackupsResult> {
  const token = await ensureToken();
  const res = await fetch("/api/backups/delete", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-OpenCode-Cleaner-Token": token,
    },
    body: JSON.stringify({ ...req, dir }),
  });
  return handleJson<DeleteBackupsResult>(res);
}
