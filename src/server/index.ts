import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  DeleteBackupsRequest,
  DeleteRequest,
  MaintenanceRequest,
} from "../shared/types.js";
import {
  deleteBackups,
  detectRunningOpencode,
  expandUserPath,
  resolveDefaultDataDir,
} from "./safety.js";
import {
  deleteSessions,
  peekSession,
  runMaintenance,
  scanWorkspace,
} from "./scanner.js";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

export interface ServerOptions {
  dataDir?: string;
  port?: number;
  host?: string;
  demoMode?: boolean;
  staticDir?: string;
}

export interface RunningServer {
  server: http.Server;
  url: string;
  port: number;
  token: string;
  dataDir: string;
  close(): Promise<void>;
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return (
      u.hostname === "127.0.0.1" ||
      u.hostname === "localhost" ||
      u.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

function isAllowedHost(host: string | undefined): boolean {
  if (!host) return true;
  const hostname = host.replace(/:\d+$/, "");
  return (
    hostname === "127.0.0.1" ||
    hostname === "localhost" ||
    hostname === "[::1]"
  );
}

async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 10 * 1024 * 1024) {
      throw new Error("Request body too large");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return {} as T;
  return JSON.parse(text) as T;
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(payload);
}

function resolveStaticDir(explicit?: string): string | null {
  if (explicit && fs.existsSync(explicit)) return explicit;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../web"),
    path.resolve(here, "../../dist/web"),
    path.resolve(process.cwd(), "dist/web"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, "index.html"))) return c;
  }
  return null;
}

export async function startServer(
  options: ServerOptions = {}
): Promise<RunningServer> {
  const host = options.host ?? "127.0.0.1";
  const initialDataDir = expandUserPath(
    options.dataDir ?? resolveDefaultDataDir()
  );
  const demoMode = options.demoMode ?? false;
  const token = crypto.randomBytes(24).toString("hex");
  const staticDir = resolveStaticDir(options.staticDir);

  const server = http.createServer(async (req, res) => {
    try {
      if (!isAllowedHost(req.headers.host)) {
        sendJson(res, 403, { error: "Forbidden host header" });
        return;
      }
      if (!isAllowedOrigin(req.headers.origin)) {
        sendJson(res, 403, { error: "Forbidden cross-origin request" });
        return;
      }

      const method = req.method ?? "GET";
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
      const pathname = url.pathname;

      const resolveTargetDir = (override?: string | null): string => {
        if (override && override.trim().length > 0) {
          return expandUserPath(override);
        }
        return initialDataDir;
      };

      // ---- API Routes ----
      if (pathname === "/api/bootstrap" && method === "GET") {
        sendJson(res, 200, {
          token,
          dataDir: initialDataDir,
          defaultDataDir: resolveDefaultDataDir(),
          demoMode,
        });
        return;
      }

      if (pathname === "/api/scan" && method === "GET") {
        const targetDir = resolveTargetDir(url.searchParams.get("dir"));
        const data = await scanWorkspace(targetDir);
        sendJson(res, 200, data);
        return;
      }

      if (pathname === "/api/session" && method === "GET") {
        const key = url.searchParams.get("key") ?? "";
        const targetDir = resolveTargetDir(url.searchParams.get("dir"));
        const detail = await peekSession(targetDir, key);
        if (!detail) {
          sendJson(res, 404, { error: `Session not found: ${key}` });
          return;
        }
        sendJson(res, 200, detail);
        return;
      }

      if (pathname === "/api/session/export" && method === "GET") {
        const key = url.searchParams.get("key") ?? "";
        const targetDir = resolveTargetDir(url.searchParams.get("dir"));
        const detail = await peekSession(targetDir, key);
        if (!detail) {
          sendJson(res, 404, { error: `Session not found: ${key}` });
          return;
        }
        const safeName = detail.summary.id.replace(/[^a-zA-Z0-9._-]/g, "_");
        const payload = JSON.stringify(detail, null, 2);
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeName}.json"`,
          "Cache-Control": "no-store",
        });
        res.end(payload);
        return;
      }

      if (pathname === "/api/processes" && method === "GET") {
        sendJson(res, 200, { runningProcesses: detectRunningOpencode() });
        return;
      }

      // Mutating routes require our per-session CSRF token
      if (pathname.startsWith("/api/") && method !== "GET" && method !== "HEAD") {
        const provided = req.headers["x-opencode-cleaner-token"];
        if (provided !== token) {
          sendJson(res, 403, { error: "Invalid or missing session security token" });
          return;
        }
      }

      if (pathname === "/api/sessions/delete" && method === "POST") {
        const body = await readJsonBody<DeleteRequest & { dir?: string }>(req);
        if (!Array.isArray(body.keys) || body.keys.length === 0) {
          sendJson(res, 400, { error: "keys array is required" });
          return;
        }
        const targetDir = resolveTargetDir(body.dir);
        const result = await deleteSessions(targetDir, body);
        sendJson(res, 200, result);
        return;
      }

      if (pathname === "/api/maintenance" && method === "POST") {
        const body = await readJsonBody<MaintenanceRequest & { dir?: string }>(
          req
        );
        if (!body.action) {
          sendJson(res, 400, { error: "action is required" });
          return;
        }
        const targetDir = resolveTargetDir(body.dir);
        const result = await runMaintenance(targetDir, body);
        sendJson(res, 200, result);
        return;
      }

      if (pathname === "/api/backups/delete" && method === "POST") {
        const body = await readJsonBody<
          DeleteBackupsRequest & { dir?: string }
        >(req);
        if (!Array.isArray(body.names) || body.names.length === 0) {
          sendJson(res, 400, { error: "names array is required" });
          return;
        }
        const targetDir = resolveTargetDir(body.dir);
        const result = deleteBackups(targetDir, body.names);
        sendJson(res, 200, result);
        return;
      }

      if (pathname.startsWith("/api/")) {
        sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
        return;
      }

      // ---- Static Web UI ----
      if (!staticDir) {
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(
          "OpenCode Cleaner API server is running. Build the frontend (`npm run build:web`) or run Vite dev server (`npm run dev:web`)."
        );
        return;
      }

      let relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      let filePath = path.resolve(staticDir, relPath);
      if (!filePath.startsWith(staticDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(staticDir, "index.html");
      }

      const ext = path.extname(filePath).toLowerCase();
      const mime = MIME_TYPES[ext] ?? "application/octet-stream";

      if (path.basename(filePath) === "index.html") {
        const html = fs
          .readFileSync(filePath, "utf8")
          .replace("__OCC_TOKEN__", token);
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(html);
        return;
      }

      res.writeHead(200, {
        "Content-Type": mime,
        "Cache-Control": "public, max-age=3600",
      });
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: message });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 4317, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const boundPort =
    typeof addr === "object" && addr ? addr.port : options.port ?? 4317;
  const url = `http://${host}:${boundPort}`;

  return {
    server,
    url,
    port: boundPort,
    token,
    dataDir: initialDataDir,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
