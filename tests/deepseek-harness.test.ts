import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  deleteDeepSeekSessions,
  peekDeepSeekSession,
  runDeepSeekMaintenance,
  scanDeepSeekHarness,
} from "../src/server/adapters/deepseek-harness.js";
import { createDeepSeekDemoFixture } from "../src/server/fixtures.js";

const tmpDirs: string[] = [];

function makeTempDir(prefix = "trajprune-dsh-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe("DeepSeek Harness adapter (~/.dsh)", () => {
  it("scans Zstd multi-generation sessions, subagent links, archived state, caches, and empty workspaces", async () => {
    const dir = makeTempDir();
    const fixedNow = new Date("2026-12-18T12:00:00Z").getTime();
    await createDeepSeekDemoFixture(dir, fixedNow);

    const { overview, sessions } = scanDeepSeekHarness(dir);
    expect(overview.exists).toBe(true);
    expect(overview.sessionCount).toBe(3);
    expect(overview.rootSessionCount).toBe(2);
    expect(overview.subagentCount).toBe(1);
    expect(overview.archivedCount).toBe(1);
    expect(overview.legacyGenerationFileCount).toBe(1);
    expect(overview.legacyGenerationBytes).toBeGreaterThan(0);
    expect(overview.orphanedCacheCount).toBe(1);
    expect(overview.orphanedCacheBytes).toBeGreaterThan(0);
    expect(overview.emptyWorkspaceCount).toBeGreaterThanOrEqual(2);

    const root = sessions.find((s) =>
      s.id.startsWith("session-dsh-11111111")
    )!;
    const sub = sessions.find((s) => s.id.startsWith("dsh-sub-22222222"))!;
    const mig = sessions.find((s) =>
      s.id.startsWith("session-dsh-33333333")
    )!;

    expect(root).toBeDefined();
    expect(root.agent).toBe("deepseek-harness");
    expect(root.source).toBe("dsh-jsonl");
    expect(root.version).toBe("v4");
    expect(root.directory).toBe("/Users/dev/projects/acme-web");
    expect(root.childKeys).toEqual([sub.key]);
    expect(root.tokensInput).toBe(18400);
    expect(root.tokensOutput).toBe(3100);

    expect(sub.isSubagent).toBe(true);
    expect(sub.parentId).toBe(root.id);
    expect(sub.parentKey).toBe(root.key);

    expect(mig.timeArchived).not.toBeNull();
    expect(mig.version).toBe("v3");
    expect(mig.bloatBytes).toBeGreaterThan(0);
  });

  it("peeks compressed .jsonl.zstd sessions with paired tool-call outputs and rejects path traversal", async () => {
    const dir = makeTempDir();
    await createDeepSeekDemoFixture(dir);

    const rootId = "session-dsh-11111111-aaaa-4111-8111-111111111111";
    const detail = peekDeepSeekSession(dir, rootId);
    expect(detail).not.toBeNull();
    expect(detail!.messages.length).toBe(2);
    expect(detail!.messages[0].role).toBe("user");
    expect(detail!.messages[1].role).toBe("assistant");
    const toolPart = detail!.messages[1].parts.find((p) => p.type === "tool");
    expect(toolPart?.toolName).toBe("read_file");
    expect(toolPart?.toolStatus).toBe("completed");
    expect(toolPart?.toolOutput).toContain("handleCheckout");
    expect(detail!.sampleEvents.length).toBe(1);

    expect(peekDeepSeekSession(dir, "../../etc/passwd")).toBeNull();
    expect(peekDeepSeekSession(dir, "session-does-not-exist")).toBeNull();
  });

  it("deletes parent + child subagent atomically, updates workspace.json & projcache, creates backups, and protects credentials & skills", async () => {
    const dir = makeTempDir();
    await createDeepSeekDemoFixture(dir);

    const rootId = "session-dsh-11111111-aaaa-4111-8111-111111111111";
    const subId = "dsh-sub-22222222-bbbb-4222-8222-222222222222";

    const res = deleteDeepSeekSessions(dir, [rootId, "../bad"], {
      includeChildren: true,
      createBackup: true,
      forceWhileRunning: true,
    });

    expect(res.deletedIds.sort()).toEqual([rootId, subId].sort());
    expect(res.bytesFreed).toBeGreaterThan(0);
    expect(res.backupPath).not.toBeNull();
    expect(fs.existsSync(res.backupPath!)).toBe(true);
    expect(res.warnings.length).toBe(1);

    // Per-session cache removed & workspace.json scrubbed
    expect(
      fs.existsSync(
        path.join(dir, "storages", "session_projcache", "sessions", `${rootId}.json`)
      )
    ).toBe(false);
    const ws = JSON.parse(
      fs.readFileSync(path.join(dir, "storages", "workspace.json"), "utf8")
    );
    expect(ws.global.pinnedSessionIds).not.toContain(rootId);
    expect(ws.tables.workspaces["ws-web"].sessionIds).toEqual([]);

    // Protected files remain intact
    expect(fs.existsSync(path.join(dir, ".credentials.yaml"))).toBe(true);
    expect(
      fs.existsSync(path.join(dir, "skills", "custom-skill", "SKILL.md"))
    ).toBe(true);

    const after = scanDeepSeekHarness(dir);
    expect(after.overview.sessionCount).toBe(1);
    expect(after.overview.backups.length).toBe(1);
  });

  it("runs all 3 DeepSeek maintenance actions safely", async () => {
    const dir = makeTempDir();
    await createDeepSeekDemoFixture(dir);

    // 1. Purge superseded legacy generations
    const r1 = runDeepSeekMaintenance(dir, {
      action: "dsh_purge_old_generations",
      createBackup: true,
      forceWhileRunning: true,
    });
    expect(r1.itemsRemoved).toBe(1);
    expect(r1.bytesFreed).toBeGreaterThan(0);
    expect(r1.backupPath).not.toBeNull();

    // 2. Purge orphaned projection caches (per-session + legacy map)
    const r2 = runDeepSeekMaintenance(dir, {
      action: "dsh_purge_orphaned_cache",
      createBackup: true,
      forceWhileRunning: true,
    });
    expect(r2.itemsRemoved).toBe(2);
    expect(r2.bytesFreed).toBeGreaterThan(0);

    // 3. Clean empty workspaces & stale session IDs
    const r3 = runDeepSeekMaintenance(dir, {
      action: "dsh_purge_empty_workspaces",
      createBackup: true,
      forceWhileRunning: true,
    });
    expect(r3.itemsRemoved).toBeGreaterThanOrEqual(2);

    const after = scanDeepSeekHarness(dir);
    expect(after.overview.sessionCount).toBe(3); // All live sessions preserved!
    expect(after.overview.legacyGenerationFileCount).toBe(0);
    expect(after.overview.orphanedCacheCount).toBe(0);
    expect(after.overview.emptyWorkspaceCount).toBe(0);
    expect(fs.existsSync(path.join(dir, ".credentials.yaml"))).toBe(true);
  });
});
