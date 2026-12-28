import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeProjectPath } from "../shared/projects.js";
import type {
  DeleteBackupsRequest,
  DeleteRequest,
  MaintenanceRequest,
  PathCheckStatus,
  RestoreBackupRequest,
} from "../shared/types.js";
import { detectRunningAntigravity } from "./adapters/antigravity.js";
import { detectRunningClaude } from "./adapters/claude-code.js";
import { detectRunningCodex } from "./adapters/codex.js";
import { detectRunningCursor } from "./adapters/cursor.js";
import { detectRunningDeepSeek } from "./adapters/deepseek-harness.js";
import { detectRunningPi, normalizePiAgentDir } from "./adapters/pi.js";
import {
  deleteBackups,
  detectRunningOpencode,
  expandUserPath,
  resolveDefaultAntigravityDir,
  resolveDefaultClaudeDir,
  resolveDefaultCodexDir,
  resolveDefaultCursorAppDir,
  resolveDefaultCursorDir,
  resolveDefaultDataDir,
  resolveDefaultDeepSeekDir,
  resolveDefaultGrokDir,
  resolveDefaultPiDir,
} from "./safety.js";
import {
  deleteSessions,
  peekSession,
  restoreAgentBackup,
  runMaintenance,
  scanWorkspace,
  type ExtraWorkspaceDirs,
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
  claudeDir?: string | null;
  codexDir?: string | null;
  dshDir?: string | null;
  cursorDir?: string | null;
  cursorAppDir?: string | null;
  grokDir?: string | null;
  antigravityDir?: string | null;
  piDir?: string | null;
  port?: number;
  host?: string;
  demoMode?: boolean;
  initialProject?: string | null;
  staticDir?: string;
}

export interface RunningServer {
  server: http.Server;
  url: string;
  port: number;
  token: string;
  dataDir: string;
  claudeDir: string | null;
  codexDir: string | null;
  dshDir: string | null;
  cursorDir: string | null;
  cursorAppDir: string | null;
  grokDir: string | null;
  antigravityDir: string | null;
  piDir: string | null;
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
  const initialClaudeDir =
    options.claudeDir === null
      ? null
      : expandUserPath(options.claudeDir ?? resolveDefaultClaudeDir());
  const initialCodexDir =
    options.codexDir === null
      ? null
      : expandUserPath(options.codexDir ?? resolveDefaultCodexDir());
  const initialDshDir =
    options.dshDir === null
      ? null
      : expandUserPath(options.dshDir ?? resolveDefaultDeepSeekDir());
  const initialCursorDir =
    options.cursorDir === null
      ? null
      : expandUserPath(options.cursorDir ?? resolveDefaultCursorDir());
  const initialCursorAppDir =
    options.cursorAppDir === null
      ? null
      : expandUserPath(options.cursorAppDir ?? resolveDefaultCursorAppDir());
  const initialGrokDir =
    options.grokDir === null
      ? null
      : expandUserPath(options.grokDir ?? resolveDefaultGrokDir());
  const initialAntigravityDir =
    options.antigravityDir === null
      ? null
      : expandUserPath(options.antigravityDir ?? resolveDefaultAntigravityDir());
  const initialPiDir =
    options.piDir === null
      ? null
      : expandUserPath(options.piDir ?? resolveDefaultPiDir());
  const demoMode = options.demoMode ?? false;
  const initialProject = options.initialProject
    ? normalizeProjectPath(expandUserPath(options.initialProject))
    : null;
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
      const url = new URL(
        req.url ?? "/",
        `http://${req.headers.host ?? "127.0.0.1"}`
      );
      const pathname = url.pathname;

      const resolveTargetOpencodeDir = (override?: string | null): string => {
        if (override && override.trim().length > 0) {
          return expandUserPath(override);
        }
        return initialDataDir;
      };

      const resolveTargetClaudeDir = (
        override?: string | null
      ): string | null => {
        if (override && override.trim().length > 0) {
          return expandUserPath(override);
        }
        return initialClaudeDir;
      };

      const resolveTargetCodexDir = (
        override?: string | null
      ): string | null => {
        if (override && override.trim().length > 0) {
          return expandUserPath(override);
        }
        return initialCodexDir;
      };

      const resolveOptionalOverride = (
        override: string | null | undefined,
        fallback: string | null
      ): string | null => {
        if (override && override.trim().length > 0) {
          return expandUserPath(override);
        }
        return fallback;
      };

      const resolveExtraFromSearch = (
        params: URLSearchParams
      ): ExtraWorkspaceDirs => ({
        dshDir: resolveOptionalOverride(params.get("dshDir"), initialDshDir),
        cursorDir: resolveOptionalOverride(
          params.get("cursorDir"),
          initialCursorDir
        ),
        cursorAppDir: resolveOptionalOverride(
          params.get("cursorAppDir"),
          initialCursorAppDir
        ),
        grokDir: resolveOptionalOverride(params.get("grokDir"), initialGrokDir),
        antigravityDir: resolveOptionalOverride(
          params.get("antigravityDir"),
          initialAntigravityDir
        ),
        piDir: resolveOptionalOverride(params.get("piDir"), initialPiDir),
      });

      const resolveExtraFromBody = (body: {
        dshDir?: string;
        cursorDir?: string;
        cursorAppDir?: string;
        grokDir?: string;
        antigravityDir?: string;
        piDir?: string;
      }): ExtraWorkspaceDirs => ({
        dshDir: resolveOptionalOverride(body.dshDir, initialDshDir),
        cursorDir: resolveOptionalOverride(body.cursorDir, initialCursorDir),
        cursorAppDir: resolveOptionalOverride(
          body.cursorAppDir,
          initialCursorAppDir
        ),
        grokDir: resolveOptionalOverride(body.grokDir, initialGrokDir),
        antigravityDir: resolveOptionalOverride(
          body.antigravityDir,
          initialAntigravityDir
        ),
        piDir: resolveOptionalOverride(body.piDir, initialPiDir),
      });

      // ---- API Routes ----
      if (pathname === "/api/bootstrap" && method === "GET") {
        const defaultOpencodeDir = resolveDefaultDataDir();
        const defaultClaudeDir = resolveDefaultClaudeDir();
        const defaultCodexDir = resolveDefaultCodexDir();
        const defaultDshDir = resolveDefaultDeepSeekDir();
        const defaultCursorDir = resolveDefaultCursorDir();
        const defaultCursorAppDir = resolveDefaultCursorAppDir();
        const defaultGrokDir = resolveDefaultGrokDir();
        const defaultAntigravityDir = resolveDefaultAntigravityDir();
        const defaultPiDir = resolveDefaultPiDir();
        sendJson(res, 200, {
          token,
          dataDir: initialDataDir,
          defaultDataDir: defaultOpencodeDir,
          opencodeDir: initialDataDir,
          defaultOpencodeDir,
          claudeDir: initialClaudeDir ?? "",
          defaultClaudeDir,
          codexDir: initialCodexDir ?? "",
          defaultCodexDir,
          dshDir: initialDshDir ?? "",
          defaultDshDir,
          cursorDir: initialCursorDir ?? "",
          defaultCursorDir,
          cursorAppDir: initialCursorAppDir ?? "",
          defaultCursorAppDir,
          grokDir: initialGrokDir ?? "",
          defaultGrokDir,
          antigravityDir: initialAntigravityDir ?? "",
          defaultAntigravityDir,
          piDir: initialPiDir ?? "",
          defaultPiDir,
          initialProject,
          demoMode,
        });
        return;
      }

      if (pathname === "/api/scan" && method === "GET") {
        const targetDir = resolveTargetOpencodeDir(
          url.searchParams.get("opencodeDir") ?? url.searchParams.get("dir")
        );
        const targetClaudeDir = resolveTargetClaudeDir(
          url.searchParams.get("claudeDir")
        );
        const targetCodexDir = resolveTargetCodexDir(
          url.searchParams.get("codexDir")
        );
        const extra = resolveExtraFromSearch(url.searchParams);
        const data = await scanWorkspace(
          targetDir,
          targetClaudeDir,
          targetCodexDir,
          extra
        );
        sendJson(res, 200, data);
        return;
      }

      if (pathname === "/api/session" && method === "GET") {
        const key = url.searchParams.get("key") ?? "";
        const targetDir = resolveTargetOpencodeDir(
          url.searchParams.get("opencodeDir") ?? url.searchParams.get("dir")
        );
        const targetClaudeDir = resolveTargetClaudeDir(
          url.searchParams.get("claudeDir")
        );
        const targetCodexDir = resolveTargetCodexDir(
          url.searchParams.get("codexDir")
        );
        const extra = resolveExtraFromSearch(url.searchParams);
        const detail = await peekSession(
          targetDir,
          key,
          targetClaudeDir,
          targetCodexDir,
          extra
        );
        if (!detail) {
          sendJson(res, 404, { error: `Session not found: ${key}` });
          return;
        }
        sendJson(res, 200, detail);
        return;
      }

      if (pathname === "/api/session/export" && method === "GET") {
        const key = url.searchParams.get("key") ?? "";
        const targetDir = resolveTargetOpencodeDir(
          url.searchParams.get("opencodeDir") ?? url.searchParams.get("dir")
        );
        const targetClaudeDir = resolveTargetClaudeDir(
          url.searchParams.get("claudeDir")
        );
        const targetCodexDir = resolveTargetCodexDir(
          url.searchParams.get("codexDir")
        );
        const extra = resolveExtraFromSearch(url.searchParams);
        const detail = await peekSession(
          targetDir,
          key,
          targetClaudeDir,
          targetCodexDir,
          extra
        );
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

      if (pathname === "/api/paths/check" && method === "GET") {
        const keys = [
          "opencodeDir",
          "claudeDir",
          "codexDir",
          "dshDir",
          "cursorDir",
          "cursorAppDir",
          "grokDir",
          "antigravityDir",
          "piDir",
        ] as const;
        const result: Record<string, PathCheckStatus> = {};
        for (const k of keys) {
          const raw = url.searchParams.get(k)?.trim() ?? "";
          if (!raw) continue;
          const expanded = expandUserPath(raw);
          const resolvedPath =
            k === "piDir" ? normalizePiAgentDir(expanded) : expanded;
          let exists = false;
          let isDirectory = false;
          let readable = false;
          try {
            const st = fs.statSync(resolvedPath);
            exists = true;
            isDirectory = st.isDirectory();
            fs.accessSync(resolvedPath, fs.constants.R_OK);
            readable = true;
          } catch {
            // path missing or unreadable
          }
          result[k] = {
            input: raw,
            resolvedPath,
            exists,
            isDirectory,
            readable,
          };
        }
        sendJson(res, 200, result);
        return;
      }

      if (pathname === "/api/processes" && method === "GET") {
        const targetClaudeDir = resolveTargetClaudeDir(
          url.searchParams.get("claudeDir")
        );
        const targetGrokDir = resolveOptionalOverride(
          url.searchParams.get("grokDir"),
          initialGrokDir
        );
        const opencodeProcesses = detectRunningOpencode();
        const claude = targetClaudeDir
          ? detectRunningClaude(targetClaudeDir)
          : { activeSessionIds: new Set<string>(), runningProcesses: [] };
        const codexProcesses = detectRunningCodex();
        const deepseekProcesses = detectRunningDeepSeek();
        const cursorProcesses = detectRunningCursor(targetGrokDir);
        const antigravityProcesses = detectRunningAntigravity();
        const piProcesses = detectRunningPi();
        sendJson(res, 200, {
          runningProcesses: [
            ...opencodeProcesses,
            ...claude.runningProcesses,
            ...codexProcesses,
            ...deepseekProcesses,
            ...cursorProcesses,
            ...antigravityProcesses,
            ...piProcesses,
          ],
          opencodeProcesses,
          claudeProcesses: claude.runningProcesses,
          codexProcesses,
          deepseekProcesses,
          cursorProcesses,
          antigravityProcesses,
          piProcesses,
          activeClaudeSessionIds: Array.from(claude.activeSessionIds),
        });
        return;
      }

      // Mutating routes require our per-session CSRF token
      if (pathname.startsWith("/api/") && method !== "GET" && method !== "HEAD") {
        const provided =
          req.headers["x-trajprune-token"] ??
          req.headers["x-agent-cleaner-token"] ??
          req.headers["x-opencode-cleaner-token"];
        if (provided !== token) {
          sendJson(res, 403, {
            error: "Invalid or missing session security token",
          });
          return;
        }
      }

      if (pathname === "/api/sessions/delete" && method === "POST") {
        const body = await readJsonBody<
          DeleteRequest & {
            dir?: string;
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
        >(req);
        if (!Array.isArray(body.keys) || body.keys.length === 0) {
          sendJson(res, 400, { error: "keys array is required" });
          return;
        }
        const targetDir = resolveTargetOpencodeDir(body.opencodeDir ?? body.dir);
        const targetClaudeDir = resolveTargetClaudeDir(body.claudeDir);
        const targetCodexDir = resolveTargetCodexDir(body.codexDir);
        const extra = resolveExtraFromBody(body);
        const result = await deleteSessions(
          targetDir,
          body,
          targetClaudeDir,
          targetCodexDir,
          extra
        );
        sendJson(res, 200, result);
        return;
      }

      if (pathname === "/api/maintenance" && method === "POST") {
        const body = await readJsonBody<
          MaintenanceRequest & {
            dir?: string;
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
        >(req);
        if (!body.action) {
          sendJson(res, 400, { error: "action is required" });
          return;
        }
        const targetDir = resolveTargetOpencodeDir(body.opencodeDir ?? body.dir);
        const targetClaudeDir = resolveTargetClaudeDir(body.claudeDir);
        const targetCodexDir = resolveTargetCodexDir(body.codexDir);
        const extra = resolveExtraFromBody(body);
        const result = await runMaintenance(
          targetDir,
          body,
          targetClaudeDir,
          targetCodexDir,
          extra
        );
        sendJson(res, 200, result);
        return;
      }

      if (pathname === "/api/backups/delete" && method === "POST") {
        const body = await readJsonBody<
          DeleteBackupsRequest & {
            dir?: string;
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
        >(req);
        if (!Array.isArray(body.names) || body.names.length === 0) {
          sendJson(res, 400, { error: "names array is required" });
          return;
        }
        if (body.agent === "cursor") {
          const extra = resolveExtraFromBody(body);
          const roots = Array.from(
            new Set(
              [extra.cursorDir, extra.grokDir, extra.cursorAppDir].filter(
                (r): r is string => Boolean(r && r.trim().length > 0)
              )
            )
          );
          if (roots.length === 0) {
            sendJson(res, 400, {
              error: "Target backup directory not configured",
            });
            return;
          }
          const deletedSet = new Set<string>();
          let bytesFreed = 0;
          let remaining = [...body.names];
          for (const root of roots) {
            if (remaining.length === 0) break;
            const r = deleteBackups(root, remaining);
            for (const n of r.deletedNames) deletedSet.add(n);
            bytesFreed += r.bytesFreed;
            remaining = remaining.filter((n) => !deletedSet.has(n));
          }
          const warnings = remaining.map((n) => `Backup not found: ${n}`);
          sendJson(res, 200, {
            deletedNames: Array.from(deletedSet),
            bytesFreed,
            warnings,
          });
          return;
        }
        const targetDir =
          body.agent === "claude-code"
            ? resolveTargetClaudeDir(body.claudeDir)
            : body.agent === "codex"
            ? resolveTargetCodexDir(body.codexDir)
            : body.agent === "deepseek-harness"
            ? resolveOptionalOverride(body.dshDir, initialDshDir)
            : body.agent === "antigravity"
            ? resolveOptionalOverride(
                body.antigravityDir,
                initialAntigravityDir
              )
            : body.agent === "pi"
            ? (() => {
                const raw = resolveOptionalOverride(body.piDir, initialPiDir);
                return raw ? normalizePiAgentDir(raw) : null;
              })()
            : resolveTargetOpencodeDir(body.opencodeDir ?? body.dir);
        if (!targetDir) {
          sendJson(res, 400, { error: "Target backup directory not configured" });
          return;
        }
        const result = deleteBackups(targetDir, body.names);
        sendJson(res, 200, result);
        return;
      }

      if (pathname === "/api/backups/restore" && method === "POST") {
        const body = await readJsonBody<
          RestoreBackupRequest & {
            dir?: string;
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
        >(req);
        if (!body.name || !body.agent) {
          sendJson(res, 400, { error: "name and agent are required" });
          return;
        }
        const targetDir = resolveTargetOpencodeDir(body.opencodeDir ?? body.dir);
        const targetClaudeDir = resolveTargetClaudeDir(body.claudeDir);
        const targetCodexDir = resolveTargetCodexDir(body.codexDir);
        const extra = resolveExtraFromBody(body);
        const result = await restoreAgentBackup(
          targetDir,
          body,
          targetClaudeDir,
          targetCodexDir,
          extra
        );
        sendJson(res, 200, result);
        return;
      }

      if (pathname.startsWith("/api/")) {
        sendJson(res, 404, {
          error: `Unknown API route: ${method} ${pathname}`,
        });
        return;
      }

      // ---- Static Web UI ----
      if (!staticDir) {
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(
          "TrajPrune API server is running. Build the frontend (`npm run build:web`) or run Vite dev server (`npm run dev:web`)."
        );
        return;
      }

      const relPath =
        pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      let filePath = path.resolve(staticDir, relPath);
      if (
        !filePath.startsWith(staticDir) ||
        !fs.existsSync(filePath) ||
        fs.statSync(filePath).isDirectory()
      ) {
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
    claudeDir: initialClaudeDir,
    codexDir: initialCodexDir,
    dshDir: initialDshDir,
    cursorDir: initialCursorDir,
    cursorAppDir: initialCursorAppDir,
    grokDir: initialGrokDir,
    antigravityDir: initialAntigravityDir,
    piDir: initialPiDir,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
