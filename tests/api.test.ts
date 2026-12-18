import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDemoFixture } from "../src/server/fixtures.js";
import { startServer, type RunningServer } from "../src/server/index.js";
import type {
  DeleteBackupsResult,
  DeleteResult,
  ScanResponse,
  SessionDetail,
} from "../src/shared/types.js";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

async function setupServer(): Promise<{ server: RunningServer; dir: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "occ-api-"));
  await createDemoFixture(dir, new Date("2026-12-18T12:00:00Z").getTime());
  const server = await startServer({ dataDir: dir, port: 0, demoMode: true });
  cleanups.push(async () => {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { server, dir };
}

describe("Local HTTP API", () => {
  it("scans, peeks, exports, enforces CSRF token, and deletes sessions", async () => {
    const { server } = await setupServer();

    const boot = (await (
      await fetch(`${server.url}/api/bootstrap`)
    ).json()) as { token: string; demoMode: boolean };
    expect(boot.token).toBe(server.token);
    expect(boot.demoMode).toBe(true);

    const scan = (await (
      await fetch(`${server.url}/api/scan`)
    ).json()) as ScanResponse;
    expect(scan.sessions.length).toBe(12);

    const peek = (await (
      await fetch(
        `${server.url}/api/session?key=${encodeURIComponent("sqlite-v2:ses_2x_dec_rag_102")}`
      )
    ).json()) as SessionDetail;
    expect(peek.summary.id).toBe("ses_2x_dec_rag_102");
    expect(peek.messages.length).toBe(2);

    const exportRes = await fetch(
      `${server.url}/api/session/export?key=${encodeURIComponent("json-v1:ses_1x_json_legacy_001")}`
    );
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get("content-disposition")).toContain(
      "ses_1x_json_legacy_001.json"
    );

    // Reject mutating POST without security token
    const forbidden = await fetch(`${server.url}/api/sessions/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keys: ["sqlite-v2:ses_2x_dec_rag_102"] }),
    });
    expect(forbidden.status).toBe(403);

    // Authorized delete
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
    expect(delBody.filesRemoved).toBeGreaterThan(0);

    const after = (await (
      await fetch(`${server.url}/api/scan`)
    ).json()) as ScanResponse;
    expect(after.sessions.length).toBe(10);
    expect(after.overview.backups.length).toBe(1);

    // Reject backup delete without CSRF token
    const backupName = after.overview.backups[0].name;
    const backupForbidden = await fetch(`${server.url}/api/backups/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ names: [backupName] }),
    });
    expect(backupForbidden.status).toBe(403);

    // Authorized backup delete
    const backupDelRes = await fetch(`${server.url}/api/backups/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenCode-Cleaner-Token": boot.token,
      },
      body: JSON.stringify({ names: [backupName] }),
    });
    expect(backupDelRes.status).toBe(200);
    const backupDelBody = (await backupDelRes.json()) as DeleteBackupsResult;
    expect(backupDelBody.deletedNames).toEqual([backupName]);
    expect(backupDelBody.bytesFreed).toBeGreaterThan(0);

    const afterBackupClean = (await (
      await fetch(`${server.url}/api/scan`)
    ).json()) as ScanResponse;
    expect(afterBackupClean.overview.backups.length).toBe(0);
  });
});
