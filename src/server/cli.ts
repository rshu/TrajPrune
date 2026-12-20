import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pkg from "../../package.json" with { type: "json" };
import {
  createClaudeDemoFixture,
  createCodexDemoFixture,
  createDemoFixture,
} from "./fixtures.js";
import { startServer } from "./index.js";
import {
  expandUserPath,
  resolveDefaultClaudeDir,
  resolveDefaultCodexDir,
  resolveDefaultDataDir,
} from "./safety.js";

interface CliArgs {
  opencodeDir?: string;
  claudeDir?: string;
  codexDir?: string;
  project?: string;
  port: number;
  open: boolean;
  demo: boolean;
  help: boolean;
  version: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const parsed: CliArgs = {
    port: 4317,
    open: true,
    demo: false,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      parsed.help = true;
    } else if (arg === "--version" || arg === "-v") {
      parsed.version = true;
    } else if (arg === "--no-open") {
      parsed.open = false;
    } else if (arg === "--demo") {
      parsed.demo = true;
    } else if (arg === "--dir" || arg === "-d" || arg === "--opencode-dir") {
      parsed.opencodeDir = argv[++i];
    } else if (arg.startsWith("--dir=")) {
      parsed.opencodeDir = arg.slice(6);
    } else if (arg.startsWith("--opencode-dir=")) {
      parsed.opencodeDir = arg.slice("--opencode-dir=".length);
    } else if (arg === "--claude-dir") {
      parsed.claudeDir = argv[++i];
    } else if (arg.startsWith("--claude-dir=")) {
      parsed.claudeDir = arg.slice("--claude-dir=".length);
    } else if (arg === "--codex-dir") {
      parsed.codexDir = argv[++i];
    } else if (arg.startsWith("--codex-dir=")) {
      parsed.codexDir = arg.slice("--codex-dir=".length);
    } else if (arg === "--project") {
      parsed.project = argv[++i];
    } else if (arg.startsWith("--project=")) {
      parsed.project = arg.slice("--project=".length);
    } else if (arg === "--port" || arg === "-p") {
      const p = Number(argv[++i]);
      if (Number.isFinite(p) && p >= 0 && p <= 65535) parsed.port = p;
    } else if (arg.startsWith("--port=")) {
      const p = Number(arg.slice(7));
      if (Number.isFinite(p) && p >= 0 && p <= 65535) parsed.port = p;
    }
  }
  return parsed;
}

function printHelp(): void {
  console.log(`trajprune — Inspect, filter, and safely prune OpenCode, Claude Code & Codex sessions

Usage:
  trajprune [options]
  opencode-cleaner [options]   (legacy alias)

Options:
  -d, --opencode-dir <path>  OpenCode data directory (default: ~/.local/share/opencode)
      --claude-dir <path>    Claude Code directory (default: $CLAUDE_CONFIG_DIR or ~/.claude)
      --codex-dir <path>     Codex directory (default: $CODEX_HOME or ~/.codex)
      --project <path>       Pre-filter UI to a specific project directory (e.g. .)
  -p, --port <port>          Local HTTP port to bind on 127.0.0.1 (default: 4317)
      --no-open              Do not automatically open the browser
      --demo                 Launch with synthetic OpenCode + Claude Code + Codex datasets
  -v, --version              Print version
  -h, --help                 Show this help message
`);
}

function openBrowser(url: string): void {
  try {
    if (process.platform === "darwin") {
      spawn("open", [url], { stdio: "ignore", detached: true }).unref();
    } else if (process.platform === "win32") {
      spawn("cmd", ["/c", "start", "", url], {
        stdio: "ignore",
        detached: true,
      }).unref();
    } else {
      spawn("xdg-open", [url], { stdio: "ignore", detached: true }).unref();
    }
  } catch {
    // non-fatal if browser open fails
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }
  if (args.version) {
    console.log(`trajprune ${pkg.version}`);
    return;
  }

  let dataDir = args.opencodeDir
    ? expandUserPath(args.opencodeDir)
    : resolveDefaultDataDir();
  let claudeDir = args.claudeDir
    ? expandUserPath(args.claudeDir)
    : resolveDefaultClaudeDir();
  let codexDir = args.codexDir
    ? expandUserPath(args.codexDir)
    : resolveDefaultCodexDir();
  let tempDemoDir: string | null = null;

  if (args.demo) {
    tempDemoDir = fs.mkdtempSync(path.join(os.tmpdir(), "trajprune-demo-"));
    dataDir = path.join(tempDemoDir, "opencode");
    claudeDir = path.join(tempDemoDir, "claude");
    codexDir = path.join(tempDemoDir, "codex");
    await createDemoFixture(dataDir);
    await createClaudeDemoFixture(claudeDir);
    await createCodexDemoFixture(codexDir);
  }

  const initialProject = args.project
    ? expandUserPath(args.project)
    : null;

  const running = await startServer({
    dataDir,
    claudeDir,
    codexDir,
    initialProject,
    port: args.port,
    demoMode: args.demo,
  });

  console.log("");
  console.log("  TrajPrune");
  console.log(`  URL:          ${running.url}`);
  console.log(`  OpenCode:     ${running.dataDir}`);
  console.log(`  Claude Code:  ${running.claudeDir ?? "(disabled)"}`);
  console.log(`  Codex:        ${running.codexDir ?? "(disabled)"}`);
  if (initialProject) {
    console.log(`  Project:      ${initialProject}`);
  }
  if (args.demo) {
    console.log(
      "  Mode:         DEMO (synthetic OpenCode + Claude Code + Codex sessions)"
    );
  }
  console.log("  Press Ctrl+C to stop.");
  console.log("");

  if (args.open) {
    openBrowser(running.url);
  }

  const shutdown = async () => {
    await running.close();
    if (tempDemoDir) {
      try {
        fs.rmSync(tempDemoDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors
      }
    }
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Failed to start trajprune:", err);
  process.exit(1);
});
