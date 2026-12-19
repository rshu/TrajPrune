import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  deleteCodexSessions,
  peekCodexSession,
  runCodexMaintenance,
  scanCodex,
} from "../src/server/adapters/codex.js";
import { parseSessionKey } from "../src/shared/types.js";
import { createCodexDemoFixture } from "../src/server/fixtures.js";
import {
  BACKUPS_DIR_NAME,
  deleteBackups,
  listBackups,
} from "../src/server/safety.js";
import {
  deleteSessions,
  peekSession,
  runMaintenance,
  scanWorkspace,
} from "../src/server/scanner.js";
import { openSqlite } from "../src/server/sqlite-driver.js";

const TID_USER = "01a20000-0000-7000-8000-000000000001";
const TID_SUB = "01a20000-0000-7000-8000-000000000002";
const TID_GUARDIAN = "01a20000-0000-7000-8000-000000000003";
const TID_ARCHIVED = "01a20000-0000-7000-8000-000000000004";
const TID_LEGACY = "01a20000-0000-7000-8000-000000000005";

const tempDirs: string[] = [];

async function makeCodexFixture(): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ac-codex-test-"));
  tempDirs.push(dir);
  await createCodexDemoFixture(
    dir,
    new Date("2026-12-18T12:00:00Z").getTime()
  );
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Codex storage adapter", () => {
  it("scans state_5.sqlite threads, unindexed legacy JSONL rollouts, visualizations, freelist, and orphans", async () => {
    const codexDir = await makeCodexFixture();
    const { overview, sessions } = await scanCodex(codexDir);

    expect(overview.exists).toBe(true);
    expect(overview.sessionCount).toBe(5);
    expect(overview.userThreadCount).toBe(3); // tidUser, tidArchived, tidLegacy
    expect(overview.subagentThreadCount).toBe(1); // tidSub
    expect(overview.guardianReviewCount).toBe(1); // tidGuardian
    expect(overview.archivedThreadCount).toBe(1); // tidArchived
    expect(overview.orphanedHistoryThreads).toBe(1);
    expect(overview.orphanedIndexLines.count).toBe(1);
    expect(overview.orphanedIndexLines.totalLines).toBe(3);
    expect(overview.queueDbFreelistBytes).toBeGreaterThan(0);
    expect(overview.logsDbBytes).toBeGreaterThan(0);
    expect(overview.visualizationsBytes).toBeGreaterThan(0);
    expect(overview.generatedImagesBytes).toBeGreaterThan(0);
    expect(overview.memoriesBytes).toBeGreaterThan(0);
    expect(overview.worktreesExists).toBe(true);
    expect(overview.worktreesCount).toBe(1);
    expect(overview.auxCacheBytes.total).toBeGreaterThan(0);

    const user = sessions.find((s) => s.id === TID_USER);
    const sub = sessions.find((s) => s.id === TID_SUB);
    const guardian = sessions.find((s) => s.id === TID_GUARDIAN);
    const archived = sessions.find((s) => s.id === TID_ARCHIVED);
    const legacy = sessions.find((s) => s.id === TID_LEGACY);

    expect(user?.source).toBe("codex-sqlite");
    expect(user?.title).toBe("Benchmark visualizer & chart exports");
    expect(user?.gitBranch).toBe("feat/codex-support");
    expect(user?.model).toBe("openai/gpt-6.1-sol");
    expect(user?.bytes.visualizations).toBeGreaterThan(24_000);
    expect(user?.messageCount).toBe(1);

    expect(sub?.isSubagent).toBe(true);
    expect(sub?.parentId).toBe(TID_USER);
    expect(sub?.agentNickname).toBe("Maxwell");

    expect(guardian?.threadKind).toBe("guardian_review");
    expect(guardian?.isSubagent).toBe(true);

    expect(archived?.timeArchived).not.toBeNull();

    expect(legacy?.source).toBe("codex-jsonl");
    expect(legacy?.title).toContain("debug Python wheel build on arm64");
    expect(legacy?.model).toBe("gpt-5.2-codex");
  });

  it("peeks indexed thread_history_1.sqlite sessions with diffs AND streams legacy JSONL rollouts", async () => {
    const codexDir = await makeCodexFixture();

    // Fast indexed path from thread_history_1.sqlite
    const indexed = await peekCodexSession(codexDir, TID_USER);
    expect(indexed).not.toBeNull();
    expect(indexed!.summary.id).toBe(TID_USER);
    expect(indexed!.summary.childKeys).toEqual([`codex-sqlite:${TID_SUB}`]);
    expect(indexed!.messages.length).toBe(5);
    expect(indexed!.diffs.length).toBe(1);
    expect(indexed!.diffs[0].file).toContain("bench-report.ts");
    expect(
      indexed!.eventBreakdown.some((e) => e.type === "commandExecution")
    ).toBe(true);

    // Fallback streaming path from legacy JSONL rollout (pairs function_call + output)
    const legacy = await peekCodexSession(codexDir, TID_LEGACY);
    expect(legacy).not.toBeNull();
    expect(legacy!.summary.source).toBe("codex-jsonl");
    expect(legacy!.messages.length).toBe(2);
    const toolMsg = legacy!.messages[1];
    expect(toolMsg.parts[0].type).toBe("tool");
    expect(toolMsg.parts[0].toolName).toBe("shell");
    expect(toolMsg.parts[0].toolStatus).toBe("completed");
    expect(toolMsg.parts[0].toolOutput).toContain("Successfully built wheel");
  });

  it("deletes parent + child subagent, cleans SQLite/rollouts/media/index, and NEVER touches memories/ or worktrees/", async () => {
    const codexDir = await makeCodexFixture();

    const res = await deleteCodexSessions(codexDir, [TID_USER], {
      includeChildren: true,
      createBackup: true,
      vacuumAfter: true,
      cleanVisualizations: true,
      cleanHistoryJsonl: true,
      forceWhileRunning: true,
    });

    expect(res.deletedIds).toEqual(expect.arrayContaining([TID_USER, TID_SUB]));
    expect(res.backupPath).not.toBeNull();
    expect(fs.existsSync(path.join(res.backupPath!, "state_5.sqlite"))).toBe(
      true
    );
    expect(res.vacuumRan).toBe(true);
    expect(res.bytesFreed).toBeGreaterThan(24_000);

    // Rollout files and media dirs are removed
    expect(
      fs.existsSync(
        path.join(
          codexDir,
          "sessions/2026/12/17",
          `rollout-2026-12-17T10-00-00-${TID_USER}.jsonl`
        )
      )
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(codexDir, "visualizations/2026/12/17", TID_USER)
      )
    ).toBe(false);
    expect(
      fs.existsSync(path.join(codexDir, "generated_images", TID_USER))
    ).toBe(false);

    // Rows removed from state_5.sqlite and thread_history_1.sqlite
    const sdb = await openSqlite(path.join(codexDir, "state_5.sqlite"), {
      readonly: true,
    });
    try {
      const cnt = sdb.get<{ c: number }>(
        `SELECT COUNT(*) AS c FROM threads WHERE id IN (?, ?)`,
        TID_USER,
        TID_SUB
      );
      expect(cnt?.c).toBe(0);
      const edges = sdb.get<{ c: number }>(
        `SELECT COUNT(*) AS c FROM thread_spawn_edges`
      );
      expect(edges?.c).toBe(0);
    } finally {
      sdb.close();
    }

    const hdb = await openSqlite(
      path.join(codexDir, "thread_history_1.sqlite"),
      { readonly: true }
    );
    try {
      const cnt = hdb.get<{ c: number }>(
        `SELECT COUNT(*) AS c FROM thread_items WHERE thread_id = ?`,
        TID_USER
      );
      expect(cnt?.c).toBe(0);
    } finally {
      hdb.close();
    }

    // session_index.jsonl & history.jsonl filtered atomically
    const idxText = fs.readFileSync(
      path.join(codexDir, "session_index.jsonl"),
      "utf8"
    );
    expect(idxText).not.toContain(TID_USER);
    expect(idxText).toContain(TID_ARCHIVED);

    const histText = fs.readFileSync(
      path.join(codexDir, "history.jsonl"),
      "utf8"
    );
    expect(histText).not.toContain(TID_USER);

    // CRITICAL: memories/, memories_1.sqlite, and worktrees/ are completely untouched!
    expect(
      fs.existsSync(path.join(codexDir, "memories", "MEMORY.md"))
    ).toBe(true);
    expect(fs.existsSync(path.join(codexDir, "memories_1.sqlite"))).toBe(true);
    expect(
      fs.existsSync(path.join(codexDir, "worktrees", "wt-keep-01", "README.md"))
    ).toBe(true);
  });

  it("runs all 5 Codex maintenance actions and cleans Codex backups safely", async () => {
    const codexDir = await makeCodexFixture();

    const vacRes = await runCodexMaintenance(codexDir, {
      action: "codex_vacuum_dbs",
      createBackup: true,
      forceWhileRunning: true,
    });
    expect(vacRes.bytesFreed).toBeGreaterThan(0);
    expect(vacRes.backupPath).not.toBeNull();

    const logsRes = await runCodexMaintenance(codexDir, {
      action: "codex_purge_logs",
      forceWhileRunning: true,
    });
    expect(logsRes.itemsRemoved).toBe(60);

    const orphanHistRes = await runCodexMaintenance(codexDir, {
      action: "codex_purge_orphaned_history_db",
      forceWhileRunning: true,
    });
    expect(orphanHistRes.itemsRemoved).toBeGreaterThan(0);

    const orphanIdxRes = await runCodexMaintenance(codexDir, {
      action: "codex_purge_orphaned_index",
      createBackup: true,
    });
    expect(orphanIdxRes.itemsRemoved).toBe(2); // 1 from session_index + 1 from history.jsonl

    const cacheRes = await runCodexMaintenance(codexDir, {
      action: "codex_purge_aux_caches",
    });
    expect(cacheRes.itemsRemoved).toBeGreaterThanOrEqual(4);
    expect(cacheRes.bytesFreed).toBeGreaterThan(0);

    const after = await scanCodex(codexDir);
    expect(after.overview.orphanedHistoryThreads).toBe(0);
    expect(after.overview.orphanedIndexLines.count).toBe(0);
    expect(after.overview.auxCacheBytes.total).toBe(0);
    expect(after.overview.totalSqliteFreelistBytes).toBe(0);
    // Live threads & protected folders remain intact
    expect(after.overview.sessionCount).toBe(5);
    expect(fs.existsSync(path.join(codexDir, "memories", "MEMORY.md"))).toBe(
      true
    );
    expect(
      fs.existsSync(path.join(codexDir, "worktrees", "wt-keep-01", "README.md"))
    ).toBe(true);

    // Backup cleanup
    const backups = listBackups(codexDir, "codex");
    expect(backups.length).toBe(2);
    const delRes = deleteBackups(
      codexDir,
      backups.map((b) => b.name)
    );
    expect(delRes.deletedNames.length).toBe(2);
    expect(fs.existsSync(path.join(codexDir, BACKUPS_DIR_NAME))).toBe(false);
  });

  it("integrates cleanly into unified scanner.ts", async () => {
    const emptyOc = fs.mkdtempSync(path.join(os.tmpdir(), "ac-empty-oc-"));
    tempDirs.push(emptyOc);
    const codexDir = await makeCodexFixture();

    const scan = await scanWorkspace(emptyOc, null, codexDir);
    expect(scan.agents.codex.sessionCount).toBe(5);
    expect(scan.sessions.length).toBe(5);

    const detail = await peekSession(
      emptyOc,
      `codex-sqlite:${TID_USER}`,
      null,
      codexDir
    );
    expect(detail?.summary.id).toBe(TID_USER);

    const del = await deleteSessions(
      emptyOc,
      {
        keys: [`codex-sqlite:${TID_GUARDIAN}`, `codex-jsonl:${TID_LEGACY}`],
        createBackup: false,
        vacuumAfter: false,
        forceWhileRunning: true,
      },
      null,
      codexDir
    );
    expect(del.deletedBySource["codex-sqlite"]).toBe(1);
    expect(del.deletedBySource["codex-jsonl"]).toBe(1);

    const maint = await runMaintenance(
      emptyOc,
      { action: "codex_purge_aux_caches" },
      null,
      codexDir
    );
    expect(maint.itemsRemoved).toBeGreaterThan(0);
  });

  it("aggregates multi-segment rotated rollouts into a single session with zero ghosts, and deletes + backs up every segment", async () => {
    const codexDir = await makeCodexFixture();
    const segId1 = "01a29999-1111-7000-8000-0000000000a1";
    const segId2 = "01a29999-2222-7000-8000-0000000000a2";

    const segDir = path.join(codexDir, "sessions/2026/12/18");
    fs.mkdirSync(segDir, { recursive: true });
    const seg1Path = path.join(
      segDir,
      `rollout-2026-12-18T08-00-00-${TID_USER}_${segId1}.jsonl`
    );
    const seg2Path = path.join(
      segDir,
      `rollout-2026-12-18T09-00-00-${TID_USER}_${segId2}.jsonl`
    );
    const seg1Content = `{"type":"event_msg","payload":{"type":"agent_message","message":"${"A".repeat(4000)}"}}\n`;
    const seg2Content = `{"type":"event_msg","payload":{"type":"agent_message","message":"${"B".repeat(6000)}"}}\n`;
    fs.writeFileSync(seg1Path, seg1Content, "utf8");
    fs.writeFileSync(seg2Path, seg2Content, "utf8");

    const scan = await scanCodex(codexDir);
    // Still exactly 5 sessions (no ghost codex-jsonl entries for segId1 / segId2!)
    expect(scan.overview.sessionCount).toBe(5);
    expect(
      scan.sessions.filter((s) => s.source === "codex-jsonl").length
    ).toBe(1);

    const userSession = scan.sessions.find((s) => s.id === TID_USER);
    expect(userSession).toBeDefined();
    // Rollout bytes include initial rollout + both rotated segments (> 10 KB)
    expect(userSession!.bytes.messages).toBeGreaterThan(10_000);

    // Peek lists all 3 rollout files in storagePaths
    const peek = await peekCodexSession(codexDir, TID_USER);
    expect(peek).not.toBeNull();
    expect(peek!.storagePaths).toEqual(
      expect.arrayContaining([seg1Path, seg2Path])
    );

    // Delete removes AND backs up every rotated segment
    const delRes = await deleteCodexSessions(codexDir, [TID_USER], {
      includeChildren: false,
      createBackup: true,
      vacuumAfter: false,
      forceWhileRunning: true,
    });
    expect(delRes.deletedIds).toContain(TID_USER);
    expect(fs.existsSync(seg1Path)).toBe(false);
    expect(fs.existsSync(seg2Path)).toBe(false);
    expect(
      fs.existsSync(
        path.join(
          delRes.backupPath!,
          "codex/sessions/2026/12/18",
          path.basename(seg1Path)
        )
      )
    ).toBe(true);
    expect(
      fs.existsSync(
        path.join(
          delRes.backupPath!,
          "codex/sessions/2026/12/18",
          path.basename(seg2Path)
        )
      )
    ).toBe(true);
  });

  it("peeks Guardian compaction-only rollouts (both plain and .jsonl.zst) with visible system entries", async () => {
    const codexDir = await makeCodexFixture();
    const guardianRollout = path.join(
      codexDir,
      "sessions/2026/12/17",
      `rollout-2026-12-17T10-10-00-${TID_GUARDIAN}.jsonl`
    );
    const guardianLines = [
      JSON.stringify({
        timestamp: "2026-12-17T10:10:00.000Z",
        type: "session_meta",
        payload: {
          id: TID_GUARDIAN,
          source: { subagent: { other: "guardian" } },
        },
      }),
      JSON.stringify({
        timestamp: "2026-12-17T10:10:01.000Z",
        type: "response_item",
        payload: {
          type: "compaction",
          encrypted_content: "gAAAAABencryptedGuardianPayload",
        },
      }),
      JSON.stringify({
        timestamp: "2026-12-17T10:10:02.000Z",
        type: "event_msg",
        payload: {
          type: "thread_settings_applied",
          model: "gpt-6.1-sol",
          reasoning_effort: "low",
        },
      }),
    ].join("\n") + "\n";

    // Write compressed .jsonl.zst if supported on this runtime, else plain .jsonl
    const zstdCompressSync = (
      zlib as unknown as { zstdCompressSync?: (buf: Buffer) => Buffer }
    ).zstdCompressSync;
    if (zstdCompressSync) {
      fs.rmSync(guardianRollout, { force: true });
      fs.writeFileSync(
        `${guardianRollout}.zst`,
        zstdCompressSync(Buffer.from(guardianLines, "utf8"))
      );
    } else {
      fs.writeFileSync(guardianRollout, guardianLines, "utf8");
    }

    const detail = await peekCodexSession(codexDir, TID_GUARDIAN);
    expect(detail).not.toBeNull();
    expect(detail!.messages.length).toBe(2);
    expect(detail!.summary.messageCount).toBe(2);
    expect(detail!.messages[0].parts[0].type).toBe("compaction");
    expect(detail!.messages[1].parts[0].type).toBe("settings");
    expect(detail!.messages[1].parts[0].text).toContain("gpt-6.1-sol");
  });

  it("rejects path-traversal session keys and refuses to peek or delete out-of-root rollout_path entries", async () => {
    const codexDir = await makeCodexFixture();
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "ac-outside-"));
    tempDirs.push(outsideDir);
    const outsideFile = path.join(outsideDir, "precious-secret.jsonl");
    fs.writeFileSync(
      outsideFile,
      `{"type":"event_msg","payload":{"type":"user_message","message":"TOP SECRET"}}\n`,
      "utf8"
    );

    // Path traversal keys must be rejected by parseSessionKey
    expect(parseSessionKey("codex-sqlite:../../etc/passwd")).toBeNull();
    expect(parseSessionKey("codex-jsonl:foo/bar")).toBeNull();
    expect(parseSessionKey("codex-sqlite:..")).toBeNull();

    // Poison TID_ARCHIVED's rollout_path in state_5.sqlite to point outside codexDir
    const sdb = await openSqlite(path.join(codexDir, "state_5.sqlite"), {
      readonly: false,
    });
    try {
      sdb.run(
        `UPDATE threads SET rollout_path = ? WHERE id = ?`,
        outsideFile,
        TID_ARCHIVED
      );
    } finally {
      sdb.close();
    }

    // Remove the legitimate archived rollout so only the poisoned rollout_path exists
    fs.rmSync(
      path.join(
        codexDir,
        "archived_sessions",
        `rollout-2026-10-01T09-00-00-${TID_ARCHIVED}.jsonl`
      ),
      { force: true }
    );

    // Peek must NOT leak contents of outsideFile
    const peek = await peekCodexSession(codexDir, TID_ARCHIVED);
    expect(peek).not.toBeNull();
    expect(peek!.storagePaths).not.toContain(outsideFile);
    expect(
      peek!.messages.some((m) =>
        m.parts.some((p) => p.text?.includes("TOP SECRET"))
      )
    ).toBe(false);

    // Delete with traversal IDs and poisoned thread must NOT touch outsideFile
    const delRes = await deleteCodexSessions(
      codexDir,
      ["../../etc/passwd", "a/b", TID_ARCHIVED],
      {
        createBackup: false,
        vacuumAfter: false,
        forceWhileRunning: true,
      }
    );
    expect(fs.existsSync(outsideFile)).toBe(true);
    expect(delRes.warnings.some((w) => w.includes("invalid Codex thread ID"))).toBe(
      true
    );
    expect(
      delRes.warnings.some((w) => w.includes("out-of-directory rollout_path"))
    ).toBe(true);
  });
});
