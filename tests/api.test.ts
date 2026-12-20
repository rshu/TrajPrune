import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createClaudeDemoFixture,
  createCodexDemoFixture,
  createDemoFixture,
} from "../src/server/fixtures.js";
import { startServer, type RunningServer } from "../src/server/index.js";
import type {
  DeleteBackupsResult,
  DeleteResult,
  MaintenanceResult,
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
}> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ac-api-"));
  const opencodeDir = path.join(root, "opencode");
  const claudeDir = path.join(root, "claude");
  const codexDir = path.join(root, "codex");
  const fixedNow = new Date("2026-12-18T12:00:00Z").getTime();
  await createDemoFixture(opencodeDir, fixedNow);
  await createClaudeDemoFixture(claudeDir, fixedNow);
  await createCodexDemoFixture(codexDir, fixedNow);
  const server = await startServer({
    dataDir: opencodeDir,
    claudeDir,
    codexDir,
    initialProject: "/Users/dev/projects/acme-web/",
    port: 0,
    demoMode: true,
  });
  cleanups.push(async () => {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { server, opencodeDir, claudeDir, codexDir };
}

describe("Local HTTP API (OpenCode + Claude Code + Codex)", () => {
  it("scans, peeks, exports, enforces CSRF token, prunes bloat, and cleans sessions & backups across all 3 agents", async () => {
    const { server, claudeDir, codexDir } = await setupServer();

    const boot = (await (
      await fetch(`${server.url}/api/bootstrap`)
    ).json()) as {
      token: string;
      demoMode: boolean;
      opencodeDir: string;
      claudeDir: string;
      codexDir: string;
      initialProject: string | null;
    };
    expect(boot.token).toBe(server.token);
    expect(boot.demoMode).toBe(true);
    expect(boot.claudeDir).toBe(claudeDir);
    expect(boot.codexDir).toBe(codexDir);
    expect(boot.initialProject).toBe("/Users/dev/projects/acme-web");

    const scan = (await (
      await fetch(`${server.url}/api/scan`)
    ).json()) as ScanResponse;
    expect(scan.agents.opencode.sessionCount).toBe(12);
    expect(scan.agents["claude-code"].sessionCount).toBe(3);
    expect(scan.agents.codex.sessionCount).toBe(5);
    expect(scan.sessions.length).toBe(20);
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
  });
});
