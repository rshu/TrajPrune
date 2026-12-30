import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDemoFixture } from "../src/server/fixtures.js";
import {
  deleteSessions,
  peekSession,
  restoreAgentBackup,
  runMaintenance,
  scanWorkspace,
} from "../src/server/scanner.js";
import { BACKUPS_DIR_NAME, deleteBackups } from "../src/server/safety.js";
import { openSqlite } from "../src/server/sqlite-driver.js";
import { parseSessionKey } from "../src/shared/types.js";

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

  it("handles real OpenCode 2.x schema (session_part without id, event.created, event_sequence, global/project aggregates)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "occ-real2x-"));
    tempDirs.push(dir);
    const dbPath = path.join(dir, "opencode.db");
    const db = await openSqlite(dbPath, { readonly: false, create: true });

    try {
      db.exec(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE project (id TEXT PRIMARY KEY, worktree TEXT NOT NULL);
        CREATE TABLE session_v2 (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          slug TEXT NOT NULL,
          directory TEXT NOT NULL,
          title TEXT,
          version TEXT NOT NULL,
          time_created INTEGER NOT NULL,
          time_updated INTEGER NOT NULL
        );
        CREATE TABLE session_message (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          type TEXT NOT NULL,
          seq INTEGER NOT NULL,
          time_created INTEGER NOT NULL,
          time_updated INTEGER NOT NULL,
          data TEXT NOT NULL,
          FOREIGN KEY (session_id) REFERENCES session_v2(id) ON DELETE CASCADE
        );
        CREATE TABLE session_part (
          message_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          ordinal INTEGER NOT NULL,
          type TEXT NOT NULL,
          call_id TEXT,
          time_created INTEGER NOT NULL,
          time_updated INTEGER NOT NULL,
          data TEXT NOT NULL,
          PRIMARY KEY (message_id, ordinal),
          FOREIGN KEY (message_id) REFERENCES session_message(id) ON DELETE CASCADE,
          FOREIGN KEY (session_id) REFERENCES session_v2(id) ON DELETE CASCADE
        );
        CREATE TABLE event_sequence (
          aggregate_id TEXT PRIMARY KEY,
          seq INTEGER NOT NULL,
          owner_id TEXT
        );
        CREATE TABLE event (
          id TEXT PRIMARY KEY,
          aggregate_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          type TEXT NOT NULL,
          data TEXT NOT NULL,
          created INTEGER DEFAULT 0 NOT NULL,
          FOREIGN KEY (aggregate_id) REFERENCES event_sequence(aggregate_id) ON DELETE CASCADE
        );
      `);

      const now = Date.now();
      db.run(`INSERT INTO project VALUES ('proj_hash_1', '/tmp/proj')`);
      db.run(
        `INSERT INTO session_v2 VALUES ('ses_real_1', 'proj_hash_1', 'slug-1', '/tmp/proj', 'Real 2.x Session', '2.2.5', ?, ?)`,
        now - 1000,
        now
      );
      db.run(
        `INSERT INTO session_message VALUES ('msg_1', 'ses_real_1', 'assistant', 1, ?, ?, ?)`,
        now - 500,
        now - 500,
        JSON.stringify({ model: { id: "demo-model", providerID: "demo" } })
      );
      db.run(
        `INSERT INTO session_part VALUES ('msg_1', 'ses_real_1', 0, 'text', NULL, ?, ?, ?)`,
        now - 400,
        now - 400,
        JSON.stringify({ type: "text", text: "Ordinal zero part" })
      );
      db.run(
        `INSERT INTO session_part VALUES ('msg_1', 'ses_real_1', 1, 'text', NULL, ?, ?, ?)`,
        now - 300,
        now - 300,
        JSON.stringify({ type: "text", text: "Ordinal one part" })
      );

      // Session event + global event + project event + orphaned session event
      db.run(`INSERT INTO event_sequence VALUES ('ses_real_1', 1, NULL)`);
      db.run(`INSERT INTO event_sequence VALUES ('global', 4, NULL)`);
      db.run(`INSERT INTO event_sequence VALUES ('proj_hash_1', 2, NULL)`);
      db.run(`INSERT INTO event_sequence VALUES ('ses_deleted_orphan', 5, NULL)`);

      db.run(
        `INSERT INTO event VALUES ('ev_1', 'ses_real_1', 1, 'session.updated', '{"ok":true}', ?)`,
        now
      );
      db.run(
        `INSERT INTO event VALUES ('ev_g', 'global', 1, 'global.boot', '{"ok":true}', ?)`,
        now
      );
      db.run(
        `INSERT INTO event VALUES ('ev_p', 'proj_hash_1', 1, 'project.init', '{"ok":true}', ?)`,
        now
      );
      db.run(
        `INSERT INTO event VALUES ('ev_o', 'ses_deleted_orphan', 1, 'message.part.updated', '{"big":"payload"}', ?)`,
        now
      );
    } finally {
      db.close();
    }

    const scan = await scanWorkspace(dir);
    expect(scan.sessions.length).toBe(1);
    // Only ses_deleted_orphan should be flagged as orphaned (NOT global or proj_hash_1)
    expect(scan.overview.orphanedEvents.count).toBe(1);
    expect(scan.overview.orphanedEvents.aggregateCount).toBe(1);

    // Peek should succeed without "no such column: id" and preserve ordinal order
    const detail = await peekSession(dir, "sqlite-v2:ses_real_1");
    expect(detail).not.toBeNull();
    expect(detail!.messages[0].parts.map((p) => p.text)).toEqual([
      "Ordinal zero part",
      "Ordinal one part",
    ]);
    expect(detail!.sampleEvents[0].timeCreated).not.toBeNull();

    // Purge orphans should leave global & project events untouched
    const purgeRes = await runMaintenance(dir, {
      action: "purge_orphaned_events",
      createBackup: false,
      forceWhileRunning: true,
    });
    expect(purgeRes.itemsRemoved).toBe(1);

    // Delete session should remove both event and event_sequence for ses_real_1
    const delRes = await deleteSessions(dir, {
      keys: ["sqlite-v2:ses_real_1"],
      createBackup: false,
      vacuumAfter: false,
      forceWhileRunning: true,
    });
    expect(delRes.deletedBySource["sqlite-v2"]).toBe(1);
    expect(delRes.eventsRemoved).toBe(1);

    const checkDb = await openSqlite(dbPath, { readonly: true });
    try {
      const remainingAggs = checkDb
        .all<{ aggregate_id: string }>(
          `SELECT aggregate_id FROM event_sequence ORDER BY aggregate_id`
        )
        .map((r) => r.aggregate_id);
      expect(remainingAggs).toEqual(["global", "proj_hash_1"]);
      const remainingEvs = checkDb
        .all<{ id: string }>(`SELECT id FROM event ORDER BY id`)
        .map((r) => r.id);
      expect(remainingEvs).toEqual(["ev_g", "ev_p"]);
    } finally {
      checkDb.close();
    }
  });

  it("selectively cleans backups and blocks path traversal attempts", async () => {
    const dir = await makeTempFixture();

    // Create two backups via session deletion + maintenance
    const del1 = await deleteSessions(dir, {
      keys: ["json-v1:ses_1x_json_logs_003"],
      createBackup: true,
      vacuumAfter: false,
      forceWhileRunning: true,
    });
    const maint1 = await runMaintenance(dir, {
      action: "purge_orphaned_events",
      createBackup: true,
      forceWhileRunning: true,
    });

    expect(del1.backupPath).not.toBeNull();
    expect(maint1.backupPath).not.toBeNull();

    const scanBefore = await scanWorkspace(dir);
    expect(scanBefore.overview.backups.length).toBe(2);
    const [firstBackup, secondBackup] = scanBefore.overview.backups;

    // Delete only the second backup + attempt unsafe path traversal names
    const cleanRes = deleteBackups(dir, [
      secondBackup.name,
      "../opencode.db",
      "nested/path",
      "..",
    ]);
    expect(cleanRes.deletedNames).toEqual([secondBackup.name]);
    expect(cleanRes.bytesFreed).toBeGreaterThan(0);
    expect(cleanRes.warnings.length).toBe(3);

    // opencode.db and firstBackup are completely intact
    expect(fs.existsSync(path.join(dir, "opencode.db"))).toBe(true);
    expect(fs.existsSync(firstBackup.path)).toBe(true);
    expect(fs.existsSync(secondBackup.path)).toBe(false);

    // Delete the remaining backup -> backups root folder is removed cleanly
    const cleanRes2 = deleteBackups(dir, [firstBackup.name]);
    expect(cleanRes2.deletedNames).toEqual([firstBackup.name]);
    expect(fs.existsSync(path.join(dir, BACKUPS_DIR_NAME))).toBe(false);
  });

  it("blocks path-traversal session keys and avoids creating empty backup dirs when nothing matches", async () => {
    const dir = await makeTempFixture();

    expect(parseSessionKey("json-v1:../../etc/passwd")).toBeNull();
    expect(parseSessionKey("sqlite-v2:bad\\id")).toBeNull();

    // Deleting a non-existent session with createBackup: true should NOT leave an empty backup folder
    const res = await deleteSessions(dir, {
      keys: ["json-v1:ses_does_not_exist_999"],
      createBackup: true,
      vacuumAfter: false,
      forceWhileRunning: true,
    });
    expect(res.deletedKeys).toEqual([]);
    expect(res.backupPath).toBeNull();
    expect(fs.existsSync(path.join(dir, BACKUPS_DIR_NAME))).toBe(false);
  });

  it("scans, peeks, deletes, and restores OpenCode channel DBs (opencode-local.db) and inherits project.time_archived", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "occ-channel-test-"));
    tempDirs.push(dir);

    // 1. Primary opencode.db has an archived project + a session_v2 whose own time_archived is NULL
    const mainDbPath = path.join(dir, "opencode.db");
    const mainDb = await openSqlite(mainDbPath, { readonly: false, create: true });
    try {
      mainDb.exec(`
        CREATE TABLE project (
          id TEXT PRIMARY KEY,
          worktree TEXT,
          time_archived INTEGER
        );
        CREATE TABLE session_v2 (
          id TEXT PRIMARY KEY,
          project_id TEXT,
          title TEXT,
          time_created INTEGER,
          time_updated INTEGER,
          time_archived INTEGER
        );
      `);
      mainDb.run(
        `INSERT INTO project VALUES ('proj_arch', '/Users/dev/archived-repo', 1790000000000)`
      );
      mainDb.run(
        `INSERT INTO session_v2 VALUES ('ses_v2_proj_arch', 'proj_arch', 'Under archived project', 1789000000000, 1789500000000, NULL)`
      );
    } finally {
      mainDb.close();
    }

    // 2. Channel DB opencode-local.db holds sqlite-v1 sessions
    const localDbPath = path.join(dir, "opencode-local.db");
    const localDb = await openSqlite(localDbPath, { readonly: false, create: true });
    try {
      localDb.exec(`
        CREATE TABLE project (id TEXT PRIMARY KEY, worktree TEXT, time_archived INTEGER);
        CREATE TABLE session (
          id TEXT PRIMARY KEY,
          project_id TEXT,
          directory TEXT,
          title TEXT,
          time_created INTEGER,
          time_updated INTEGER,
          time_archived INTEGER
        );
        CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);
      `);
      localDb.run(
        `INSERT INTO project VALUES ('proj_local', '/Users/dev/local-repo', NULL)`
      );
      localDb.run(
        `INSERT INTO session VALUES ('ses_local_01', 'proj_local', '/Users/dev/local-repo', 'Local channel session', 1788000000000, 1788500000000, NULL)`
      );
      localDb.run(
        `INSERT INTO message VALUES ('msg_1', 'ses_local_01', 1788000001000, ?)`,
        JSON.stringify({ role: "user", text: "Hello from opencode-local.db" })
      );
    } finally {
      localDb.close();
    }

    const scan = await scanWorkspace(dir);
    expect(scan.sessions.length).toBe(2);

    const v2Sess = scan.sessions.find((s) => s.id === "ses_v2_proj_arch")!;
    expect(v2Sess.timeArchived).toBe(1790000000000);

    const localSess = scan.sessions.find((s) => s.id === "ses_local_01")!;
    expect(localSess.source).toBe("sqlite-v1");
    expect(localSess.timeArchived).toBeNull();

    // Peek both sessions (including inherited project archive + channel DB path)
    const v2Peek = await peekSession(dir, "sqlite-v2:ses_v2_proj_arch");
    expect(v2Peek?.summary.timeArchived).toBe(1790000000000);

    const localPeek = await peekSession(dir, "sqlite-v1:ses_local_01");
    expect(localPeek?.summary.id).toBe("ses_local_01");
    expect(localPeek?.storagePaths.some((p) => p.includes("opencode-local.db"))).toBe(true);

    // Delete session from opencode-local.db with backup, then restore backup
    const del = await deleteSessions(dir, {
      keys: ["sqlite-v1:ses_local_01"],
      createBackup: true,
      vacuumAfter: false,
      forceWhileRunning: true,
    });
    expect(del.deletedBySource["sqlite-v1"]).toBe(1);
    expect(del.backupPath).not.toBeNull();
    expect(fs.existsSync(path.join(del.backupPath!, "opencode-local.db"))).toBe(true);

    const afterDel = await scanWorkspace(dir);
    expect(afterDel.sessions.length).toBe(1);

    const backupName = path.basename(del.backupPath!);
    const restored = await restoreAgentBackup(dir, {
      agent: "opencode",
      name: backupName,
      forceWhileRunning: true,
    });
    expect(restored.filesRestored).toBe(1);

    const afterRestore = await scanWorkspace(dir);
    expect(afterRestore.sessions.length).toBe(2);
    expect(afterRestore.sessions.some((s) => s.id === "ses_local_01")).toBe(true);
  });
});
