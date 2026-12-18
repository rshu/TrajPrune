import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDemoFixture } from "./fixtures.js";
import { startServer } from "./index.js";
import { expandUserPath, resolveDefaultDataDir } from "./safety.js";

interface CliArgs {
  dir?: string;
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
    } else if (arg === "--dir" || arg === "-d") {
      parsed.dir = argv[++i];
    } else if (arg.startsWith("--dir=")) {
      parsed.dir = arg.slice(6);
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
  console.log(`opencode-cleaner — Inspect, filter, and safely clean OpenCode 1.x & 2.x sessions

Usage:
  opencode-cleaner [options]

Options:
  -d, --dir <path>    OpenCode data directory (default: ~/.local/share/opencode)
  -p, --port <port>   Local HTTP port to bind on 127.0.0.1 (default: 4317)
      --no-open       Do not automatically open the browser
      --demo          Launch with a temporary synthetic 1.x + 2.x demo dataset
  -v, --version       Print version
  -h, --help          Show this help message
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
    console.log("opencode-cleaner 0.1.0");
    return;
  }

  let dataDir = args.dir
    ? expandUserPath(args.dir)
    : resolveDefaultDataDir();
  let tempDemoDir: string | null = null;

  if (args.demo) {
    tempDemoDir = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-cleaner-demo-"));
    await createDemoFixture(tempDemoDir);
    dataDir = tempDemoDir;
  }

  const running = await startServer({
    dataDir,
    port: args.port,
    demoMode: args.demo,
  });

  console.log("");
  console.log("  OpenCode Cleaner");
  console.log(`  URL:       ${running.url}`);
  console.log(`  Data dir:  ${running.dataDir}`);
  if (args.demo) {
    console.log("  Mode:      DEMO (temporary synthetic 1.x JSON + 1.x SQLite + 2.x SQLite)");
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
  console.error("Failed to start opencode-cleaner:", err);
  process.exit(1);
});
