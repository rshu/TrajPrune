import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  deleteAntigravitySessions,
  peekAntigravitySession,
  runAntigravityMaintenance,
  scanAntigravity,
} from "../src/server/adapters/antigravity.js";
import { createAntigravityDemoFixture } from "../src/server/fixtures.js";
import { openSqlite } from "../src/server/sqlite-driver.js";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
});

async function makeTempAgy(): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tp-agy-"));
  const fixedNow = new Date("2026-12-18T12:00:00Z").getTime();
  await createAntigravityDemoFixture(dir, fixedNow);
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const ROOT_ID = "e1111111-1111-4111-8111-111111111111";
const SUB_ID = "e2222222-2222-4222-8222-222222222222";
const ARCHIVED_ID = "e3333333-3333-4333-8333-333333333333";
const ORPHAN_ID = "e9999999-9999-4999-8999-999999999999";

describe("Antigravity adapter", () => {
  it("scans conversations, subagents, archived annotations, step logs, orphans, and caches", async () => {
    const dir = await makeTempAgy();
    const { overview, sessions } = await scanAntigravity(dir);

    expect(overview.exists).toBe(true);
    expect(overview.sessionCount).toBe(3);
    expect(overview.rootSessionCount).toBe(2);
    expect(overview.subagentCount).toBe(1);
    expect(overview.archivedCount).toBe(1);
    expect(overview.conversationsDirBytes).toBeGreaterThan(0);
    expect(overview.brainDirBytes).toBeGreaterThan(0);
    expect(overview.stepLogsBytes).toBeGreaterThan(0);
    expect(overview.summariesDbBytes).toBeGreaterThan(0);
    // Orphan brain dir + orphan annotation + orphan presence lock
    expect(overview.orphanedBrainCount).toBe(3);
    expect(overview.orphanedBrainBytes).toBeGreaterThan(0);
    expect(overview.auxCacheBytes.logs).toBeGreaterThan(0);
    expect(overview.auxCacheBytes.cache).toBeGreaterThan(0);
    expect(overview.auxCacheBytes.tempMedia).toBeGreaterThan(0);
    expect(overview.auxCacheBytes.total).toBe(
      overview.auxCacheBytes.logs +
        overview.auxCacheBytes.cache +
        overview.auxCacheBytes.crashes +
        overview.auxCacheBytes.tempMedia
    );

    // Ensure shared brain/tempmediaStorage is never indexed as a conversation
    expect(sessions.find((s) => s.id === "tempmediaStorage")).toBeUndefined();

    const root = sessions.find((s) => s.id === ROOT_ID)!;
    const sub = sessions.find((s) => s.id === SUB_ID)!;
    const archived = sessions.find((s) => s.id === ARCHIVED_ID)!;

    expect(root.agent).toBe("antigravity");
    expect(root.source).toBe("antigravity-db");
    expect(root.title).toBe("Redesign multi-agent trajectory workspace UI");
    expect(root.directory).toBe("/Users/dev/projects/acme-web");
    expect(root.isSubagent).toBe(false);
    expect(root.childKeys).toEqual([`antigravity-db:${SUB_ID}`]);
    expect(root.bloatBytes).toBeGreaterThan(0);
    expect(root.timeCreated).toBeLessThanOrEqual(root.timeUpdated);

    expect(sub.isSubagent).toBe(true);
    expect(sub.parentId).toBe(ROOT_ID);
    expect(sub.parentKey).toBe(`antigravity-db:${ROOT_ID}`);
    expect(sub.agentNickname).toBe("research");

    expect(archived.timeArchived).not.toBeNull();
    expect(archived.directory).toBe("/Users/dev/projects/deep-swe");
  });

  it("peeks transcript.jsonl with prompt envelope stripping, reasoning, tools, and FTS fallback", async () => {
    const dir = await makeTempAgy();

    // Rich transcript.jsonl peek
    const detail = await peekAntigravitySession(dir, ROOT_ID);
    expect(detail).not.toBeNull();
    expect(detail!.summary.id).toBe(ROOT_ID);
    expect(detail!.summary.model).toBe("gemini-4-hydrogen-high");
    expect(detail!.summary.tokensInput).toBe(18500 + 9200);
    expect(detail!.summary.tokensOutput).toBe(1450);
    expect(detail!.messages.length).toBe(2);
    // <USER_REQUEST> envelope stripped cleanly
    expect(detail!.messages[0].role).toBe("user");
    expect(detail!.messages[0].parts[0].text).toContain(
      "Redesign the workspace navigation"
    );
    expect(detail!.messages[0].parts[0].text).not.toContain("<USER_REQUEST>");

    // Assistant message has reasoning + text + tool call
    const assistantParts = detail!.messages[1].parts;
    expect(assistantParts.some((p) => p.type === "reasoning")).toBe(true);
    expect(assistantParts.some((p) => p.type === "text")).toBe(true);
    expect(
      assistantParts.some(
        (p) => p.type === "tool" && p.toolName === "edit_file"
      )
    ).toBe(true);
    expect(detail!.storagePaths.length).toBeGreaterThanOrEqual(3);

    // FTS5 fallback for archived conversation without transcript.jsonl
    const archivedDetail = await peekAntigravitySession(dir, ARCHIVED_ID);
    expect(archivedDetail).not.toBeNull();
    expect(archivedDetail!.messages.length).toBe(2);
    expect(archivedDetail!.messages[0].parts[0].text).toContain("W-TinyLFU");
    expect(archivedDetail!.messages[1].parts[0].text).toContain("hit ratio");

    // Reject path traversal cleanly
    expect(
      await peekAntigravitySession(dir, "../../etc/passwd")
    ).toBeNull();
  });

  it("blocks deleting active conversations unless forced, cascades children, scrubs DBs, and preserves protected paths", async () => {
    const dir = await makeTempAgy();

    // Mark ROOT_ID as actively running in conversation_summaries.db
    const sdbPath = path.join(dir, "conversation_summaries.db");
    const db = await openSqlite(sdbPath, { readonly: false });
    try {
      db.run(
        `UPDATE conversation_summaries SET status = 'CASCADE_RUN_STATUS_RUNNING', not_fully_idle = 1 WHERE conversation_id = ?`,
        ROOT_ID
      );
    } finally {
      db.close();
    }

    const beforeScan = await scanAntigravity(dir);
    expect(beforeScan.overview.activeSessionIds).toContain(ROOT_ID);
    const activeRoot = beforeScan.sessions.find((s) => s.id === ROOT_ID)!;
    expect(activeRoot.isActive).toBe(true);
    // Active conversation step logs must NOT be counted as prunable bloat
    expect(activeRoot.bloatBytes).toBe(0);

    // Must reject without forceWhileRunning
    await expect(
      deleteAntigravitySessions(dir, [ROOT_ID], {
        includeChildren: true,
        createBackup: true,
        forceWhileRunning: false,
      })
    ).rejects.toThrow(/active Antigravity conversation/i);

    // Reset to idle and delete ROOT_ID with includeChildren: true
    const db2 = await openSqlite(sdbPath, { readonly: false });
    try {
      db2.run(
        `UPDATE conversation_summaries SET status = 'CASCADE_RUN_STATUS_IDLE', not_fully_idle = 0 WHERE conversation_id = ?`,
        ROOT_ID
      );
    } finally {
      db2.close();
    }

    const del = await deleteAntigravitySessions(dir, [ROOT_ID], {
      includeChildren: true,
      createBackup: true,
      vacuumAfter: true,
      forceWhileRunning: true,
    });

    expect(del.deletedIds.sort()).toEqual([ROOT_ID, SUB_ID].sort());
    expect(del.bytesFreed).toBeGreaterThan(0);
    expect(del.rowsRemoved).toBeGreaterThanOrEqual(3); // 2 summaries + 1 conversation_parents
    expect(del.vacuumRan).toBe(true);
    expect(del.backupPath).not.toBeNull();
    expect(fs.existsSync(del.backupPath!)).toBe(true);

    // Both root and child artifacts removed
    expect(fs.existsSync(path.join(dir, "conversations", `${ROOT_ID}.db`))).toBe(false);
    expect(fs.existsSync(path.join(dir, "conversations", `${SUB_ID}.db`))).toBe(false);
    expect(fs.existsSync(path.join(dir, "brain", ROOT_ID))).toBe(false);
    expect(fs.existsSync(path.join(dir, "brain", SUB_ID))).toBe(false);
    expect(fs.existsSync(path.join(dir, "annotations", `${ROOT_ID}.pbtxt`))).toBe(false);
    expect(fs.existsSync(path.join(dir, "presence", `${ROOT_ID}.lock`))).toBe(false);

    // Archived conversation and protected files remain untouched
    expect(fs.existsSync(path.join(dir, "conversations", `${ARCHIVED_ID}.db`))).toBe(true);
    expect(fs.existsSync(path.join(dir, "installation_id"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "antigravity_state.pbtxt"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "mcp", "servers.json"))).toBe(true);

    const afterScan = await scanAntigravity(dir);
    expect(afterScan.overview.sessionCount).toBe(1);
    expect(afterScan.overview.backups.length).toBe(1);
  });

  it("runs all 4 maintenance actions safely while skipping active step logs and preserving transcripts/scratch", async () => {
    const dir = await makeTempAgy();

    // 1. Prune idle step/task logs (keeps transcript.jsonl & scratch/)
    const stepRes = await runAntigravityMaintenance(dir, {
      action: "agy_purge_step_logs",
      createBackup: true,
      forceWhileRunning: true,
    });
    expect(stepRes.itemsRemoved).toBe(1);
    expect(stepRes.bytesFreed).toBeGreaterThan(0);
    expect(stepRes.backupPath).not.toBeNull();
    expect(
      fs.existsSync(
        path.join(dir, "brain", ROOT_ID, ".system_generated", "steps")
      )
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(
          dir,
          "brain",
          ROOT_ID,
          ".system_generated",
          "logs",
          "transcript.jsonl"
        )
      )
    ).toBe(true);
    expect(
      fs.existsSync(path.join(dir, "brain", ROOT_ID, "scratch", "layout_notes.md"))
    ).toBe(true);
    // Orphan brain was NOT touched by step log pruning
    expect(fs.existsSync(path.join(dir, "brain", ORPHAN_ID))).toBe(true);

    // 2. Purge orphaned brain, annotations, and presence locks
    const orphanRes = await runAntigravityMaintenance(dir, {
      action: "agy_purge_orphaned_brain",
      createBackup: true,
      forceWhileRunning: true,
    });
    expect(orphanRes.itemsRemoved).toBe(3);
    expect(orphanRes.bytesFreed).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(dir, "brain", ORPHAN_ID))).toBe(false);
    expect(
      fs.existsSync(path.join(dir, "annotations", `${ORPHAN_ID}.pbtxt`))
    ).toBe(false);
    expect(
      fs.existsSync(path.join(dir, "presence", `${ORPHAN_ID}.lock`))
    ).toBe(false);

    // 3. Clear auxiliary caches (log/, cache/, crashes/, tempmediaStorage/)
    const cacheRes = await runAntigravityMaintenance(dir, {
      action: "agy_purge_aux_caches",
      createBackup: false,
      forceWhileRunning: true,
    });
    expect(cacheRes.itemsRemoved).toBe(3);
    expect(cacheRes.bytesFreed).toBeGreaterThan(0);
    expect(
      fs.existsSync(path.join(dir, "brain", "tempmediaStorage", "preview.png"))
    ).toBe(false);

    // 4. VACUUM conversation_summaries.db
    const vacRes = await runAntigravityMaintenance(dir, {
      action: "agy_vacuum_db",
      createBackup: false,
      forceWhileRunning: true,
    });
    expect(vacRes.itemsRemoved).toBe(1);
    expect(vacRes.bytesBefore).toBeGreaterThan(0);

    // Protected files & all 3 conversations still intact
    const finalScan = await scanAntigravity(dir);
    expect(finalScan.overview.sessionCount).toBe(3);
    expect(finalScan.overview.stepLogsBytes).toBe(0);
    expect(finalScan.overview.orphanedBrainCount).toBe(0);
    expect(finalScan.overview.auxCacheBytes.total).toBe(0);
    expect(fs.existsSync(path.join(dir, "installation_id"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "mcp", "servers.json"))).toBe(true);
  });

  it("falls back to conversations_fts.archived when .pbtxt annotation is absent without false-positiving unarchived .pbtxt files", async () => {
    const dir = await makeTempAgy();

    // Remove the .pbtxt annotation for ARCHIVED_ID and mark archived=1 in conversations_fts
    const archAnnPath = path.join(dir, "annotations", `${ARCHIVED_ID}.pbtxt`);
    fs.unlinkSync(archAnnPath);

    const sdbPath = path.join(dir, "conversation_summaries.db");
    const db = await openSqlite(sdbPath, { readonly: false });
    try {
      db.run(
        `UPDATE conversations_fts SET archived = 1 WHERE conversation_id = ?`,
        ARCHIVED_ID
      );
      // Also insert a stale archived=1 FTS row for ROOT_ID whose annotations/<ROOT_ID>.pbtxt exists without archived:true
      db.run(
        `INSERT INTO conversations_fts (conversation_id, chunk_index, archived, title, workspace, user_body, agent_body)
         VALUES (?, 0, 1, 'Root', '/Users/dev/projects/acme-web', 'q', 'a')`,
        ROOT_ID
      );
    } finally {
      db.close();
    }

    const scanned = await scanAntigravity(dir);
    const archSess = scanned.sessions.find((s) => s.id === ARCHIVED_ID)!;
    const rootSess = scanned.sessions.find((s) => s.id === ROOT_ID)!;

    // Missing .pbtxt falls back to conversations_fts.archived = 1
    expect(archSess.timeArchived).not.toBeNull();
    // Existing .pbtxt without archived:true wins over stale FTS flag
    expect(rootSess.timeArchived).toBeNull();
    expect(scanned.overview.archivedCount).toBe(1);
  });
});
