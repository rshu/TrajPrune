import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createAntigravityDemoFixture,
  createClaudeDemoFixture,
  createCodexDemoFixture,
  createCursorDemoFixture,
  createDeepSeekDemoFixture,
  createDemoFixture,
  createPiDemoFixture,
} from "../src/server/fixtures.js";
import { startServer, type RunningServer } from "../src/server/index.js";
import type {
  DeleteBackupsResult,
  DeleteResult,
  MaintenanceResult,
  PathsCheckResponse,
  RestoreBackupResult,
  ScanResponse,
  SessionDetail,
} from "../src/shared/types.js";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

async function setupServer(): Promise<{
  server: RunningServer;
  opencodeDir: string;
  claudeDir: string;
  codexDir: string;
  dshDir: string;
  cursorDir: string;
  cursorAppDir: string;
  grokDir: string;
  antigravityDir: string;
  piDir: string;
}> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ac-api-"));
  const opencodeDir = path.join(root, "opencode");
  const claudeDir = path.join(root, "claude");
  const codexDir = path.join(root, "codex");
  const dshDir = path.join(root, "dsh");
  const cursorDir = path.join(root, "cursor-home");
  const cursorAppDir = path.join(root, "cursor-app");
  const grokDir = path.join(root, "grok-home");
  const antigravityDir = path.join(root, "antigravity");
  const piDir = path.join(root, "pi-agent");
  const fixedNow = new Date("2026-12-18T12:00:00Z").getTime();
  await createDemoFixture(opencodeDir, fixedNow);
  await createClaudeDemoFixture(claudeDir, fixedNow);
  await createCodexDemoFixture(codexDir, fixedNow);
  await createDeepSeekDemoFixture(dshDir, fixedNow);
  await createCursorDemoFixture(cursorDir, cursorAppDir, grokDir, fixedNow);
  await createAntigravityDemoFixture(antigravityDir, fixedNow);
  await createPiDemoFixture(piDir, fixedNow);
  const server = await startServer({
    dataDir: opencodeDir,
    claudeDir,
    codexDir,
    dshDir,
    cursorDir,
    cursorAppDir,
    grokDir,
    antigravityDir,
    piDir,
    initialProject: "/Users/dev/projects/acme-web/",
    port: 0,
    demoMode: true,
  });
  cleanups.push(async () => {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    server,
    opencodeDir,
    claudeDir,
    codexDir,
    dshDir,
    cursorDir,
    cursorAppDir,
    grokDir,
    antigravityDir,
    piDir,
  };
}

describe("Local HTTP API (7 Agents: OpenCode + Claude Code + Codex + DeepSeek + Cursor/Grok + Antigravity + Pi)", () => {
  it("scans, peeks, exports, enforces CSRF token, prunes bloat, and cleans sessions & backups across all 7 agents", async () => {
    const {
      server,
      claudeDir,
      codexDir,
      dshDir,
      grokDir,
      antigravityDir,
      piDir,
    } = await setupServer();

    const boot = (await (
      await fetch(`${server.url}/api/bootstrap`)
    ).json()) as {
      token: string;
      demoMode: boolean;
      opencodeDir: string;
      claudeDir: string;
      codexDir: string;
      dshDir: string;
      cursorDir: string;
      cursorAppDir: string;
      grokDir: string;
      antigravityDir: string;
      piDir: string;
      initialProject: string | null;
    };
    expect(boot.token).toBe(server.token);
    expect(boot.demoMode).toBe(true);
    expect(boot.claudeDir).toBe(claudeDir);
    expect(boot.codexDir).toBe(codexDir);
    expect(boot.dshDir).toBe(dshDir);
    expect(boot.grokDir).toBe(grokDir);
    expect(boot.antigravityDir).toBe(antigravityDir);
    expect(boot.piDir).toBe(piDir);
    expect(boot.initialProject).toBe("/Users/dev/projects/acme-web");

    const scan = (await (
      await fetch(`${server.url}/api/scan`)
    ).json()) as ScanResponse;
    expect(scan.agents.opencode.sessionCount).toBe(12);
    expect(scan.agents["claude-code"].sessionCount).toBe(3);
    expect(scan.agents.codex.sessionCount).toBe(5);
    expect(scan.agents["deepseek-harness"].sessionCount).toBe(3);
    expect(scan.agents.cursor.sessionCount).toBe(6);
    expect(scan.agents.antigravity.sessionCount).toBe(3);
    expect(scan.agents.pi.sessionCount).toBe(3);
    expect(scan.sessions.length).toBe(35);
    expect(scan.projectDirectoryExists).toBeDefined();
    expect(
      scan.projectDirectoryExists?.["/Users/dev/projects/acme-web"]
    ).toBe(false);

    // Peek OpenCode, Claude Code, and Codex sessions
    const peekOc = (await (
      await fetch(
        `${server.url}/api/session?key=${encodeURIComponent(
          "sqlite-v2:ses_2x_dec_rag_102"
        )}`
      )
    ).json()) as SessionDetail;
    expect(peekOc.summary.id).toBe("ses_2x_dec_rag_102");
    expect(peekOc.messages.length).toBe(2);

    const claudeKey = "claude-jsonl:11111111-1111-4111-8111-111111111101";
    const peekCc = (await (
      await fetch(
        `${server.url}/api/session?key=${encodeURIComponent(claudeKey)}`
      )
    ).json()) as SessionDetail;
    expect(peekCc.summary.agent).toBe("claude-code");
    expect(peekCc.messages.length).toBe(3);

    const codexKey = "codex-sqlite:01a20000-0000-7000-8000-000000000001";
    const peekCx = (await (
      await fetch(
        `${server.url}/api/session?key=${encodeURIComponent(codexKey)}`
      )
    ).json()) as SessionDetail;
    expect(peekCx.summary.agent).toBe("codex");
    expect(peekCx.messages.length).toBe(5);
    expect(peekCx.diffs.length).toBe(1);

    const dshKey = "dsh-jsonl:session-dsh-11111111-aaaa-4111-8111-111111111111";
    const peekDsh = (await (
      await fetch(`${server.url}/api/session?key=${encodeURIComponent(dshKey)}`)
    ).json()) as SessionDetail;
    expect(peekDsh.summary.agent).toBe("deepseek-harness");
    expect(peekDsh.messages.length).toBe(2);

    const cursorKey = "cursor-vscdb:b3333333-3333-4333-8333-333333333333";
    const peekCur = (await (
      await fetch(
        `${server.url}/api/session?key=${encodeURIComponent(cursorKey)}`
      )
    ).json()) as SessionDetail;
    expect(peekCur.summary.agent).toBe("cursor");
    expect(peekCur.messages.length).toBe(2);

    const agyKey = "antigravity-db:e1111111-1111-4111-8111-111111111111";
    const peekAgy = (await (
      await fetch(`${server.url}/api/session?key=${encodeURIComponent(agyKey)}`)
    ).json()) as SessionDetail;
    expect(peekAgy.summary.agent).toBe("antigravity");
    expect(peekAgy.messages.length).toBe(2);

    const piKey = "pi-jsonl:019b1111-1111-7111-8111-111111111111";
    const peekPi = (await (
      await fetch(`${server.url}/api/session?key=${encodeURIComponent(piKey)}`)
    ).json()) as SessionDetail;
    expect(peekPi.summary.agent).toBe("pi");
    expect(peekPi.messages.length).toBeGreaterThanOrEqual(3);
    expect(peekPi.diffs.length).toBe(1);

    // Export sessions
    const exportCx = await fetch(
      `${server.url}/api/session/export?key=${encodeURIComponent(codexKey)}`
    );
    expect(exportCx.status).toBe(200);
    expect(exportCx.headers.get("content-disposition")).toContain(
      "01a20000-0000-7000-8000-000000000001.json"
    );

    // Reject path-traversal session keys cleanly
    const badPeek = await fetch(
      `${server.url}/api/session?key=${encodeURIComponent(
        "codex-sqlite:../../etc/passwd"
      )}`
    );
    expect(badPeek.status).toBe(404);

    // Reject mutating POST without security token
    const forbidden = await fetch(`${server.url}/api/sessions/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keys: ["sqlite-v2:ses_2x_dec_rag_102"] }),
    });
    expect(forbidden.status).toBe(403);

    // Authorized OpenCode delete (using legacy header to confirm backward compatibility)
    const delRes = await fetch(`${server.url}/api/sessions/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenCode-Cleaner-Token": boot.token,
      },
      body: JSON.stringify({
        keys: ["sqlite-v2:ses_2x_dec_rag_102", "json-v1:ses_1x_json_logs_003"],
        createBackup: true,
        vacuumAfter: true,
        forceWhileRunning: true,
      }),
    });
    expect(delRes.status).toBe(200);
    const delBody = (await delRes.json()) as DeleteResult;
    expect(delBody.deletedKeys.length).toBe(2);
    expect(delBody.eventsRemoved).toBe(55);

    // Authorized Claude bloat pruning
    const pruneRes = await fetch(`${server.url}/api/sessions/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        keys: [claudeKey],
        mode: "prune_bloat",
        createBackup: true,
      }),
    });
    expect(pruneRes.status).toBe(200);
    const pruneBody = (await pruneRes.json()) as DeleteResult;
    expect(pruneBody.mode).toBe("prune_bloat");
    expect(pruneBody.claudeBytesFreed).toBeGreaterThan(0);

    // Authorized Codex delete (parent + child subagent + visualizations)
    const codexDelRes = await fetch(`${server.url}/api/sessions/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        keys: [codexKey],
        includeChildren: true,
        cleanVisualizations: true,
        createBackup: true,
        vacuumAfter: true,
        forceWhileRunning: true,
      }),
    });
    expect(codexDelRes.status).toBe(200);
    const codexDelBody = (await codexDelRes.json()) as DeleteResult;
    expect(codexDelBody.deletedBySource["codex-sqlite"]).toBe(2);
    expect(codexDelBody.codexBytesFreed).toBeGreaterThan(0);
    expect(codexDelBody.codexBackupPath).not.toBeNull();

    // Authorized Codex maintenance (purge diagnostic logs DB)
    const cxMaintRes = await fetch(`${server.url}/api/maintenance`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        action: "codex_purge_logs",
        forceWhileRunning: true,
      }),
    });
    expect(cxMaintRes.status).toBe(200);
    const cxMaintBody = (await cxMaintRes.json()) as MaintenanceResult;
    expect(cxMaintBody.itemsRemoved).toBe(50);

    const after = (await (
      await fetch(`${server.url}/api/scan`)
    ).json()) as ScanResponse;
    expect(after.agents.opencode.sessionCount).toBe(10);
    expect(after.agents["claude-code"].sessionCount).toBe(3);
    expect(after.agents.codex.sessionCount).toBe(3);
    expect(after.overview.backups.length).toBe(1);
    expect(after.claudeOverview.backups.length).toBe(1);
    expect(after.codexOverview.backups.length).toBe(1);

    // Authorized Codex backup delete
    const cxBackupName = after.codexOverview.backups[0].name;
    const cxBackupDelRes = await fetch(`${server.url}/api/backups/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({ names: [cxBackupName], agent: "codex" }),
    });
    expect(cxBackupDelRes.status).toBe(200);
    const cxBackupDelBody =
      (await cxBackupDelRes.json()) as DeleteBackupsResult;
    expect(cxBackupDelBody.deletedNames).toEqual([cxBackupName]);

    const afterBackupClean = (await (
      await fetch(`${server.url}/api/scan`)
    ).json()) as ScanResponse;
    expect(afterBackupClean.codexOverview.backups.length).toBe(0);
    expect(afterBackupClean.overview.backups.length).toBe(1);

    // Authorized DeepSeek Harness delete + maintenance + backup cleanup
    const dshDelRes = await fetch(`${server.url}/api/sessions/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        keys: [dshKey],
        includeChildren: true,
        createBackup: true,
        forceWhileRunning: true,
      }),
    });
    expect(dshDelRes.status).toBe(200);
    const dshDelBody = (await dshDelRes.json()) as DeleteResult;
    expect(dshDelBody.deletedBySource["dsh-jsonl"]).toBe(2);
    expect(dshDelBody.deepseekBackupPath).not.toBeNull();

    // Authorized Cursor delete (IDE + CLI) + maintenance + backup cleanup
    const curDelRes = await fetch(`${server.url}/api/sessions/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        keys: [cursorKey, "cursor-cli:c5555555-5555-4555-8555-555555555555"],
        createBackup: true,
        vacuumAfter: true,
        forceWhileRunning: true,
      }),
    });
    expect(curDelRes.status).toBe(200);
    const curDelBody = (await curDelRes.json()) as DeleteResult;
    expect(curDelBody.deletedBySource["cursor-vscdb"]).toBe(1);
    expect(curDelBody.deletedBySource["cursor-cli"]).toBe(1);
    expect(curDelBody.cursorBackupPath).not.toBeNull();

    const dshMaintRes = await fetch(`${server.url}/api/maintenance`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        action: "dsh_purge_old_generations",
        forceWhileRunning: true,
      }),
    });
    expect(dshMaintRes.status).toBe(200);
    const curMaintRes = await fetch(`${server.url}/api/maintenance`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        action: "cursor_purge_empty_drafts",
        forceWhileRunning: true,
      }),
    });
    expect(curMaintRes.status).toBe(200);

    // Authorized Antigravity delete (root + subagent) + orphan maintenance
    const agyDelRes = await fetch(`${server.url}/api/sessions/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        keys: [agyKey],
        includeChildren: true,
        createBackup: true,
        vacuumAfter: true,
        forceWhileRunning: true,
      }),
    });
    expect(agyDelRes.status).toBe(200);
    const agyDelBody = (await agyDelRes.json()) as DeleteResult;
    expect(agyDelBody.deletedBySource["antigravity-db"]).toBe(2);
    expect(agyDelBody.antigravityBackupPath).not.toBeNull();

    const agyMaintRes = await fetch(`${server.url}/api/maintenance`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        action: "agy_purge_orphaned_brain",
        createBackup: false,
        forceWhileRunning: true,
      }),
    });
    expect(agyMaintRes.status).toBe(200);

    // Authorized Pi delete + maintenance (empty dirs + debug log)
    const piDelRes = await fetch(`${server.url}/api/sessions/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        keys: [piKey],
        createBackup: true,
        forceWhileRunning: true,
      }),
    });
    expect(piDelRes.status).toBe(200);
    const piDelBody = (await piDelRes.json()) as DeleteResult;
    expect(piDelBody.deletedBySource["pi-jsonl"]).toBe(1);
    expect(piDelBody.piBackupPath).not.toBeNull();
    expect(piDelBody.piBytesFreed).toBeGreaterThan(0);

    const piEmptyMaintRes = await fetch(`${server.url}/api/maintenance`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        action: "pi_purge_empty_dirs",
      }),
    });
    expect(piEmptyMaintRes.status).toBe(200);

    const piLogMaintRes = await fetch(`${server.url}/api/maintenance`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        action: "pi_purge_debug_log",
      }),
    });
    expect(piLogMaintRes.status).toBe(200);

    const finalScan = (await (
      await fetch(`${server.url}/api/scan`)
    ).json()) as ScanResponse;
    expect(finalScan.agents["deepseek-harness"].sessionCount).toBe(1);
    expect(finalScan.agents.cursor.sessionCount).toBe(3); // 2 grok + 1 migrated IDE
    expect(finalScan.agents.antigravity.sessionCount).toBe(1);
    expect(finalScan.agents.pi.sessionCount).toBe(2);
    expect(finalScan.deepseekOverview.backups.length).toBe(1);
    expect(finalScan.cursorOverview.backups.length).toBe(2); // delete + empty-draft purge
    expect(finalScan.antigravityOverview.backups.length).toBe(1);
    expect(finalScan.antigravityOverview.orphanedBrainCount).toBe(0);
    expect(finalScan.piOverview.backups.length).toBe(1);
    expect(finalScan.piOverview.emptyProjectDirCount).toBe(0);
    expect(finalScan.piOverview.debugLogBytes).toBe(0);

    // Delete DeepSeek, Cursor & Antigravity backups via API
    const dshBDel = await fetch(`${server.url}/api/backups/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        names: [finalScan.deepseekOverview.backups[0].name],
        agent: "deepseek-harness",
      }),
    });
    expect(dshBDel.status).toBe(200);
    const curBDel = await fetch(`${server.url}/api/backups/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        names: finalScan.cursorOverview.backups.map((b) => b.name),
        agent: "cursor",
      }),
    });
    expect(curBDel.status).toBe(200);
    const agyBDel = await fetch(`${server.url}/api/backups/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        names: finalScan.antigravityOverview.backups.map((b) => b.name),
        agent: "antigravity",
      }),
    });
    expect(agyBDel.status).toBe(200);
    const piBDel = await fetch(`${server.url}/api/backups/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        names: finalScan.piOverview.backups.map((b) => b.name),
        agent: "pi",
      }),
    });
    expect(piBDel.status).toBe(200);

    const afterAllBackups = (await (
      await fetch(`${server.url}/api/scan`)
    ).json()) as ScanResponse;
    expect(afterAllBackups.deepseekOverview.backups.length).toBe(0);
    expect(afterAllBackups.cursorOverview.backups.length).toBe(0);
    expect(afterAllBackups.antigravityOverview.backups.length).toBe(0);
    expect(afterAllBackups.piOverview.backups.length).toBe(0);
  });

  it("validates storage paths live and restores safety backups across SQLite and JSONL agents", async () => {
    const { server, opencodeDir, piDir, antigravityDir } = await setupServer();

    const boot = (await (
      await fetch(`${server.url}/api/bootstrap`)
    ).json()) as { token: string };

    // 1. Live path validation (existing, missing, and Pi parent dir normalization)
    const piParent = fs.mkdtempSync(path.join(os.tmpdir(), "ac-pi-parent-"));
    cleanups.push(() => fs.rmSync(piParent, { recursive: true, force: true }));
    fs.mkdirSync(path.join(piParent, "agent"), { recursive: true });
    const missingDir = path.join(piParent, "does-not-exist");

    const checkRes = await fetch(
      `${server.url}/api/paths/check?opencodeDir=${encodeURIComponent(
        opencodeDir
      )}&claudeDir=${encodeURIComponent(
        missingDir
      )}&piDir=${encodeURIComponent(piParent)}`
    );
    expect(checkRes.status).toBe(200);
    const checks = (await checkRes.json()) as PathsCheckResponse;
    expect(checks.opencodeDir.exists).toBe(true);
    expect(checks.opencodeDir.isDirectory).toBe(true);
    expect(checks.opencodeDir.readable).toBe(true);
    expect(checks.claudeDir.exists).toBe(false);
    expect(checks.piDir.exists).toBe(true);
    expect(checks.piDir.resolvedPath).toBe(path.join(piParent, "agent"));

    // 2. Delete sessions with backups across OpenCode (SQLite + JSON), Pi (JSONL), and Antigravity (DB + folders)
    const delRes = await fetch(`${server.url}/api/sessions/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        keys: [
          "sqlite-v2:ses_2x_dec_rag_102",
          "json-v1:ses_1x_json_logs_003",
          "pi-jsonl:019b1111-1111-7111-8111-111111111111",
          "antigravity-db:e1111111-1111-4111-8111-111111111111",
        ],
        includeChildren: true,
        createBackup: true,
        vacuumAfter: true,
        forceWhileRunning: true,
      }),
    });
    expect(delRes.status).toBe(200);

    const midScan = (await (
      await fetch(`${server.url}/api/scan`)
    ).json()) as ScanResponse;
    expect(midScan.agents.opencode.sessionCount).toBe(10);
    expect(midScan.agents.pi.sessionCount).toBe(2);
    expect(midScan.agents.antigravity.sessionCount).toBe(1);
    expect(midScan.overview.backups.length).toBe(1);
    expect(midScan.piOverview.backups.length).toBe(1);
    expect(midScan.antigravityOverview.backups.length).toBe(1);

    // 3. Enforce CSRF + reject path traversal on restore endpoint
    const unauthRestore = await fetch(`${server.url}/api/backups/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: midScan.piOverview.backups[0].name,
        agent: "pi",
      }),
    });
    expect(unauthRestore.status).toBe(403);

    const badRestore = await fetch(`${server.url}/api/backups/restore`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        name: "../../etc",
        agent: "pi",
        forceWhileRunning: true,
      }),
    });
    expect(badRestore.status).toBeGreaterThanOrEqual(400);

    // 4. Restore Pi, OpenCode, and Antigravity backups
    const piRestoreRes = await fetch(`${server.url}/api/backups/restore`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        name: midScan.piOverview.backups[0].name,
        agent: "pi",
        forceWhileRunning: true,
      }),
    });
    expect(piRestoreRes.status).toBe(200);
    const piRestore = (await piRestoreRes.json()) as RestoreBackupResult;
    expect(piRestore.filesRestored).toBeGreaterThan(0);

    const ocRestoreRes = await fetch(`${server.url}/api/backups/restore`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        name: midScan.overview.backups[0].name,
        agent: "opencode",
        forceWhileRunning: true,
      }),
    });
    expect(ocRestoreRes.status).toBe(200);
    const ocRestore = (await ocRestoreRes.json()) as RestoreBackupResult;
    expect(ocRestore.filesRestored).toBeGreaterThan(0);

    const agyRestoreRes = await fetch(`${server.url}/api/backups/restore`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TrajPrune-Token": boot.token,
      },
      body: JSON.stringify({
        name: midScan.antigravityOverview.backups[0].name,
        agent: "antigravity",
        forceWhileRunning: true,
      }),
    });
    expect(agyRestoreRes.status).toBe(200);
    const agyRestore = (await agyRestoreRes.json()) as RestoreBackupResult;
    expect(agyRestore.filesRestored).toBeGreaterThan(0);

    // 5. Verify all deleted sessions reappeared and backup snapshots stayed preserved
    const restoredScan = (await (
      await fetch(`${server.url}/api/scan`)
    ).json()) as ScanResponse;
    expect(restoredScan.agents.opencode.sessionCount).toBe(12);
    expect(restoredScan.agents.pi.sessionCount).toBe(3);
    expect(restoredScan.agents.antigravity.sessionCount).toBe(3);
    expect(restoredScan.overview.backups.length).toBe(1);
    expect(restoredScan.piOverview.backups.length).toBe(1);
    expect(restoredScan.antigravityOverview.backups.length).toBe(1);
    expect(
      fs.existsSync(path.join(piDir, ".trajprune-backups", piRestore.restoredName))
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(antigravityDir, ".trajprune-backups", agyRestore.restoredName)
      )
    ).toBe(true);
  });
});
