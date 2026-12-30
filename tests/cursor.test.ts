import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  deleteCursorSessions,
  peekCursorSession,
  runCursorMaintenance,
  scanCursor,
  type CursorDirs,
} from "../src/server/adapters/cursor.js";
import { createCursorDemoFixture } from "../src/server/fixtures.js";
import { openSqlite } from "../src/server/sqlite-driver.js";

const tmpDirs: string[] = [];

function makeTempDirs(): CursorDirs {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "trajprune-cursor-"));
  tmpDirs.push(root);
  return {
    cursorDir: path.join(root, "cursor-home"),
    cursorAppDir: path.join(root, "cursor-app"),
    grokDir: path.join(root, "grok-home"),
  };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Cursor / Grok Build adapter (Grok Build + Cursor IDE + Cursor CLI)", () => {
  it("scans all 3 backends, detects migrated Grok duplicates, excludes empty-state-draft, and links subagents", async () => {
    const dirs = makeTempDirs();
    const fixedNow = new Date("2026-12-18T12:00:00Z").getTime();
    await createCursorDemoFixture(
      dirs.cursorDir,
      dirs.cursorAppDir,
      dirs.grokDir,
      fixedNow
    );

    const { overview, sessions } = await scanCursor(dirs);
    expect(overview.exists).toBe(true);
    expect(overview.grokExists).toBe(true);
    expect(overview.vscdbExists).toBe(true);
    expect(overview.cliExists).toBe(true);
    expect(overview.grokSessionCount).toBe(2);
    expect(overview.vscdbSessionCount).toBe(3); // excludes empty-state-draft!
    expect(overview.cliSessionCount).toBe(1);
    expect(overview.sessionCount).toBe(6);
    expect(overview.migratedDuplicateCount).toBe(1);
    expect(overview.emptyDraftCount).toBe(1);
    expect(overview.orphanedTranscriptCount).toBe(1);
    expect(overview.subagentCount).toBe(1);
    expect(overview.archivedCount).toBe(1);

    // Ensure sentinel empty-state-draft is NEVER exposed
    expect(sessions.some((s) => s.id === "empty-state-draft")).toBe(false);

    const sharedId = "a1111111-1111-4111-8111-111111111111";
    const grokCopy = sessions.find(
      (s) => s.source === "cursor-grok" && s.id === sharedId
    )!;
    const vscdbCopy = sessions.find(
      (s) => s.source === "cursor-vscdb" && s.id === sharedId
    )!;
    expect(grokCopy.duplicateInSources).toContain("cursor-vscdb");
    expect(grokCopy.isMigratedLegacy).toBe(false);
    expect(grokCopy.childKeys).toEqual([
      "cursor-grok:a2222222-2222-4222-8222-222222222222",
    ]);

    expect(vscdbCopy.duplicateInSources).toContain("cursor-grok");
    expect(vscdbCopy.isMigratedLegacy).toBe(true);

    const cliChat = sessions.find((s) => s.source === "cursor-cli")!;
    expect(cliChat.title).toContain("OpenAPI TypeScript SDK");
    expect(cliChat.directory).toBe("/Users/dev/projects/acme-web");
  });

  it("peeks Grok Build, Cursor IDE state.vscdb, and Cursor CLI store.db transcripts cleanly", async () => {
    const dirs = makeTempDirs();
    await createCursorDemoFixture(dirs.cursorDir, dirs.cursorAppDir, dirs.grokDir);

    const sharedId = "a1111111-1111-4111-8111-111111111111";
    const vscdbOnlyId = "b3333333-3333-4333-8333-333333333333";
    const cliChatId = "c5555555-5555-4555-8555-555555555555";

    const pGrok = await peekCursorSession(dirs, "cursor-grok", sharedId);
    expect(pGrok).not.toBeNull();
    expect(pGrok!.messages.length).toBe(2);
    expect(pGrok!.sampleEvents.length).toBeGreaterThanOrEqual(2);

    const pIde = await peekCursorSession(dirs, "cursor-vscdb", vscdbOnlyId);
    expect(pIde).not.toBeNull();
    expect(pIde!.messages.length).toBe(2);
    const toolPart = pIde!.messages[1].parts.find((p) => p.type === "tool");
    expect(toolPart?.toolName).toBe("run_terminal_cmd");
    expect(toolPart?.toolOutput).toContain("8 passed");

    const pCli = await peekCursorSession(dirs, "cursor-cli", cliChatId);
    expect(pCli).not.toBeNull();
    expect(pCli!.messages.length).toBe(2);

    // Reject path traversal
    expect(await peekCursorSession(dirs, "cursor-grok", "../../etc/passwd")).toBeNull();
  });

  it("preserves shared companion transcripts when deleting only the migrated IDE copy, then removes them once Grok copy is also deleted", async () => {
    const dirs = makeTempDirs();
    await createCursorDemoFixture(dirs.cursorDir, dirs.cursorAppDir, dirs.grokDir);

    const sharedId = "a1111111-1111-4111-8111-111111111111";
    const transcriptDir = path.join(
      dirs.cursorDir,
      "projects",
      "Users-dev-projects-acme-web",
      "agent-transcripts",
      sharedId
    );
    const agentStoreDir = path.join(
      dirs.cursorAppDir,
      "AgentStores",
      "cursor_agent_stores",
      sharedId
    );

    // Step 1: Delete ONLY the cursor-vscdb migrated duplicate
    const r1 = await deleteCursorSessions(
      dirs,
      { grokIds: [], vscdbIds: [sharedId, "empty-state-draft"], cliIds: [] },
      { createBackup: true, vacuumAfter: true, forceWhileRunning: true }
    );
    expect(r1.deletedBySource["cursor-vscdb"]).toBe(1);
    expect(r1.warnings.some((w) => w.includes("empty-state-draft"))).toBe(true);
    // Shared companions MUST STILL EXIST because cursor-grok still owns sharedId!
    expect(fs.existsSync(transcriptDir)).toBe(true);
    expect(fs.existsSync(agentStoreDir)).toBe(true);

    // Step 2: Now delete the cursor-grok copy (with includeChildren -> removes grok subagent too!)
    const r2 = await deleteCursorSessions(
      dirs,
      { grokIds: [sharedId], vscdbIds: [], cliIds: [] },
      { includeChildren: true, createBackup: true, forceWhileRunning: true }
    );
    expect(r2.deletedBySource["cursor-grok"]).toBe(2);
    // Now no copy of sharedId remains -> shared companions ARE removed!
    expect(fs.existsSync(transcriptDir)).toBe(false);
    expect(fs.existsSync(agentStoreDir)).toBe(false);

    // Verify protected files & sentinel empty-state-draft still exist
    expect(fs.existsSync(path.join(dirs.cursorAppDir, "User", "settings.json"))).toBe(true);
    expect(fs.existsSync(path.join(dirs.grokDir, "byok.json"))).toBe(true);
    expect(
      fs.existsSync(path.join(dirs.cursorDir, "skills-cursor", "demo-skill", "SKILL.md"))
    ).toBe(true);

    const vscdb = await openSqlite(
      path.join(dirs.cursorAppDir, "User", "globalStorage", "state.vscdb"),
      { readonly: true }
    );
    try {
      const sentinel = vscdb.get<{ key: string }>(
        `SELECT key FROM cursorDiskKV WHERE key = 'composerData:empty-state-draft'`
      );
      expect(sentinel?.key).toBe("composerData:empty-state-draft");
      const auth = vscdb.get<{ value: string }>(
        `SELECT value FROM ItemTable WHERE key = 'cursorAuth/cachedEmail'`
      );
      expect(auth?.value).toBe("dev@example.com");
    } finally {
      vscdb.close();
    }
  });

  it("runs all 4 Cursor / Grok maintenance actions cleanly", async () => {
    const dirs = makeTempDirs();
    await createCursorDemoFixture(dirs.cursorDir, dirs.cursorAppDir, dirs.grokDir);

    // 1. Purge empty drafts
    const r1 = await runCursorMaintenance(dirs, {
      action: "cursor_purge_empty_drafts",
      createBackup: true,
      forceWhileRunning: true,
    });
    expect(r1.itemsRemoved).toBe(1);

    // 2. Purge orphaned transcripts
    const r2 = await runCursorMaintenance(dirs, {
      action: "cursor_purge_orphaned_transcripts",
      createBackup: true,
      forceWhileRunning: true,
    });
    expect(r2.itemsRemoved).toBe(1);
    expect(r2.bytesFreed).toBeGreaterThan(0);

    // 3. Clear logs & molten media cache
    const r3 = await runCursorMaintenance(dirs, {
      action: "cursor_purge_aux_caches",
      createBackup: false,
      forceWhileRunning: true,
    });
    expect(r3.itemsRemoved).toBeGreaterThanOrEqual(2);
    expect(r3.bytesFreed).toBeGreaterThan(0);

    // 4. Vacuum SQLite DBs
    const r4 = await runCursorMaintenance(dirs, {
      action: "cursor_vacuum_dbs",
      createBackup: false,
      forceWhileRunning: true,
    });
    expect(r4.itemsRemoved).toBeGreaterThanOrEqual(2);

    const after = await scanCursor(dirs);
    expect(after.overview.emptyDraftCount).toBe(0);
    expect(after.overview.orphanedTranscriptCount).toBe(0);
    expect(after.overview.auxCacheBytes.total).toBe(0);
    // Live sessions (2 grok + 2 non-empty IDE + 1 CLI = 5) remain untouched!
    expect(after.overview.sessionCount).toBe(5);
  });

  it("scans, peeks, and deletes Cursor composerHeaders archived sessions and workspaceStorage archive flags", async () => {
    const dirs = makeTempDirs();
    const globalDir = path.join(dirs.cursorAppDir, "User", "globalStorage");
    const wsHashDir = path.join(dirs.cursorAppDir, "User", "workspaceStorage", "ws_hash_01");
    fs.mkdirSync(globalDir, { recursive: true });
    fs.mkdirSync(wsHashDir, { recursive: true });
    fs.writeFileSync(
      path.join(wsHashDir, "workspace.json"),
      JSON.stringify({ folder: "file:///Users/dev/projects/cursor-modern" })
    );

    const hdrArchivedId = "997d131e-a01e-4caf-a3fd-d70d3b4274cb";
    const hdrActiveId = "e4df545b-a47a-4222-9439-930d9d9a147f";
    const wsOnlyArchivedId = "77777777-aaaa-4bbb-8ccc-111111111111";
    const archivedAtMs = 1795576748092;

    // Workspace state.vscdb marks wsOnlyArchivedId as archived via allComposers
    const wsDb = await openSqlite(path.join(wsHashDir, "state.vscdb"), {
      readonly: false,
      create: true,
    });
    try {
      wsDb.exec(`CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT);`);
      wsDb.run(
        `INSERT INTO ItemTable (key, value) VALUES (?, ?)`,
        "composer.composerData",
        JSON.stringify({
          allComposers: [
            { composerId: wsOnlyArchivedId, isArchived: true, archivedAt: 1795500000000 },
          ],
        })
      );
    } finally {
      wsDb.close();
    }

    // Global state.vscdb has composerHeaders (modern Cursor) + cursorDiskKV (legacy)
    const vscdbPath = path.join(globalDir, "state.vscdb");
    const db = await openSqlite(vscdbPath, { readonly: false, create: true });
    try {
      db.exec(`
        CREATE TABLE cursorDiskKV (key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE composerHeaders (
          composerId TEXT PRIMARY KEY,
          workspaceId TEXT,
          createdAt INTEGER,
          lastUpdatedAt INTEGER,
          isArchived INTEGER NOT NULL DEFAULT 0,
          isSubagent INTEGER NOT NULL DEFAULT 0,
          subagentTypeName TEXT,
          value TEXT
        );
      `);
      db.run(
        `INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)`,
        `composerData:${wsOnlyArchivedId}`,
        JSON.stringify({
          composerId: wsOnlyArchivedId,
          name: "Workspace archived composer",
          createdAt: 1795400000000,
          lastUpdatedAt: 1795450000000,
          fullConversationHeadersOnly: [],
        })
      );
      db.run(
        `INSERT INTO composerHeaders (composerId, workspaceId, createdAt, lastUpdatedAt, isArchived, isSubagent, subagentTypeName, value)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        hdrArchivedId,
        "ws_hash_01",
        1795576745411,
        1795576745607,
        1,
        0,
        null,
        JSON.stringify({
          composerId: hdrArchivedId,
          name: "Archived composerHeaders chat",
          unifiedMode: "agent",
          isArchived: true,
          archivedAt: archivedAtMs,
        })
      );
      db.run(
        `INSERT INTO composerHeaders (composerId, workspaceId, createdAt, lastUpdatedAt, isArchived, isSubagent, subagentTypeName, value)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        hdrActiveId,
        "ws_hash_01",
        1795580000000,
        1795580100000,
        0,
        0,
        null,
        JSON.stringify({
          composerId: hdrActiveId,
          name: "Active composerHeaders chat",
          unifiedMode: "agent",
          isArchived: false,
        })
      );
    } finally {
      db.close();
    }

    // Companion JSONL transcript stored under ~/.grok/agent-host-daemon/projects/...
    const grokTxDir = path.join(
      dirs.grokDir,
      "agent-host-daemon",
      "projects",
      "Users-dev-projects-cursor-modern",
      "agent-transcripts",
      hdrArchivedId
    );
    fs.mkdirSync(grokTxDir, { recursive: true });
    fs.writeFileSync(
      path.join(grokTxDir, `${hdrArchivedId}.jsonl`),
      [
        JSON.stringify({
          role: "user",
          message: { content: [{ type: "text", text: "Check archived composerHeaders transcript" }] },
        }),
        JSON.stringify({
          role: "assistant",
          message: { content: [{ type: "text", text: "Transcript loaded cleanly from Grok companion." }] },
        }),
      ].join("\n") + "\n"
    );

    const scanned = await scanCursor(dirs);
    expect(scanned.overview.vscdbSessionCount).toBe(3);
    expect(scanned.overview.archivedCount).toBe(2);

    const archHdr = scanned.sessions.find((s) => s.id === hdrArchivedId)!;
    expect(archHdr.title).toBe("Archived composerHeaders chat");
    expect(archHdr.timeArchived).toBe(archivedAtMs);
    expect(archHdr.directory).toBe("/Users/dev/projects/cursor-modern");

    const wsArch = scanned.sessions.find((s) => s.id === wsOnlyArchivedId)!;
    expect(wsArch.timeArchived).toBe(1795500000000);

    const activeHdr = scanned.sessions.find((s) => s.id === hdrActiveId)!;
    expect(activeHdr.timeArchived).toBeNull();

    // Peek composerHeaders-only session loads companion JSONL messages
    const detail = await peekCursorSession(dirs, "cursor-vscdb", hdrArchivedId);
    expect(detail).not.toBeNull();
    expect(detail!.messages.length).toBe(2);
    expect(detail!.messages[0].parts[0].text).toContain("Check archived composerHeaders");

    // Delete composerHeaders-only session removes composerHeaders row + Grok companion transcript
    const del = await deleteCursorSessions(
      dirs,
      { grokIds: [], vscdbIds: [hdrArchivedId], cliIds: [] },
      { createBackup: true, forceWhileRunning: true }
    );
    expect(del.deletedBySource["cursor-vscdb"]).toBe(1);
    expect(del.backupPath).not.toBeNull();
    expect(fs.existsSync(grokTxDir)).toBe(false);

    const after = await scanCursor(dirs);
    expect(after.overview.vscdbSessionCount).toBe(2);
    expect(after.overview.archivedCount).toBe(1);
    expect(after.sessions.some((s) => s.id === hdrArchivedId)).toBe(false);
  });
});
