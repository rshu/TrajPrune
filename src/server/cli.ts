import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pkg from "../../package.json" with { type: "json" };
import {
  createAntigravityDemoFixture,
  createClaudeDemoFixture,
  createCodexDemoFixture,
  createCursorDemoFixture,
  createDeepSeekDemoFixture,
  createDemoFixture,
  createPiDemoFixture,
} from "./fixtures.js";
import { startServer } from "./index.js";
import {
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

interface CliArgs {
  opencodeDir?: string;
  claudeDir?: string;
  codexDir?: string;
  dshDir?: string;
  cursorDir?: string;
  cursorAppDir?: string;
  grokDir?: string;
  antigravityDir?: string;
  piDir?: string;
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
    } else if (arg === "--dsh-dir") {
      parsed.dshDir = argv[++i];
    } else if (arg.startsWith("--dsh-dir=")) {
      parsed.dshDir = arg.slice("--dsh-dir=".length);
    } else if (arg === "--cursor-dir") {
      parsed.cursorDir = argv[++i];
    } else if (arg.startsWith("--cursor-dir=")) {
      parsed.cursorDir = arg.slice("--cursor-dir=".length);
    } else if (arg === "--cursor-app-dir") {
      parsed.cursorAppDir = argv[++i];
    } else if (arg.startsWith("--cursor-app-dir=")) {
      parsed.cursorAppDir = arg.slice("--cursor-app-dir=".length);
    } else if (arg === "--grok-dir") {
      parsed.grokDir = argv[++i];
    } else if (arg.startsWith("--grok-dir=")) {
      parsed.grokDir = arg.slice("--grok-dir=".length);
    } else if (arg === "--antigravity-dir" || arg === "--agy-dir") {
      parsed.antigravityDir = argv[++i];
    } else if (arg.startsWith("--antigravity-dir=")) {
      parsed.antigravityDir = arg.slice("--antigravity-dir=".length);
    } else if (arg.startsWith("--agy-dir=")) {
      parsed.antigravityDir = arg.slice("--agy-dir=".length);
    } else if (arg === "--pi-dir") {
      parsed.piDir = argv[++i];
    } else if (arg.startsWith("--pi-dir=")) {
      parsed.piDir = arg.slice("--pi-dir=".length);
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
  console.log(`trajprune — Inspect, filter, and safely prune AI coding agent sessions
Supported agents: OpenCode, Claude Code, Codex, DeepSeek Harness, Cursor / Grok Build, Antigravity & Pi

Usage:
  trajprune [options]
  opencode-cleaner [options]   (legacy alias)

Options:
  -d, --opencode-dir <path>    OpenCode data directory (default: ~/.local/share/opencode)
      --claude-dir <path>      Claude Code directory (default: $CLAUDE_CONFIG_DIR or ~/.claude)
      --codex-dir <path>       Codex directory (default: $CODEX_HOME or ~/.codex)
      --dsh-dir <path>         DeepSeek Harness directory (default: $DSH_HOME or ~/.dsh)
      --cursor-dir <path>      Cursor CLI & transcripts dir (default: ~/.cursor)
      --cursor-app-dir <path>  Cursor IDE app support dir (default: ~/Library/Application Support/Cursor)
      --grok-dir <path>        Grok Build daemon dir (default: $GROK_HOME or ~/.grok)
      --antigravity-dir <path> Antigravity data dir (default: $ANTIGRAVITY_HOME or ~/.gemini/antigravity)
      --pi-dir <path>          Pi coding agent dir (default: $PI_CODING_AGENT_DIR or ~/.pi/agent)
      --project <path>         Pre-filter UI to a specific project directory (e.g. .)
  -p, --port <port>            Local HTTP port to bind on 127.0.0.1 (default: 4317)
      --no-open                Do not automatically open the browser
      --demo                   Launch with synthetic multi-agent demo datasets
  -v, --version                Print version
  -h, --help                   Show this help message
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
  let dshDir = args.dshDir
    ? expandUserPath(args.dshDir)
    : resolveDefaultDeepSeekDir();
  let cursorDir = args.cursorDir
    ? expandUserPath(args.cursorDir)
    : resolveDefaultCursorDir();
  let cursorAppDir = args.cursorAppDir
    ? expandUserPath(args.cursorAppDir)
    : resolveDefaultCursorAppDir();
  let grokDir = args.grokDir
    ? expandUserPath(args.grokDir)
    : resolveDefaultGrokDir();
  let antigravityDir = args.antigravityDir
    ? expandUserPath(args.antigravityDir)
    : resolveDefaultAntigravityDir();
  let piDir = args.piDir ? expandUserPath(args.piDir) : resolveDefaultPiDir();
  let tempDemoDir: string | null = null;

  if (args.demo) {
    tempDemoDir = fs.mkdtempSync(path.join(os.tmpdir(), "trajprune-demo-"));
    dataDir = path.join(tempDemoDir, "opencode");
    claudeDir = path.join(tempDemoDir, "claude");
    codexDir = path.join(tempDemoDir, "codex");
    dshDir = path.join(tempDemoDir, "dsh");
    cursorDir = path.join(tempDemoDir, "cursor-home");
    cursorAppDir = path.join(tempDemoDir, "cursor-app");
    grokDir = path.join(tempDemoDir, "grok-home");
    antigravityDir = path.join(tempDemoDir, "antigravity");
    piDir = path.join(tempDemoDir, "pi-agent");
    await createDemoFixture(dataDir);
    await createClaudeDemoFixture(claudeDir);
    await createCodexDemoFixture(codexDir);
    await createDeepSeekDemoFixture(dshDir);
    await createCursorDemoFixture(cursorDir, cursorAppDir, grokDir);
    await createAntigravityDemoFixture(antigravityDir);
    await createPiDemoFixture(piDir);
  }

  const initialProject = args.project
    ? expandUserPath(args.project)
    : null;

  const running = await startServer({
    dataDir,
    claudeDir,
    codexDir,
    dshDir,
    cursorDir,
    cursorAppDir,
    grokDir,
    antigravityDir,
    piDir,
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
  console.log(`  DeepSeek:     ${running.dshDir ?? "(disabled)"}`);
  console.log(`  Cursor CLI:   ${running.cursorDir ?? "(disabled)"}`);
  console.log(`  Cursor App:   ${running.cursorAppDir ?? "(disabled)"}`);
  console.log(`  Grok Build:   ${running.grokDir ?? "(disabled)"}`);
  console.log(`  Antigravity:  ${running.antigravityDir ?? "(disabled)"}`);
  console.log(`  Pi:           ${running.piDir ?? "(disabled)"}`);
  if (initialProject) {
    console.log(`  Project:      ${initialProject}`);
  }
  if (args.demo) {
    console.log(
      "  Mode:         DEMO (synthetic 7-agent datasets)"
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
