import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  deletePiSessions,
  normalizePiAgentDir,
  peekPiSession,
  runPiMaintenance,
  scanPi,
} from "../src/server/adapters/pi.js";
import { createPiDemoFixture } from "../src/server/fixtures.js";
import { deleteBackups } from "../src/server/safety.js";

const tmpDirs: string[] = [];

function makeTempDir(prefix = "trajprune-pi-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  delete process.env.PI_SESSION_ID;
  delete process.env.PI_SESSION_FILE;
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

const S1_ID = "019b1111-1111-7111-8111-111111111111";
const S2_ID = "019b2222-2222-7222-8222-222222222222";
const S3_ID = "019b3333-3333-7333-8333-333333333333";

describe("Pi coding agent adapter", () => {
  it("scans v2/v3 tree sessions, branches, compactions, forks, tokens/costs, empty dirs, and debug logs", async () => {
    const dir = makeTempDir();
    const fixedNow = new Date("2026-12-18T12:00:00Z").getTime();
    await createPiDemoFixture(dir, fixedNow);

    const { overview, sessions } = scanPi(dir);
    expect(overview.exists).toBe(true);
    expect(overview.sessionCount).toBe(3);
    expect(overview.projectDirCount).toBe(4);
    expect(overview.emptyProjectDirCount).toBe(1);
    expect(overview.branchedSessionCount).toBe(1);
    expect(overview.compactedSessionCount).toBe(1);
    expect(overview.forkedSessionCount).toBe(1);
    expect(overview.sessionsDirBytes).toBeGreaterThan(0);
    expect(overview.debugLogBytes).toBeGreaterThan(0);
    expect(overview.packagesAndBinBytes).toBeGreaterThanOrEqual(8192);

    const s1 = sessions.find((s) => s.id === S1_ID)!;
    expect(s1).toBeDefined();
    expect(s1.agent).toBe("pi");
    expect(s1.source).toBe("pi-jsonl");
    expect(s1.title).toBe("Implement zero-copy NDJSON stream parser");
    expect(s1.directory).toBe("/Users/dev/projects/acme-web");
    expect(s1.version).toBe("3");
    expect(s1.model).toBe("anthropic/claude-opus-4-5");
    expect(s1.hasDiff).toBe(true);
    expect(s1.originator).toContain("2 branches");
    expect(s1.originator).toContain("1 compact");
    // Input tokens include input + cacheRead + cacheWrite across assistant + usage entries
    expect(s1.tokensInput).toBe(1800 + 12000 + 9400 + 6200 + 1100);
    // Output tokens do NOT double-count reasoning (already included in output)
    expect(s1.tokensOutput).toBe(320 + 1250);
    expect(s1.tokensReasoning).toBe(420);
    expect(s1.cost).toBeCloseTo(0.0102 + 0.0036 + 0.087, 5);

    const s2 = sessions.find((s) => s.id === S2_ID)!;
    expect(s2).toBeDefined();
    expect(s2.threadKind).toBe("fork");
    expect(s2.isSubagent).toBe(false);
    expect(s2.originator).toBe("fork");
    expect(s2.model).toBe("openai/gpt-5.2-codex");

    const s3 = sessions.find((s) => s.id === S3_ID)!;
    expect(s3).toBeDefined();
    expect(s3.version).toBe("2");
    expect(s3.title).toContain("Profile KV-cache paging overhead");
    expect(s3.directory).toBe("/Users/dev/projects/deep-swe");
  });

  it("normalizes ~/.pi parent dir, handles custom settings.json sessionDir, v1 legacy files, and ignores non-session JSONL", () => {
    const piHome = makeTempDir("trajprune-pi-parent-");
    const agentDir = path.join(piHome, "agent");
    const customDir = path.join(piHome, "custom-sessions");
    const encodedDir = path.join(agentDir, "sessions", "--Users-dev-legacy-app--");
    fs.mkdirSync(encodedDir, { recursive: true });
    fs.mkdirSync(customDir, { recursive: true });

    fs.writeFileSync(
      path.join(agentDir, "settings.json"),
      JSON.stringify({ sessionDir: customDir }),
      "utf8"
    );

    // Legacy v1 linear session with omitted cwd (should decode folder fallback)
    const v1Id = "legacy-v1-session-001";
    fs.writeFileSync(
      path.join(encodedDir, `2025-11-01T08-00-00-000Z_${v1Id}.jsonl`),
      [
        JSON.stringify({
          type: "session",
          id: v1Id,
          timestamp: "2025-11-01T08:00:00.000Z",
          cwd: "",
        }),
        JSON.stringify({
          type: "message",
          timestamp: "2025-11-01T08:00:02.000Z",
          message: { role: "user", content: "Legacy v1 prompt" },
        }),
        JSON.stringify({
          type: "message",
          timestamp: "2025-11-01T08:00:05.000Z",
          message: {
            role: "assistant",
            content: [{ type: "text", text: "Legacy v1 answer" }],
            provider: "anthropic",
            model: "claude-sonnet-4",
          },
        }),
      ].join("\n") + "\n",
      "utf8"
    );

    // Flat session in custom sessionDir
    const customId = "custom-flat-session-002";
    fs.writeFileSync(
      path.join(customDir, `2026-12-10T10-00-00-000Z_${customId}.jsonl`),
      [
        JSON.stringify({
          type: "session",
          version: 3,
          id: customId,
          timestamp: "2026-12-10T10:00:00.000Z",
          cwd: "/Users/dev/custom-proj",
        }),
        JSON.stringify({
          type: "message",
          id: "m1",
          parentId: null,
          timestamp: "2026-12-10T10:00:01.000Z",
          message: { role: "user", content: "Custom sessionDir prompt" },
        }),
      ].join("\n") + "\n",
      "utf8"
    );

    // Non-session JSONL file should be ignored cleanly
    fs.writeFileSync(
      path.join(customDir, "not-a-session.jsonl"),
      JSON.stringify({ foo: "bar" }) + "\n",
      "utf8"
    );

    expect(normalizePiAgentDir(piHome)).toBe(agentDir);
    const { overview, sessions } = scanPi(piHome);
    expect(overview.dataDir).toBe(agentDir);
    expect(overview.sessionCount).toBe(2);

    const v1 = sessions.find((s) => s.id === v1Id)!;
    expect(v1.version).toBe("1");
    expect(v1.directory).toBe("/Users/dev/legacy/app");
    expect(v1.title).toBe("Legacy v1 prompt");

    const v1Peek = peekPiSession(piHome, v1Id);
    expect(v1Peek?.messages.length).toBe(2);

    const custom = sessions.find((s) => s.id === customId)!;
    expect(custom.directory).toBe("/Users/dev/custom-proj");
  });

  it("peeks active tree branch without abandoned branch noise, matches toolResult, and extracts edit diffs", async () => {
    const dir = makeTempDir();
    await createPiDemoFixture(dir, new Date("2026-12-18T12:00:00Z").getTime());

    const detail = peekPiSession(dir, S1_ID);
    expect(detail).not.toBeNull();
    expect(detail!.summary.id).toBe(S1_ID);

    // Active branch should NOT contain the abandoned branch text ("Attempt 1")
    const allText = detail!.messages
      .flatMap((m) => m.parts.map((p) => p.text ?? ""))
      .join("\n");
    expect(allText).not.toContain("Attempt 1");
    expect(allText).toContain("Abandoned naive Buffer.toString()");
    expect(allText).toContain("Compaction");
    expect(allText).toContain("StringDecoder('utf8')");

    // Assistant message has reasoning + tool call matched with toolResult + text
    const asst = detail!.messages.find((m) => m.role === "assistant");
    expect(asst).toBeDefined();
    expect(asst!.parts.some((p) => p.type === "reasoning")).toBe(true);
    const editTool = asst!.parts.find(
      (p) => p.type === "tool" && p.toolName === "edit"
    );
    expect(editTool).toBeDefined();
    expect(editTool!.toolStatus).toBe("completed");
    expect(editTool!.toolOutput).toContain("Successfully replaced text");

    // Extracted edit diff
    expect(detail!.diffs.length).toBe(1);
    expect(detail!.diffs[0].file).toBe("src/stream/ndjson.ts");
    expect(detail!.diffs[0].before).toContain("toString('utf8')");
    expect(detail!.diffs[0].after).toContain("decoder.write(chunk)");

    // Tree metadata & bookmarks reported
    const treeSample = detail!.sampleEvents.find((e) => e.type === "tree");
    expect(treeSample?.preview).toContain("1 entries on alternate/abandoned");
    expect(
      detail!.sampleEvents.some((e) => e.type === "labels" && e.preview.includes("decoder-fix"))
    ).toBe(true);

    // Forked session peek includes `! bash` execution & parentSession lineage
    const detail2 = peekPiSession(dir, S2_ID);
    expect(detail2).not.toBeNull();
    expect(
      detail2!.messages.some((m) =>
        m.parts.some((p) => p.type === "tool" && p.toolName === "! bash")
      )
    ).toBe(true);
    expect(
      detail2!.sampleEvents.some((e) => e.type === "parentSession")
    ).toBe(true);

    // Reject path traversal
    expect(peekPiSession(dir, "../settings.json")).toBeNull();
  });

  it("blocks deleting active PI_SESSION_ID unless forced, backs up cleanly, removes empty project folder, and protects config/packages", async () => {
    const dir = makeTempDir();
    await createPiDemoFixture(dir, new Date("2026-12-18T12:00:00Z").getTime());

    // Live session protection via PI_SESSION_ID
    process.env.PI_SESSION_ID = S1_ID;
    const liveScan = scanPi(dir);
    expect(liveScan.overview.activeSessionIds).toContain(S1_ID);
    expect(() =>
      deletePiSessions(dir, [S1_ID], { createBackup: false })
    ).toThrow(/active/i);

    delete process.env.PI_SESSION_ID;

    // Delete S1 with backup
    const del = deletePiSessions(dir, [S1_ID], {
      createBackup: true,
      forceWhileRunning: true,
    });
    expect(del.deletedIds).toEqual([S1_ID]);
    expect(del.filesRemoved).toBe(1);
    expect(del.bytesFreed).toBeGreaterThan(0);
    expect(del.backupPath).not.toBeNull();
    expect(fs.existsSync(del.backupPath!)).toBe(true);

    // Parent --Users-dev-projects-acme-web-- dir should be auto-removed since it's now empty
    expect(
      fs.existsSync(
        path.join(dir, "sessions", "--Users-dev-projects-acme-web--")
      )
    ).toBe(false);

    // Protected files & directories MUST remain completely untouched
    expect(fs.existsSync(path.join(dir, "auth.json"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "settings.json"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "models-store.json"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "bin", "rg"))).toBe(true);
    expect(
      fs.existsSync(path.join(dir, "git", "github.com", "example", "ext", "README.md"))
    ).toBe(true);
    expect(fs.existsSync(path.join(dir, "extensions", "helper.ts"))).toBe(true);

    // Forked S2 MUST NOT have been auto-deleted when S1 was deleted
    const afterDel = scanPi(dir);
    expect(afterDel.overview.sessionCount).toBe(2);
    expect(afterDel.sessions.some((s) => s.id === S2_ID)).toBe(true);
    expect(afterDel.overview.backups.length).toBe(1);

    // Backup cleanup
    const bRes = deleteBackups(dir, [afterDel.overview.backups[0].name]);
    expect(bRes.deletedNames.length).toBe(1);
    expect(scanPi(dir).overview.backups.length).toBe(0);
  });

  it("runs pi_purge_empty_dirs and pi_purge_debug_log safely without touching sessions or protected files", async () => {
    const dir = makeTempDir();
    await createPiDemoFixture(dir, new Date("2026-12-18T12:00:00Z").getTime());

    const emptyRes = runPiMaintenance(dir, { action: "pi_purge_empty_dirs" });
    expect(emptyRes.itemsRemoved).toBe(1);
    expect(
      fs.existsSync(
        path.join(dir, "sessions", "--Users-dev-projects-archived-scratch--")
      )
    ).toBe(false);

    const logRes = runPiMaintenance(dir, { action: "pi_purge_debug_log" });
    expect(logRes.itemsRemoved).toBe(1);
    expect(logRes.bytesFreed).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(dir, "pi-debug.log"))).toBe(false);

    const after = scanPi(dir);
    expect(after.overview.sessionCount).toBe(3);
    expect(after.overview.emptyProjectDirCount).toBe(0);
    expect(after.overview.debugLogBytes).toBe(0);
    expect(fs.existsSync(path.join(dir, "auth.json"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "bin", "rg"))).toBe(true);
  });
});
