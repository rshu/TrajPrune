import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDemoFixture } from "../src/server/fixtures.js";
import {
  deleteSessions,
  peekSession,
  runMaintenance,
  scanWorkspace,
} from "../src/server/scanner.js";
import { openSqlite } from "../src/server/sqlite-driver.js";

const tempDirs: string[] = [];

async function makeTempFixture(): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "occ-test-"));
  tempDirs.push(dir);
  await createDemoFixture(dir, new Date("2026-12-18T12:00:00Z").getTime());
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Multi-generation OpenCode storage adapters", () => {
  it("scans Early 1.x JSON, Later 1.x SQLite v1, and 2.x SQLite v2 together", async () => {
    const dir = await makeTempFixture();
    const scan = await scanWorkspace(dir);

    expect(scan.overview.sources["json-v1"].available).toBe(true);
    expect(scan.overview.sources["json-v1"].sessionCount).toBe(3);

    expect(scan.overview.sources["sqlite-v1"].available).toBe(true);
    expect(scan.overview.sources["sqlite-v1"].sessionCount).toBe(4);

    expect(scan.overview.sources["sqlite-v2"].available).toBe(true);
    expect(scan.overview.sources["sqlite-v2"].sessionCount).toBe(5);

    // Cross-generation duplicate detection
    const jsonDup = scan.sessions.find(
      (s) => s.key === "json-v1:ses_migrated_stripe_002"
    );
    const v1Dup = scan.sessions.find(
      (s) => s.key === "sqlite-v1:ses_migrated_stripe_002"
    );
    const v2Dup = scan.sessions.find(
      (s) => s.key === "sqlite-v2:ses_migrated_stripe_002"
    );

    expect(jsonDup?.isMigratedLegacy).toBe(true);
    expect(v1Dup?.isMigratedLegacy).toBe(true);
    expect(v2Dup?.isMigratedLegacy).toBe(false);
    expect(v2Dup?.duplicateInSources).toEqual(
      expect.arrayContaining(["json-v1", "sqlite-v1"])
    );
    expect(scan.overview.migratedLegacyCount).toBe(2);

    // Parent / subagent linking
    const v2Parent = scan.sessions.find(
      (s) => s.key === "sqlite-v2:ses_2x_recent_auth_101"
    );
    expect(v2Parent?.childKeys).toEqual([
      "sqlite-v2:ses_2x_recent_auth_101_sub",
    ]);
    expect(v2Parent?.eventCount).toBe(180);
    expect(v2Parent!.bytes.events).toBeGreaterThan(50_000);

    // Orphaned events detection
    expect(scan.overview.orphanedEvents.count).toBe(120);
    expect(scan.overview.orphanedEvents.aggregateCount).toBe(2);
  });

  it("peeks transcripts, parts, diffs, and event logs across all 3 backends", async () => {
    const dir = await makeTempFixture();

    const jsonDetail = await peekSession(
      dir,
      "json-v1:ses_1x_json_legacy_001"
    );
    expect(jsonDetail).not.toBeNull();
    expect(jsonDetail!.messages.length).toBe(2);
    expect(jsonDetail!.messages[1].parts.map((p) => p.type)).toEqual([
      "reasoning",
      "tool",
      "text",
    ]);
    expect(jsonDetail!.diffs.length).toBe(1);
    expect(jsonDetail!.diffs[0].file).toBe("src/app/layout.tsx");

    const v1Detail = await peekSession(dir, "sqlite-v1:ses_1x_sql_eval_010");
    expect(v1Detail).not.toBeNull();
    expect(v1Detail!.messages.length).toBe(2);
    expect(v1Detail!.messages[1].parts.some((p) => p.type === "reasoning")).toBe(
      true
    );

    const v2Detail = await peekSession(
      dir,
      "sqlite-v2:ses_2x_recent_auth_101"
    );
    expect(v2Detail).not.toBeNull();
    expect(v2Detail!.messages.length).toBe(2);
    expect(v2Detail!.messages[1].parts.map((p) => p.type)).toEqual([
      "reasoning",
      "tool",
      "text",
    ]);
    expect(v2Detail!.eventBreakdown.length).toBeGreaterThan(0);
    expect(v2Detail!.sampleEvents.length).toBe(25);
    expect(v2Detail!.diffs.length).toBe(2);
  });

  it("selectively deletes legacy duplicates without touching 2.x copies and backs up files", async () => {
    const dir = await makeTempFixture();

    const res = await deleteSessions(dir, {
      keys: [
        "json-v1:ses_migrated_stripe_002",
        "sqlite-v1:ses_migrated_stripe_002",
      ],
      createBackup: true,
      vacuumAfter: true,
      forceWhileRunning: true,
    });

    expect(res.deletedBySource["json-v1"]).toBe(1);
    expect(res.deletedBySource["sqlite-v1"]).toBe(1);
    expect(res.deletedBySource["sqlite-v2"]).toBe(0);
    expect(res.backupPath).not.toBeNull();
    expect(fs.existsSync(path.join(res.backupPath!, "opencode.db"))).toBe(true);
    expect(res.vacuumRan).toBe(true);

    // JSON files for migrated session are gone
    expect(
      fs.existsSync(
        path.join(
          dir,
          "storage/session/proj_rustapi_02/ses_migrated_stripe_002.json"
        )
      )
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(dir, "storage/session_diff/ses_migrated_stripe_002.json")
      )
    ).toBe(false);

    // 2.x copy is completely untouched!
    const after = await scanWorkspace(dir);
    expect(
      after.sessions.some((s) => s.key === "sqlite-v2:ses_migrated_stripe_002")
    ).toBe(true);
    expect(after.overview.migratedLegacyCount).toBe(0);
  });

  it("deletes 2.x parent + child subagent sessions along with all event rows", async () => {
    const dir = await makeTempFixture();

    const res = await deleteSessions(dir, {
      keys: ["sqlite-v2:ses_2x_recent_auth_101"],
      includeChildren: true,
      createBackup: true,
      vacuumAfter: true,
      forceWhileRunning: true,
    });

    expect(res.deletedKeys).toEqual(
      expect.arrayContaining([
        "sqlite-v2:ses_2x_recent_auth_101",
        "sqlite-v2:ses_2x_recent_auth_101_sub",
      ])
    );
    expect(res.eventsRemoved).toBe(180);
    expect(res.dbBytesAfter).toBeLessThan(res.dbBytesBefore);

    // Confirm zero lingering events for deleted session in SQLite
    const db = await openSqlite(path.join(dir, "opencode.db"), {
      readonly: true,
    });
    try {
      const cnt = db.get<{ c: number }>(
        `SELECT COUNT(*) AS c FROM event WHERE aggregate_id = 'ses_2x_recent_auth_101'`
      );
      expect(cnt?.c).toBe(0);
    } finally {
      db.close();
    }
  });

  it("runs maintenance actions: purge orphaned events, clear logs, and remove legacy storage/", async () => {
    const dir = await makeTempFixture();

    const orphanRes = await runMaintenance(dir, {
      action: "purge_orphaned_events",
      createBackup: true,
      forceWhileRunning: true,
    });
    expect(orphanRes.itemsRemoved).toBe(120);

    const logRes = await runMaintenance(dir, { action: "purge_logs" });
    expect(logRes.itemsRemoved).toBe(2);
    expect(logRes.bytesFreed).toBeGreaterThan(0);

    const jsonDirRes = await runMaintenance(dir, {
      action: "purge_legacy_json_dir",
      createBackup: true,
    });
    expect(jsonDirRes.bytesFreed).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(dir, "storage"))).toBe(false);

    const after = await scanWorkspace(dir);
    expect(after.overview.orphanedEvents.count).toBe(0);
    expect(after.overview.logDirBytes).toBe(0);
    expect(after.overview.jsonStorageExists).toBe(false);
    // Active 2.x events remain intact!
    expect(after.overview.sources["sqlite-v2"].sessionCount).toBe(5);
  });
});
