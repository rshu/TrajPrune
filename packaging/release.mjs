#!/usr/bin/env node
/**
 * Validates version alignment across Node & Python metadata, syncs built runtime
 * assets (`dist/server` + `dist/web`) into `packaging/pypi/trajprune/_dist/` for
 * PyPI builds, and creates the self-contained GitHub Release / Homebrew tarball
 * (`dist/release/trajprune-v<ver>.tar.gz`) plus `dist/release/SHA256SUMS.txt`.
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PY_INIT_PATH = path.join(
  ROOT,
  "packaging",
  "pypi",
  "trajprune",
  "__init__.py"
);
const PY_DIST_DIR = path.join(ROOT, "packaging", "pypi", "trajprune", "_dist");

function readVersions() {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(ROOT, "package.json"), "utf8")
  );
  const pyInit = fs.readFileSync(PY_INIT_PATH, "utf8");
  const match = pyInit.match(/^__version__\s*=\s*"([^"]+)"/m);
  if (!match) {
    throw new Error(`Unable to parse __version__ from ${PY_INIT_PATH}`);
  }
  return {
    nodeVersion: String(pkg.version ?? "").trim(),
    pythonVersion: match[1].trim(),
  };
}

function parseCliArgs(argv) {
  let checkOnly = false;
  let expectedTag = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check-version") {
      checkOnly = true;
    } else if (arg === "--tag" && argv[i + 1]) {
      expectedTag = argv[++i].trim();
    } else if (arg.startsWith("--tag=")) {
      expectedTag = arg.slice(6).trim();
    }
  }
  return { checkOnly, expectedTag };
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function copyRuntimeDist(targetDir) {
  const serverDir = path.join(ROOT, "dist", "server");
  const webDir = path.join(ROOT, "dist", "web");
  fs.mkdirSync(targetDir, { recursive: true });
  fs.cpSync(serverDir, path.join(targetDir, "server"), { recursive: true });
  fs.cpSync(webDir, path.join(targetDir, "web"), { recursive: true });
}

function main() {
  const { checkOnly, expectedTag } = parseCliArgs(process.argv.slice(2));
  const { nodeVersion, pythonVersion } = readVersions();

  if (!nodeVersion) {
    throw new Error("package.json is missing a valid version");
  }
  if (nodeVersion !== pythonVersion) {
    throw new Error(
      `Version mismatch: package.json=${nodeVersion} vs ${path.relative(
        ROOT,
        PY_INIT_PATH
      )}=${pythonVersion}`
    );
  }
  if (expectedTag && expectedTag !== `v${nodeVersion}`) {
    throw new Error(
      `Tag mismatch: expected v${nodeVersion} to match package.json, got ${expectedTag}`
    );
  }

  console.log(`Version check OK: ${nodeVersion}`);
  if (checkOnly) return;

  const cliJs = path.join(ROOT, "dist", "server", "cli.js");
  const webIndex = path.join(ROOT, "dist", "web", "index.html");
  if (!fs.existsSync(cliJs) || !fs.existsSync(webIndex)) {
    throw new Error(
      "Missing dist/server/cli.js or dist/web/index.html. Run `npm run build` first."
    );
  }

  fs.chmodSync(cliJs, 0o755);

  // 1. Sync built server + web runtime assets into packaging/pypi/trajprune/_dist/
  fs.rmSync(PY_DIST_DIR, { recursive: true, force: true });
  copyRuntimeDist(PY_DIST_DIR);
  console.log(`Synced built assets -> ${path.relative(ROOT, PY_DIST_DIR)}`);

  // 2. Pack dist/release/trajprune-v<version>.tar.gz + SHA256SUMS.txt
  const releaseDir = path.join(ROOT, "dist", "release");
  const stageRootName = `trajprune-v${nodeVersion}`;
  const stageDir = path.join(releaseDir, stageRootName);
  const tarballName = `${stageRootName}.tar.gz`;
  const tarballPath = path.join(releaseDir, tarballName);

  fs.rmSync(releaseDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });

  copyRuntimeDist(path.join(stageDir, "dist"));
  for (const fileName of ["package.json", "README.md", "LICENSE"]) {
    fs.copyFileSync(path.join(ROOT, fileName), path.join(stageDir, fileName));
  }

  execFileSync("tar", ["-czf", tarballPath, "-C", releaseDir, stageRootName], {
    env: {
      ...process.env,
      // Prevent macOS tar from adding AppleDouble `._*` metadata entries
      COPYFILE_DISABLE: "1",
    },
    stdio: "inherit",
  });

  fs.rmSync(stageDir, { recursive: true, force: true });

  const sha256 = sha256File(tarballPath);
  const sumsPath = path.join(releaseDir, "SHA256SUMS.txt");
  fs.writeFileSync(sumsPath, `${sha256}  ${tarballName}\n`, "utf8");

  const sizeKb = (fs.statSync(tarballPath).size / 1024).toFixed(1);
  console.log(`Created ${path.relative(ROOT, tarballPath)} (${sizeKb} KB)`);
  console.log(`SHA256: ${sha256}`);
}

main();
