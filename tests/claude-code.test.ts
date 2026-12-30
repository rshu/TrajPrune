import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  deleteClaudeSessions,
  detectRunningClaude,
  peekClaudeSession,
  runClaudeMaintenance,
  scanClaudeCode,
} from "../src/server/adapters/claude-code.js";
import { createClaudeDemoFixture } from "../src/server/fixtures.js";
import {
  BACKUPS_DIR_NAME,
  deleteBackups,
  listBackups,
} from "../src/server/safety.js";
import {
  deleteSessions,
  peekSession,
  restoreAgentBackup,
  runMaintenance,
  scanWorkspace,
} from "../src/server/scanner.js";
import { parseSessionKey } from "../src/shared/types.js";

const SID_A = "11111111-1111-4111-8111-111111111101";
const SID_B = "11111111-1111-4111-8111-111111111102";
const SID_C = "22222222-2222-4222-8222-222222222201";

const tempDirs: string[] = [];

async function makeClaudeFixture(): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ac-claude-test-"));
  tempDirs.push(dir);
  await createClaudeDemoFixture(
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

describe("Claude Code storage adapter", () => {
  it("scans transcripts, custom titles, legacy agent files, bloat, memory, and orphans", async () => {
    const claudeDir = await makeClaudeFixture();
    const { overview, sessions } = scanClaudeCode(claudeDir);

    expect(overview.exists).toBe(true);
    expect(overview.sessionCount).toBe(3);
    expect(sessions.length).toBe(3);

    const a = sessions.find((s) => s.id === SID_A);
    const b = sessions.find((s) => s.id === SID_B);
    const c = sessions.find((s) => s.id === SID_C);

    expect(a?.agent).toBe("claude-code");
    expect(a?.source).toBe("claude-jsonl");
    expect(a?.title).toBe("Passkey enrollment & rate limiting audit");
    expect(a?.gitBranch).toBe("feat/passkeys");
    expect(a?.model).toBe("claude-opus-4-6");
    expect(a?.cost).toBeCloseTo(0.74, 2);
    expect(a?.subagentFileCount).toBe(4);
    expect(a?.toolResultFileCount).toBe(2);
    expect(a?.bloatBytes).toBeGreaterThan(20_000);
    expect(a?.bytes.workflows).toBeGreaterThan(0);
    expect(a?.bytes.fileHistory).toBeGreaterThan(0);

    // Session B reads sessions-index.json summary + legacy root agent-*.jsonl
    expect(b?.title).toBe("Tailwind v4 migration");
    expect(b?.subagentFileCount).toBe(1);
    expect(b?.bloatBytes).toBeGreaterThan(2_000);

    // Session C reads ai-title
    expect(c?.title).toBe("Resolve Stripe webhook Postgres deadlocks");
    expect(c?.directory).toBe("/Users/dev/projects/billing-api");

    // Memory & orphan audits
    expect(overview.memoryBytes).toBeGreaterThan(0);
    expect(overview.orphanedSessionEnv.count).toBe(2);
    expect(overview.orphanedFileHistory.count).toBe(1);
    expect(overview.orphanedHistoryLines.totalLines).toBe(5);
    expect(overview.orphanedHistoryLines.count).toBe(2);
    expect(overview.auxCacheBytes.total).toBeGreaterThan(0);
  });

  it("streams transcript peeks, pairs tool_use with tool_result, and lists companion bloat", async () => {
    const claudeDir = await makeClaudeFixture();
    const detail = await peekClaudeSession(claudeDir, SID_A);

    expect(detail).not.toBeNull();
    expect(detail!.summary.id).toBe(SID_A);
    // Tool result user message is paired into assistant's tool_use block -> 3 visible turns
    expect(detail!.messages.length).toBe(3);

    const assistant1 = detail!.messages[1];
    expect(assistant1.role).toBe("assistant");
    expect(assistant1.parts.map((p) => p.type)).toEqual(["reasoning", "tool"]);
    expect(assistant1.parts[1].toolName).toBe("Read");
    expect(assistant1.parts[1].toolStatus).toBe("completed");
    expect(assistant1.parts[1].toolOutput).toContain("createChallenge");

    // Companion storage breakdown and top subagent transcripts
    expect(
      detail!.eventBreakdown.some((e) => e.type.includes("subagents/"))
    ).toBe(true);
    expect(
      detail!.eventBreakdown.some((e) => e.type.includes("tool-results/"))
    ).toBe(true);
    expect(detail!.sampleEvents.length).toBe(4);
  });

  it("prunes subagent & tool-result bloat while keeping main transcripts, custom titles, and memory intact", async () => {
    const claudeDir = await makeClaudeFixture();
    const projWebDir = path.join(
      claudeDir,
      "projects",
      "-Users-dev-projects-acme-web"
    );

    const res = deleteClaudeSessions(claudeDir, [SID_A, SID_B], {
      mode: "prune_bloat",
      createBackup: true,
    });

    expect(res.deletedIds).toEqual([SID_A, SID_B]);
    expect(res.bytesFreed).toBeGreaterThan(20_000);
    expect(res.backupPath).not.toBeNull();

    // Bloat dirs + legacy root agent-*.jsonl removed
    expect(fs.existsSync(path.join(projWebDir, SID_A, "subagents"))).toBe(false);
    expect(fs.existsSync(path.join(projWebDir, SID_A, "tool-results"))).toBe(
      false
    );
    expect(fs.existsSync(path.join(projWebDir, SID_A, "workflows"))).toBe(false);
    expect(fs.existsSync(path.join(projWebDir, "agent-legacy01.jsonl"))).toBe(
      false
    );

    // Main transcripts, custom-title.json, file-history, session-env, history.jsonl, and memory/ SURVIVE
    expect(fs.existsSync(path.join(projWebDir, `${SID_A}.jsonl`))).toBe(true);
    expect(
      fs.existsSync(path.join(projWebDir, SID_A, "custom-title.json"))
    ).toBe(true);
    expect(fs.existsSync(path.join(claudeDir, "file-history", SID_A))).toBe(
      true
    );
    expect(fs.existsSync(path.join(claudeDir, "session-env", SID_A))).toBe(true);
    expect(fs.existsSync(path.join(projWebDir, "memory", "MEMORY.md"))).toBe(
      true
    );

    const after = scanClaudeCode(claudeDir);
    expect(after.sessions.length).toBe(3);
    const aAfter = after.sessions.find((s) => s.id === SID_A);
    expect(aAfter?.bloatBytes).toBe(0);
    expect(aAfter?.title).toBe("Passkey enrollment & rate limiting audit");
  });

  it("performs full per-session cleanup, updates sessions-index.json & history.jsonl, and NEVER touches memory/", async () => {
    const claudeDir = await makeClaudeFixture();
    const projWebDir = path.join(
      claudeDir,
      "projects",
      "-Users-dev-projects-acme-web"
    );

    const res = deleteClaudeSessions(claudeDir, [SID_A, SID_B], {
      mode: "delete",
      createBackup: true,
      cleanHistoryJsonl: true,
    });

    expect(res.deletedIds).toEqual([SID_A, SID_B]);
    expect(res.backupPath).not.toBeNull();
    expect(res.filesRemoved).toBeGreaterThan(5);

    // Session files and companion dirs removed
    expect(fs.existsSync(path.join(projWebDir, `${SID_A}.jsonl`))).toBe(false);
    expect(fs.existsSync(path.join(projWebDir, SID_A))).toBe(false);
    expect(fs.existsSync(path.join(projWebDir, `${SID_B}.jsonl`))).toBe(false);
    expect(fs.existsSync(path.join(projWebDir, "agent-legacy01.jsonl"))).toBe(
      false
    );
    expect(fs.existsSync(path.join(claudeDir, "file-history", SID_A))).toBe(
      false
    );
    expect(fs.existsSync(path.join(claudeDir, "session-env", SID_A))).toBe(
      false
    );
    expect(fs.existsSync(path.join(claudeDir, "tasks", SID_A))).toBe(false);
    expect(fs.existsSync(path.join(claudeDir, "debug", `${SID_A}.txt`))).toBe(
      false
    );
    expect(
      fs.existsSync(path.join(claudeDir, "todos", `${SID_A}-agent-sub001.json`))
    ).toBe(false);

    // sessions-index.json updated cleanly
    const idx = JSON.parse(
      fs.readFileSync(path.join(projWebDir, "sessions-index.json"), "utf8")
    ) as { entries: Array<{ sessionId: string }> };
    expect(idx.entries.length).toBe(0);

    // history.jsonl removed SID_A and SID_B but kept SID_C
    const histLines = fs
      .readFileSync(path.join(claudeDir, "history.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { sessionId: string });
    expect(histLines.some((l) => l.sessionId === SID_A)).toBe(false);
    expect(histLines.some((l) => l.sessionId === SID_B)).toBe(false);
    expect(histLines.some((l) => l.sessionId === SID_C)).toBe(true);

    // CRITICAL: memory/ directory and MEMORY.md are untouched even though 0 sessions remain in projWebDir
    expect(fs.existsSync(path.join(projWebDir, "memory", "MEMORY.md"))).toBe(
      true
    );
    expect(
      fs.readFileSync(path.join(projWebDir, "memory", "MEMORY.md"), "utf8")
    ).toContain("Always run pnpm typecheck");
  });

  it("blocks deleting or pruning actively locked Claude sessions while allowing idle sessions", async () => {
    const claudeDir = await makeClaudeFixture();
    const sessionsLockDir = path.join(claudeDir, "sessions");
    fs.mkdirSync(sessionsLockDir, { recursive: true });

    // Lock SID_A with current live process PID, and write a stale dead-PID lock for SID_B
    fs.writeFileSync(
      path.join(sessionsLockDir, `${process.pid}.json`),
      JSON.stringify({
        pid: process.pid,
        sessionId: SID_A,
        cwd: "/Users/dev/projects/acme-web",
        status: "running",
      }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(sessionsLockDir, "99999999.json"),
      JSON.stringify({
        pid: 99999999,
        sessionId: SID_B,
        cwd: "/Users/dev/projects/acme-web",
        status: "running",
      }),
      "utf8"
    );

    const detected = detectRunningClaude(claudeDir);
    expect(detected.activeSessionIds.has(SID_A)).toBe(true);
    expect(detected.activeSessionIds.has(SID_B)).toBe(false);

    // Active session is blocked in both delete and prune_bloat modes
    expect(() =>
      deleteClaudeSessions(claudeDir, [SID_A], { mode: "delete" })
    ).toThrow(/active Claude Code session/i);
    expect(() =>
      deleteClaudeSessions(claudeDir, [SID_A], { mode: "prune_bloat" })
    ).toThrow(/active Claude Code session/i);

    // Idle session SID_C succeeds without force override
    const idleRes = deleteClaudeSessions(claudeDir, [SID_C], {
      mode: "delete",
      createBackup: false,
    });
    expect(idleRes.deletedIds).toEqual([SID_C]);
  });

  it("executes all 5 Claude maintenance actions and manages Claude backups safely", async () => {
    const claudeDir = await makeClaudeFixture();

    // Mark SID_A as live so claude_prune_all_bloat skips it automatically
    const sessionsLockDir = path.join(claudeDir, "sessions");
    fs.mkdirSync(sessionsLockDir, { recursive: true });
    fs.writeFileSync(
      path.join(sessionsLockDir, `${process.pid}.json`),
      JSON.stringify({ pid: process.pid, sessionId: SID_A }),
      "utf8"
    );

    const pruneAll = runClaudeMaintenance(claudeDir, {
      action: "claude_prune_all_bloat",
      createBackup: true,
    });
    expect(pruneAll.bytesFreed).toBeGreaterThan(0);
    expect(pruneAll.backupPath).not.toBeNull();
    // Live SID_A bloat still intact, while idle SID_B & SID_C bloat pruned
    const midScan = scanClaudeCode(claudeDir);
    expect(midScan.sessions.find((s) => s.id === SID_A)?.bloatBytes).toBeGreaterThan(0);
    expect(midScan.sessions.find((s) => s.id === SID_C)?.bloatBytes).toBe(0);

    const envRes = runClaudeMaintenance(claudeDir, {
      action: "claude_purge_orphaned_env",
    });
    expect(envRes.itemsRemoved).toBe(2);

    const fhRes = runClaudeMaintenance(claudeDir, {
      action: "claude_purge_orphaned_file_history",
      createBackup: true,
    });
    expect(fhRes.itemsRemoved).toBe(1);

    const histRes = runClaudeMaintenance(claudeDir, {
      action: "claude_purge_orphaned_history",
      createBackup: true,
    });
    expect(histRes.itemsRemoved).toBe(2);

    const cacheRes = runClaudeMaintenance(claudeDir, {
      action: "claude_purge_aux_caches",
    });
    expect(cacheRes.itemsRemoved).toBeGreaterThanOrEqual(3);
    expect(cacheRes.bytesFreed).toBeGreaterThan(0);

    const after = scanClaudeCode(claudeDir);
    expect(after.overview.orphanedSessionEnv.count).toBe(0);
    expect(after.overview.orphanedFileHistory.count).toBe(0);
    expect(after.overview.orphanedHistoryLines.count).toBe(0);
    expect(after.overview.auxCacheBytes.total).toBe(0);
    // Live session artifacts & memory/ remain intact
    expect(fs.existsSync(path.join(claudeDir, "session-env", SID_A))).toBe(true);
    expect(fs.existsSync(path.join(claudeDir, "file-history", SID_A))).toBe(true);
    expect(
      fs.existsSync(
        path.join(
          claudeDir,
          "projects",
          "-Users-dev-projects-acme-web",
          "memory",
          "MEMORY.md"
        )
      )
    ).toBe(true);

    // Backups were recorded under .trajprune-backups/ and can be selectively deleted
    const backups = listBackups(claudeDir, "claude-code");
    expect(backups.length).toBeGreaterThanOrEqual(2);
    const delBackup = deleteBackups(claudeDir, [backups[0].name]);
    expect(delBackup.deletedNames).toEqual([backups[0].name]);
    expect(delBackup.bytesFreed).toBeGreaterThan(0);

    // Clean remaining backups -> removes root dir cleanly
    const remaining = listBackups(claudeDir, "claude-code").map((b) => b.name);
    deleteBackups(claudeDir, remaining);
    expect(fs.existsSync(path.join(claudeDir, BACKUPS_DIR_NAME))).toBe(false);
  });

  it("integrates cleanly with unified scanner.ts without requiring OpenCode data", async () => {
    const emptyOpencodeDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "ac-empty-oc-")
    );
    tempDirs.push(emptyOpencodeDir);
    const claudeDir = await makeClaudeFixture();

    const unified = await scanWorkspace(emptyOpencodeDir, claudeDir);
    expect(unified.agents.opencode.sessionCount).toBe(0);
    expect(unified.agents["claude-code"].sessionCount).toBe(3);
    expect(unified.sessions.length).toBe(3);

    const peek = await peekSession(
      emptyOpencodeDir,
      `claude-jsonl:${SID_A}`,
      claudeDir
    );
    expect(peek?.summary.id).toBe(SID_A);

    const pruneRes = await deleteSessions(
      emptyOpencodeDir,
      {
        keys: [`claude-jsonl:${SID_A}`],
        mode: "prune_bloat",
        createBackup: false,
      },
      claudeDir
    );
    expect(pruneRes.mode).toBe("prune_bloat");
    expect(pruneRes.claudeBytesFreed).toBeGreaterThan(0);

    const maintRes = await runMaintenance(
      emptyOpencodeDir,
      { action: "claude_purge_orphaned_env" },
      claudeDir
    );
    expect(maintRes.itemsRemoved).toBe(2);
  });

  it("rejects path-traversal session IDs in parseSessionKey, peekClaudeSession, and deleteClaudeSessions", async () => {
    const claudeDir = await makeClaudeFixture();

    expect(parseSessionKey("claude-jsonl:../../etc/passwd")).toBeNull();
    expect(parseSessionKey("claude-jsonl:nested/id")).toBeNull();

    const peekBad = await peekClaudeSession(claudeDir, "../settings");
    expect(peekBad).toBeNull();

    const delBad = deleteClaudeSessions(claudeDir, ["../../etc/passwd", "a/b"], {
      mode: "delete",
      createBackup: false,
    });
    expect(delBad.deletedIds).toEqual([]);
    expect(delBad.warnings.length).toBe(2);
  });

  it("cross-references Claude Desktop claude-code-sessions metadata for archived sessions", async () => {
    const claudeDir = await makeClaudeFixture();
    const desktopDir = path.join(claudeDir, "claude-code-sessions", "org-1", "env-1");
    fs.mkdirSync(desktopDir, { recursive: true });

    const archivedAtMs = 1795600000000;
    fs.writeFileSync(
      path.join(desktopDir, "local_session_archived.json"),
      JSON.stringify({
        sessionId: "local_session_archived",
        cliSessionId: SID_B,
        priorCliSessionIds: [SID_C],
        isArchived: true,
        archivedAt: archivedAtMs,
        lastActivityAt: archivedAtMs,
        title: "Archived Desktop Code Session",
      })
    );
    fs.writeFileSync(
      path.join(desktopDir, "local_session_active.json"),
      JSON.stringify({
        sessionId: "local_session_active",
        cliSessionId: SID_A,
        isArchived: false,
        lastActivityAt: 1795700000000,
      })
    );

    const { overview, sessions } = scanClaudeCode(claudeDir);
    expect(overview.archivedCount).toBe(2);

    const sA = sessions.find((s) => s.id === SID_A)!;
    const sB = sessions.find((s) => s.id === SID_B)!;
    const sC = sessions.find((s) => s.id === SID_C)!;
    expect(sA.timeArchived).toBeNull();
    expect(sB.timeArchived).toBe(archivedAtMs);
    expect(sC.timeArchived).toBe(archivedAtMs);

    const peekB = await peekClaudeSession(claudeDir, SID_B);
    expect(peekB?.summary.timeArchived).toBe(archivedAtMs);
  });

  it("scans, peeks, deletes, and restores standalone Claude Desktop local_*.json archived sessions and archived-sessions.idx", async () => {
    const claudeDir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-desk-only-"));
    tempDirs.push(claudeDir);
    const envDir = path.join(
      claudeDir,
      "claude-code-sessions",
      "org-3p",
      "env-default"
    );
    fs.mkdirSync(envDir, { recursive: true });

    const deskArchId = "local_8d70ae62-ee4b-422e-8404-0f166b9298a2";
    const deskIdxOnlyId = "local_66f614f6-8e7f-494e-8c9b-dfefeb70a8a3";
    const deskActiveId = "local_5c683465-3485-4227-937d-5334f4e78bf2";

    fs.writeFileSync(
      path.join(envDir, "archived-sessions.idx"),
      JSON.stringify({ v: 1, archived: [deskArchId, deskIdxOnlyId] })
    );
    fs.writeFileSync(
      path.join(envDir, `${deskArchId}.json`),
      JSON.stringify({
        sessionId: deskArchId,
        cliSessionId: "ce5eca6f-88b0-48e2-975c-6dc525516679",
        isArchived: true,
        createdAt: 1797219242293,
        lastActivityAt: 1797219444096,
        model: "claude-opus-5-5",
        title: "TodoList All/Open/Done filter",
        cwd: "/Users/dev/projects/Todo02A",
        postTurnSummary: {
          status_category: "completed",
          status_detail: "added status filter",
        },
      })
    );
    // Archived solely via archived-sessions.idx (isArchived omitted)
    fs.writeFileSync(
      path.join(envDir, `${deskIdxOnlyId}.json`),
      JSON.stringify({
        sessionId: deskIdxOnlyId,
        cliSessionId: "0a64e18d-965c-4095-ad33-800cdecafde4",
        createdAt: 1797218934833,
        lastActivityAt: 1797219086077,
        title: "To-do list search filter",
        cwd: "/Users/dev/projects/Todo01A",
      })
    );
    fs.writeFileSync(
      path.join(envDir, `${deskActiveId}.json`),
      JSON.stringify({
        sessionId: deskActiveId,
        cliSessionId: "5cb85e68-5c70-4b46-8820-6a61cb2af4d1",
        isArchived: false,
        createdAt: 1797220000000,
        lastActivityAt: 1797220100000,
        title: "Active Desktop session",
        cwd: "/Users/dev/projects/active",
      })
    );

    const scanned = scanClaudeCode(claudeDir);
    expect(scanned.overview.exists).toBe(true);
    expect(scanned.overview.sessionCount).toBe(3);
    expect(scanned.overview.archivedCount).toBe(2);

    const arch = scanned.sessions.find((s) => s.id === deskArchId)!;
    expect(arch.title).toBe("TodoList All/Open/Done filter");
    expect(arch.timeArchived).toBe(1797219444096);
    expect(arch.directory).toBe("/Users/dev/projects/Todo02A");
    expect(arch.model).toBe("claude-opus-5-5");

    const idxOnly = scanned.sessions.find((s) => s.id === deskIdxOnlyId)!;
    expect(idxOnly.timeArchived).toBe(1797219086077);

    const active = scanned.sessions.find((s) => s.id === deskActiveId)!;
    expect(active.timeArchived).toBeNull();

    // Peek standalone Desktop session
    const detail = await peekClaudeSession(claudeDir, deskArchId);
    expect(detail).not.toBeNull();
    expect(detail!.messages.length).toBe(1);
    expect(detail!.messages[0].parts[0].text).toContain("added status filter");
    expect(detail!.storagePaths.some((p) => p.endsWith("archived-sessions.idx"))).toBe(true);

    // Delete standalone Desktop archived session: removes JSON + scrubs archived-sessions.idx + creates backup
    const del = deleteClaudeSessions(claudeDir, [deskArchId], {
      mode: "delete",
      createBackup: true,
    });
    expect(del.deletedIds).toEqual([deskArchId]);
    expect(del.backupPath).not.toBeNull();
    expect(fs.existsSync(path.join(envDir, `${deskArchId}.json`))).toBe(false);

    const idxAfter = JSON.parse(
      fs.readFileSync(path.join(envDir, "archived-sessions.idx"), "utf8")
    ) as { archived: string[] };
    expect(idxAfter.archived).toEqual([deskIdxOnlyId]);

    // Restore backup brings back both the deleted JSON and original archived-sessions.idx
    const restored = await restoreAgentBackup(
      claudeDir,
      { agent: "claude-code", name: path.basename(del.backupPath!) },
      claudeDir
    );
    expect(restored.filesRestored).toBeGreaterThanOrEqual(2);
    expect(fs.existsSync(path.join(envDir, `${deskArchId}.json`))).toBe(true);

    const afterRestore = scanClaudeCode(claudeDir);
    expect(afterRestore.overview.sessionCount).toBe(3);
    expect(afterRestore.overview.archivedCount).toBe(2);
  });
});
