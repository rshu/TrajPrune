import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { openSqlite } from "./sqlite-driver.js";

const DAY_MS = 24 * 60 * 60 * 1000;

function writeJson(filePath: string, data: unknown) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
}

/**
 * Generates a realistic multi-generation OpenCode data directory containing:
 * - Early 1.x loose JSON sessions (storage/session, message, part, session_diff, project)
 * - Later 1.x SQLite v1 sessions (session, message, part, project, todo)
 * - 2.x SQLite v2 sessions (session_v2, session_message, session_part, event, kv)
 * - Cross-generation duplicates (migrated 1.x sessions also present in 2.x)
 * - Parent + subagent session hierarchies
 * - Orphaned `event` rows & runtime logs
 */
export async function createDemoFixture(
  targetDir: string,
  nowMs = Date.now()
): Promise<string> {
  fs.mkdirSync(targetDir, { recursive: true });

  const ts = (daysAgo: number, hourOffset = 0) =>
    nowMs - daysAgo * DAY_MS + hourOffset * 3600 * 1000;

  // Pick dates anchored to "Dec 1 – Dec 15" if near Dec 2026, or relative dates
  const year = new Date(nowMs).getFullYear();
  const dec1 = new Date(year, 11, 1, 10, 0, 0).getTime();
  const dec5 = new Date(year, 11, 5, 14, 30, 0).getTime();
  const dec12 = new Date(year, 11, 12, 16, 45, 0).getTime();
  const dec15 = new Date(year, 11, 15, 19, 15, 0).getTime();

  const projWeb = "proj_webapp_01";
  const projApi = "proj_rustapi_02";
  const projMl = "proj_deepswe_03";

  // ---------------------------------------------------------------------------
  // 1. Early 1.x Loose JSON Storage (~/.local/share/opencode/storage/)
  // ---------------------------------------------------------------------------
  const storageDir = path.join(targetDir, "storage");

  writeJson(path.join(storageDir, "project", `${projWeb}.json`), {
    id: projWeb,
    worktree: "/Users/dev/projects/acme-web",
  });
  writeJson(path.join(storageDir, "project", `${projApi}.json`), {
    id: projApi,
    worktree: "/Users/dev/projects/billing-api",
  });

  // 1a. Pure Early 1.x JSON session (45 days old)
  const jsonOnlyId = "ses_1x_json_legacy_001";
  writeJson(
    path.join(storageDir, "session", projWeb, `${jsonOnlyId}.json`),
    {
      id: jsonOnlyId,
      projectID: projWeb,
      parentID: null,
      slug: "tailwind-dark-mode-fix",
      directory: "/Users/dev/projects/acme-web",
      title: "Fix Tailwind dark mode flash on SSR hydration",
      version: "1.0.14",
      time: { created: ts(46), updated: ts(45) },
    }
  );
  writeJson(
    path.join(storageDir, "message", jsonOnlyId, "msg_j1_01.json"),
    {
      id: "msg_j1_01",
      sessionID: jsonOnlyId,
      role: "user",
      time: { created: ts(46) },
    }
  );
  writeJson(path.join(storageDir, "part", "msg_j1_01", "prt_j1_01.json"), {
    id: "prt_j1_01",
    sessionID: jsonOnlyId,
    messageID: "msg_j1_01",
    type: "text",
    text: "Our Next.js app flashes light mode for 200ms before hydration. Can you inspect layout.tsx and add a blocking theme script?",
  });
  writeJson(
    path.join(storageDir, "message", jsonOnlyId, "msg_j1_02.json"),
    {
      id: "msg_j1_02",
      sessionID: jsonOnlyId,
      role: "assistant",
      providerID: "anthropic",
      modelID: "claude-sonnet-4",
      time: { created: ts(45, -1) },
    }
  );
  writeJson(path.join(storageDir, "part", "msg_j1_02", "prt_j1_02a.json"), {
    id: "prt_j1_02a",
    sessionID: jsonOnlyId,
    messageID: "msg_j1_02",
    type: "reasoning",
    text: "Checking layout.tsx and globals.css to avoid hydration mismatch with suppressHydrationWarning on <html>.",
  });
  writeJson(path.join(storageDir, "part", "msg_j1_02", "prt_j1_02b.json"), {
    id: "prt_j1_02b",
    sessionID: jsonOnlyId,
    messageID: "msg_j1_02",
    type: "tool_use",
    tool: "edit",
    state: {
      status: "completed",
      input: { filePath: "src/app/layout.tsx" },
      output: "Updated src/app/layout.tsx (+14, -2)",
    },
  });
  writeJson(path.join(storageDir, "part", "msg_j1_02", "prt_j1_02c.json"), {
    id: "prt_j1_02c",
    sessionID: jsonOnlyId,
    messageID: "msg_j1_02",
    type: "text",
    text: "Added an inline theme init script in `<head>` and `suppressHydrationWarning` on `<html>`. Verified zero flash across reloads.",
  });
  writeJson(path.join(storageDir, "session_diff", `${jsonOnlyId}.json`), {
    "src/app/layout.tsx": {
      additions: 14,
      deletions: 2,
      before: "<html lang=\"en\">",
      after: "<html lang=\"en\" suppressHydrationWarning>",
    },
  });

  // 1b. Early 1.x JSON session ALSO migrated to SQLite v1 & v2 (duplicate!)
  const migratedId = "ses_migrated_stripe_002";
  writeJson(
    path.join(storageDir, "session", projApi, `${migratedId}.json`),
    {
      id: migratedId,
      projectID: projApi,
      slug: "stripe-webhook-retry",
      directory: "/Users/dev/projects/billing-api",
      title: "Idempotent Stripe webhook handler & retry queue",
      version: "1.1.8",
      time: { created: dec1 - DAY_MS, updated: dec5 },
    }
  );
  writeJson(
    path.join(storageDir, "message", migratedId, "msg_mig_01.json"),
    {
      id: "msg_mig_01",
      sessionID: migratedId,
      role: "user",
      time: { created: dec1 - DAY_MS },
    }
  );
  writeJson(path.join(storageDir, "part", "msg_mig_01", "prt_mig_01.json"), {
    id: "prt_mig_01",
    sessionID: migratedId,
    messageID: "msg_mig_01",
    type: "text",
    text: "Make our Stripe webhook processor idempotent using event_id deduplication in Postgres.",
  });
  writeJson(path.join(storageDir, "session_diff", `${migratedId}.json`), {
    "src/webhooks/stripe.rs": {
      additions: 64,
      deletions: 12,
      before: "async fn handle_webhook(evt: Event) -> Result<()>",
      after: "async fn handle_webhook(db: &PgPool, evt: Event) -> Result<()>",
    },
  });

  // 1c. Early 1.x JSON session from 90 days ago with large tool output
  const jsonHugeId = "ses_1x_json_logs_003";
  writeJson(
    path.join(storageDir, "session", projApi, `${jsonHugeId}.json`),
    {
      id: jsonHugeId,
      projectID: projApi,
      slug: "cargo-bench-flamegraph",
      directory: "/Users/dev/projects/billing-api",
      title: "Profile Cargo benchmark regression on invoice batching",
      version: "1.0.9",
      time: { created: ts(92), updated: ts(90) },
    }
  );
  writeJson(
    path.join(storageDir, "message", jsonHugeId, "msg_j3_01.json"),
    {
      id: "msg_j3_01",
      sessionID: jsonHugeId,
      role: "assistant",
      time: { created: ts(90) },
    }
  );
  writeJson(path.join(storageDir, "part", "msg_j3_01", "prt_j3_01.json"), {
    id: "prt_j3_01",
    sessionID: jsonHugeId,
    messageID: "msg_j3_01",
    type: "tool_use",
    tool: "bash",
    state: {
      status: "completed",
      input: { command: "cargo bench -- --nocapture" },
      output: "bench invoice_batch_10k ... 412.3ms\n".repeat(450),
    },
  });

  // ---------------------------------------------------------------------------
  // 2 & 3. SQLite Database (opencode.db with BOTH v1 and v2 tables!)
  // ---------------------------------------------------------------------------
  const dbPath = path.join(targetDir, "opencode.db");
  if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
  const db = await openSqlite(dbPath, { readonly: false, create: true });

  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE project (
        id TEXT PRIMARY KEY,
        worktree TEXT NOT NULL
      );

      CREATE TABLE kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      -- Later 1.x SQLite v1 tables
      CREATE TABLE session (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        parent_id TEXT,
        slug TEXT NOT NULL,
        directory TEXT NOT NULL,
        title TEXT NOT NULL,
        version TEXT NOT NULL,
        summary_diffs TEXT,
        cost REAL DEFAULT 0 NOT NULL,
        tokens_input INTEGER DEFAULT 0 NOT NULL,
        tokens_output INTEGER DEFAULT 0 NOT NULL,
        tokens_reasoning INTEGER DEFAULT 0 NOT NULL,
        model TEXT,
        time_created INTEGER NOT NULL,
        time_updated INTEGER NOT NULL,
        time_archived INTEGER
      );

      CREATE TABLE message (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        time_created INTEGER NOT NULL,
        time_updated INTEGER NOT NULL,
        data TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE
      );

      CREATE TABLE part (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        time_created INTEGER NOT NULL,
        time_updated INTEGER NOT NULL,
        data TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE
      );

      CREATE TABLE todo (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        content TEXT NOT NULL,
        status TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE
      );

      -- 2.x SQLite v2 tables
      CREATE TABLE session_v2 (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        parent_id TEXT,
        slug TEXT,
        directory TEXT,
        title TEXT,
        version TEXT,
        model TEXT,
        cost REAL DEFAULT 0,
        tokens_input INTEGER DEFAULT 0,
        tokens_output INTEGER DEFAULT 0,
        tokens_reasoning INTEGER DEFAULT 0,
        summary_diffs TEXT,
        time_created INTEGER NOT NULL,
        time_updated INTEGER NOT NULL,
        time_archived INTEGER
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
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        time_created INTEGER NOT NULL,
        data TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES session_v2(id) ON DELETE CASCADE
      );

      CREATE TABLE event (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        aggregate_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL,
        time_created INTEGER NOT NULL,
        data TEXT NOT NULL
      );

      CREATE INDEX idx_event_agg ON event(aggregate_id, seq);
    `);

    db.run(`INSERT INTO project VALUES (?, ?)`, projWeb, "/Users/dev/projects/acme-web");
    db.run(`INSERT INTO project VALUES (?, ?)`, projApi, "/Users/dev/projects/billing-api");
    db.run(`INSERT INTO project VALUES (?, ?)`, projMl, "/Users/dev/projects/deep-swe");
    db.run(`INSERT INTO kv VALUES ('migration.v1-v2', 'completed')`);

    // --- Later 1.x SQLite v1 sessions ---

    // 2a. Migrated duplicate in SQLite v1 (same ID as JSON + v2!)
    db.run(
      `INSERT INTO session VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      migratedId,
      projApi,
      "stripe-webhook-retry",
      "/Users/dev/projects/billing-api",
      "Idempotent Stripe webhook handler & retry queue",
      "1.18.31",
      JSON.stringify([
        { file: "src/webhooks/stripe.rs", additions: 64, deletions: 12 },
      ]),
      0.42,
      38200,
      4900,
      8100,
      "anthropic/claude-sonnet-4.5",
      dec1 - DAY_MS,
      dec5
    );
    db.run(
      `INSERT INTO message VALUES (?, ?, ?, ?, ?)`,
      "msg_v1_mig_1",
      migratedId,
      dec1 - DAY_MS,
      dec1 - DAY_MS,
      JSON.stringify({ role: "user" })
    );
    db.run(
      `INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)`,
      "prt_v1_mig_1",
      "msg_v1_mig_1",
      migratedId,
      dec1 - DAY_MS,
      dec1 - DAY_MS,
      JSON.stringify({
        type: "text",
        text: "Make our Stripe webhook processor idempotent using event_id deduplication in Postgres.",
      })
    );

    // 2b. Standalone Later 1.x SQLite session (parent + subagent, 22 days old)
    const v1ParentId = "ses_1x_sql_eval_010";
    const v1ChildId = "ses_1x_sql_eval_010_sub";
    db.run(
      `INSERT INTO session VALUES (?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      v1ParentId,
      projMl,
      "swe-bench-harness",
      "/Users/dev/projects/deep-swe",
      "Debug SWE-bench evaluation container timeout",
      "1.18.31",
      1.15,
      142000,
      18400,
      31000,
      "deepseek/deepseek-v4-pro",
      ts(24),
      ts(22)
    );
    db.run(
      `INSERT INTO message VALUES (?, ?, ?, ?, ?)`,
      "msg_v1_p1",
      v1ParentId,
      ts(24),
      ts(24),
      JSON.stringify({ role: "user" })
    );
    db.run(
      `INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)`,
      "prt_v1_p1",
      "msg_v1_p1",
      v1ParentId,
      ts(24),
      ts(24),
      JSON.stringify({
        type: "text",
        text: "Investigate why container teardown hangs after pytest completes in runner/docker_exec.py.",
      })
    );
    db.run(
      `INSERT INTO message VALUES (?, ?, ?, ?, ?)`,
      "msg_v1_p2",
      v1ParentId,
      ts(22),
      ts(22),
      JSON.stringify({
        role: "assistant",
        providerID: "deepseek",
        modelID: "deepseek-v4-pro",
      })
    );
    db.run(
      `INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)`,
      "prt_v1_p2a",
      "msg_v1_p2",
      v1ParentId,
      ts(22),
      ts(22),
      JSON.stringify({
        type: "reasoning",
        text: "Docker exec waits on lingering child processes holding stdout/stderr pipes open. Adding timeout + killpg cleanup resolves the hang.",
      })
    );
    db.run(
      `INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)`,
      "prt_v1_p2b",
      "msg_v1_p2",
      v1ParentId,
      ts(22),
      ts(22),
      JSON.stringify({
        type: "text",
        text: "Found orphaned background workers holding the PTY open. Switched runner cleanup to send SIGTERM to the process group before `docker rm -f`.",
      })
    );
    db.run(
      `INSERT INTO todo VALUES ('todo_1', ?, 'Add SIGTERM process-group cleanup', 'completed')`,
      v1ParentId
    );

    // Subagent of 2b
    db.run(
      `INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      v1ChildId,
      projMl,
      v1ParentId,
      "subagent-grep-docker",
      "/Users/dev/projects/deep-swe",
      "Subagent: scan runner/ for docker exec calls",
      "1.18.31",
      0.08,
      14000,
      2100,
      0,
      "deepseek/deepseek-flash",
      ts(23),
      ts(23)
    );
    db.run(
      `INSERT INTO message VALUES (?, ?, ?, ?, ?)`,
      "msg_v1_c1",
      v1ChildId,
      ts(23),
      ts(23),
      JSON.stringify({ role: "assistant" })
    );
    db.run(
      `INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)`,
      "prt_v1_c1",
      "msg_v1_c1",
      v1ChildId,
      ts(23),
      ts(23),
      JSON.stringify({
        type: "tool",
        tool: "grep",
        state: {
          status: "completed",
          input: { pattern: "docker exec" },
          output: "runner/docker_exec.py:84\nrunner/docker_exec.py:142\n".repeat(40),
        },
      })
    );

    // 2c. Archived 1.x SQLite session inside Dec 1 – Dec 15
    const v1ArchivedId = "ses_1x_sql_arch_011";
    db.run(
      `INSERT INTO session VALUES (?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
      v1ArchivedId,
      projWeb,
      "legacy-webpack-cleanup",
      "/Users/dev/projects/acme-web",
      "Remove deprecated Webpack 4 polyfills",
      "1.18.25",
      0.19,
      22000,
      3200,
      0,
      "openai/gpt-5",
      dec1,
      dec12,
      dec15
    );
    db.run(
      `INSERT INTO message VALUES (?, ?, ?, ?, ?)`,
      "msg_v1_a1",
      v1ArchivedId,
      dec12,
      dec12,
      JSON.stringify({ role: "user" })
    );
    db.run(
      `INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)`,
      "prt_v1_a1",
      "msg_v1_a1",
      v1ArchivedId,
      dec12,
      dec12,
      JSON.stringify({
        type: "text",
        text: "Audit package.json and remove leftover Node polyfills from our old Webpack 4 setup.",
      })
    );

    // --- 2.x SQLite v2 sessions ---

    // 3a. Migrated duplicate in v2 (dec 5)
    db.run(
      `INSERT INTO session_v2 VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      migratedId,
      projApi,
      "stripe-webhook-retry",
      "/Users/dev/projects/billing-api",
      "Idempotent Stripe webhook handler & retry queue",
      "2.1.0",
      JSON.stringify({ providerID: "anthropic", modelID: "claude-sonnet-4.5" }),
      0.42,
      38200,
      4900,
      8100,
      JSON.stringify([
        { file: "src/webhooks/stripe.rs", additions: 64, deletions: 12 },
      ]),
      dec1 - DAY_MS,
      dec5
    );
    db.run(
      `INSERT INTO session_message VALUES (?, ?, 'user', 1, ?, ?, ?)`,
      "msg_v2_mig_1",
      migratedId,
      dec1 - DAY_MS,
      dec1 - DAY_MS,
      JSON.stringify({
        text: "Make our Stripe webhook processor idempotent using event_id deduplication in Postgres.",
      })
    );
    db.run(
      `INSERT INTO session_message VALUES (?, ?, 'assistant', 2, ?, ?, ?)`,
      "msg_v2_mig_2",
      migratedId,
      dec5,
      dec5,
      JSON.stringify({
        content:
          "Added `stripe_events` table with `ON CONFLICT (event_id) DO NOTHING` inside the transaction before applying invoice updates.",
        model: { providerID: "anthropic", modelID: "claude-sonnet-4.5" },
      })
    );
    for (let i = 1; i <= 12; i++) {
      db.run(
        `INSERT INTO event (aggregate_id, seq, type, time_created, data) VALUES (?, ?, ?, ?, ?)`,
        migratedId,
        i,
        i % 2 === 0 ? "message.part.updated.1" : "message.updated.1",
        dec5 - (12 - i) * 1000,
        JSON.stringify({
          step: i,
          snapshot: "event stream delta ".repeat(35),
        })
      );
    }

    // 3b. Recent 2.x session (< 7 days: 2 days ago) with heavy event log & subagent
    const v2RecentId = "ses_2x_recent_auth_101";
    const v2RecentChildId = "ses_2x_recent_auth_101_sub";
    db.run(
      `INSERT INTO session_v2 VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      v2RecentId,
      projWeb,
      "passkey-webauthn-rollout",
      "/Users/dev/projects/acme-web",
      "Implement Passkey / WebAuthn sign-in flow",
      "2.3.1",
      JSON.stringify({ providerID: "google", modelID: "gemini-3.5-pro" }),
      0.88,
      94000,
      11500,
      24500,
      JSON.stringify([
        { file: "src/auth/webauthn.ts", additions: 142, deletions: 8 },
        { file: "src/components/PasskeyButton.tsx", additions: 58, deletions: 0 },
      ]),
      ts(3),
      ts(2)
    );
    db.run(
      `INSERT INTO session_message VALUES (?, ?, 'user', 1, ?, ?, ?)`,
      "msg_v2_r1",
      v2RecentId,
      ts(3),
      ts(3),
      JSON.stringify({
        text: "Add WebAuthn registration and assertion endpoints using @simplewebauthn/server, plus a Passkey login button.",
        files: ["src/auth/session.ts"],
      })
    );
    db.run(
      `INSERT INTO session_message VALUES (?, ?, 'assistant', 2, ?, ?, ?)`,
      "msg_v2_r2",
      v2RecentId,
      ts(2),
      ts(2),
      JSON.stringify({
        model: { providerID: "google", modelID: "gemini-3.5-pro" },
      })
    );
    db.run(
      `INSERT INTO session_part VALUES (?, ?, ?, ?, ?)`,
      "prt_v2_r2a",
      "msg_v2_r2",
      v2RecentId,
      ts(2, -1),
      JSON.stringify({
        type: "reasoning",
        text: "Store short-lived challenges in Redis with 5m TTL and bind RP ID + origin strictly from server config.",
      })
    );
    db.run(
      `INSERT INTO session_part VALUES (?, ?, ?, ?, ?)`,
      "prt_v2_r2b",
      "msg_v2_r2",
      v2RecentId,
      ts(2),
      JSON.stringify({
        type: "tool",
        tool: "bash",
        state: {
          status: "completed",
          input: { command: "pnpm test src/auth/webauthn.test.ts" },
          output: "✓ 14 tests passed (412ms)",
        },
      })
    );
    db.run(
      `INSERT INTO session_part VALUES (?, ?, ?, ?, ?)`,
      "prt_v2_r2c",
      "msg_v2_r2",
      v2RecentId,
      ts(2),
      JSON.stringify({
        type: "text",
        text: "Implemented registration + login challenge endpoints, credential counter verification, and UI passkey sign-in flow. All 14 auth unit tests pass.",
      })
    );
    // Simulate heavy event-sourcing bloat (180 streaming redraw events!)
    for (let i = 1; i <= 180; i++) {
      db.run(
        `INSERT INTO event (aggregate_id, seq, type, time_created, data) VALUES (?, ?, ?, ?, ?)`,
        v2RecentId,
        i,
        i % 5 === 0 ? "tool.state.updated.1" : "message.part.updated.1",
        ts(2) - (180 - i) * 500,
        JSON.stringify({
          seq: i,
          accumulatedText: "Streaming token redraw snapshot payload ".repeat(40),
        })
      );
    }

    // Subagent for v2RecentId
    db.run(
      `INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`,
      v2RecentChildId,
      projWeb,
      v2RecentId,
      "subagent-audit-csp",
      "/Users/dev/projects/acme-web",
      "Subagent: audit CSP headers for WebAuthn",
      "2.3.1",
      JSON.stringify({ providerID: "google", modelID: "gemini-3.5-flash" }),
      0.04,
      8200,
      1100,
      0,
      ts(2, -2),
      ts(2, -1)
    );
    db.run(
      `INSERT INTO session_message VALUES (?, ?, 'assistant', 1, ?, ?, ?)`,
      "msg_v2_rc1",
      v2RecentChildId,
      ts(2, -1),
      ts(2, -1),
      JSON.stringify({
        content: "Verified `PublicKeyCredential` works under existing CSP headers; no unsafe-eval needed.",
      })
    );

    // 3c. 2.x session strictly between Dec 1 and Dec 15 (Dec 12)
    const v2DecId = "ses_2x_dec_rag_102";
    db.run(
      `INSERT INTO session_v2 VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`,
      v2DecId,
      projMl,
      "hybrid-bm25-reranker",
      "/Users/dev/projects/deep-swe",
      "Benchmark hybrid BM25 + dense vector reranker",
      "2.2.4",
      JSON.stringify({ providerID: "deepseek", modelID: "deepseek-v4-pro" }),
      0.64,
      78000,
      9200,
      18000,
      dec12 - 2 * 3600 * 1000,
      dec15
    );
    db.run(
      `INSERT INTO session_message VALUES (?, ?, 'user', 1, ?, ?, ?)`,
      "msg_v2_d1",
      v2DecId,
      dec12,
      dec12,
      JSON.stringify({
        text: "Compare recall@10 between pure embeddings and RRF-fused BM25 + embeddings on our repo search set.",
      })
    );
    db.run(
      `INSERT INTO session_message VALUES (?, ?, 'assistant', 2, ?, ?, ?)`,
      "msg_v2_d2",
      v2DecId,
      dec15,
      dec15,
      JSON.stringify({
        content:
          "RRF (k=60) improved Recall@10 from 74.2% to 86.8% on exact symbol queries with < 9ms latency overhead.",
      })
    );
    for (let i = 1; i <= 55; i++) {
      db.run(
        `INSERT INTO event (aggregate_id, seq, type, time_created, data) VALUES (?, ?, ?, ?, ?)`,
        v2DecId,
        i,
        "message.part.updated.1",
        dec15 - (55 - i) * 1000,
        JSON.stringify({ benchmarkRow: i, dump: "recall metrics payload ".repeat(25) })
      );
    }

    // 3d. Fresh session (< 1 day old)
    const v2TodayId = "ses_2x_today_ui_103";
    db.run(
      `INSERT INTO session_v2 VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`,
      v2TodayId,
      projWeb,
      "opencode-cleaner-design",
      "/Users/dev/projects/acme-web",
      "Refactor dashboard virtualized table performance",
      "2.3.1",
      JSON.stringify({ providerID: "anthropic", modelID: "claude-opus-4.5" }),
      0.31,
      29000,
      4100,
      6200,
      ts(0, -4),
      ts(0, -1)
    );
    db.run(
      `INSERT INTO session_message VALUES (?, ?, 'user', 1, ?, ?, ?)`,
      "msg_v2_t1",
      v2TodayId,
      ts(0, -4),
      ts(0, -4),
      JSON.stringify({ text: "Profile why selecting 500 table rows causes a 120ms re-render." })
    );
    db.run(
      `INSERT INTO session_message VALUES (?, ?, 'assistant', 2, ?, ?, ?)`,
      "msg_v2_t2",
      v2TodayId,
      ts(0, -1),
      ts(0, -1),
      JSON.stringify({
        content: "Memoized row components and switched selection state to a `Set<string>` ref-stable selector; re-render dropped to 4ms.",
      })
    );

    // 3e. Orphaned event rows (left behind after past deletes!)
    for (const orphanId of ["ses_deleted_orphan_901", "ses_deleted_orphan_902"]) {
      for (let i = 1; i <= 60; i++) {
        db.run(
          `INSERT INTO event (aggregate_id, seq, type, time_created, data) VALUES (?, ?, ?, ?, ?)`,
          orphanId,
          i,
          "message.part.updated.1",
          ts(40) + i * 1000,
          JSON.stringify({ orphanedPayload: "stale streaming snapshot ".repeat(35) })
        );
      }
    }
  } finally {
    db.close();
  }

  // Runtime log directory
  const logDir = path.join(targetDir, "log");
  fs.mkdirSync(logDir, { recursive: true });
  fs.writeFileSync(
    path.join(logDir, "opencode-2026-11.log"),
    "[INFO] session compacted\n".repeat(1200),
    "utf8"
  );
  fs.writeFileSync(
    path.join(logDir, "opencode-2026-12.log"),
    "[INFO] server started on 127.0.0.1\n".repeat(600),
    "utf8"
  );

  return targetDir;
}

function writeJsonl(filePath: string, records: unknown[]) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(
    filePath,
    records.map((r) => JSON.stringify(r)).join("\n") + "\n",
    "utf8"
  );
}

/**
 * Generates a realistic Claude Code directory (~/.claude) containing:
 * - Modern 2.1.x sessions with subagents/, tool-results/, workflows/, custom-title.json
 * - Legacy session with sessions-index.json + root agent-*.jsonl sidecar
 * - Project memory/ directory (which MUST NEVER be deleted)
 * - Paired file-history/, session-env/, todos/, tasks/, debug/
 * - Orphaned session-env/, orphaned file-history/, orphaned history.jsonl lines
 * - Auxiliary caches (paste-cache/, shell-snapshots/, debug/)
 */
export async function createClaudeDemoFixture(
  targetDir: string,
  nowMs = Date.now()
): Promise<string> {
  fs.mkdirSync(targetDir, { recursive: true });

  const ts = (daysAgo: number, hourOffset = 0) =>
    nowMs - daysAgo * DAY_MS + hourOffset * 3600 * 1000;
  const iso = (ms: number) => new Date(ms).toISOString();

  const year = new Date(nowMs).getFullYear();
  const dec12 = new Date(year, 11, 12, 16, 45, 0).getTime();

  const projWebDir = path.join(targetDir, "projects", "-Users-dev-projects-acme-web");
  const projApiDir = path.join(targetDir, "projects", "-Users-dev-projects-billing-api");

  // Memory directory (must always be preserved!)
  const memoryDir = path.join(projWebDir, "memory");
  fs.mkdirSync(memoryDir, { recursive: true });
  fs.writeFileSync(
    path.join(memoryDir, "MEMORY.md"),
    "# Project Memory\n- Always run pnpm typecheck before committing.\n",
    "utf8"
  );

  // -------------------------------------------------------------------------
  // Session A: Recent Claude Code 2.1.x session with heavy subagents + tool-results bloat
  // -------------------------------------------------------------------------
  const sidA = "11111111-1111-4111-8111-111111111101";
  const tAStart = ts(2, -3);
  const tAEnd = ts(2);
  writeJsonl(path.join(projWebDir, `${sidA}.jsonl`), [
    {
      type: "user",
      uuid: "u-a-1",
      sessionId: sidA,
      cwd: "/Users/dev/projects/acme-web",
      gitBranch: "feat/passkeys",
      version: "2.1.345",
      timestamp: iso(tAStart),
      message: {
        role: "user",
        content:
          "Audit our WebAuthn passkey enrollment flow and add rate limiting to the challenge endpoint.",
      },
    },
    {
      type: "assistant",
      uuid: "a-a-1",
      sessionId: sidA,
      timestamp: iso(tAStart + 60_000),
      requestedModel: "claude-opus-4-6",
      message: {
        role: "assistant",
        model: "claude-opus-4-6",
        content: [
          {
            type: "thinking",
            thinking:
              "Let me inspect src/auth/webauthn.ts and spawn parallel explore subagents for rate limiting.",
          },
          {
            type: "tool_use",
            id: "toolu_a_1",
            name: "Read",
            input: { file_path: "/Users/dev/projects/acme-web/src/auth/webauthn.ts" },
          },
        ],
      },
    },
    {
      type: "user",
      uuid: "u-a-2",
      sessionId: sidA,
      timestamp: iso(tAStart + 65_000),
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_a_1",
            content: "export async function createChallenge(userId: string) { ... }",
          },
        ],
      },
    },
    {
      type: "assistant",
      uuid: "a-a-2",
      sessionId: sidA,
      timestamp: iso(tAEnd),
      requestedModel: "claude-opus-4-6",
      message: {
        role: "assistant",
        model: "claude-opus-4-6",
        content: [
          {
            type: "text",
            text: "Added Redis sliding-window rate limiting (10 challenges/min per IP) and verified all WebAuthn tests pass.",
          },
        ],
      },
    },
    {
      type: "cost-state",
      sessionId: sidA,
      timestamp: iso(tAEnd),
      totalCostUSD: 0.74,
      modelUsage: {
        "claude-opus-4-6": {
          inputTokens: 48200,
          outputTokens: 6400,
          cacheReadInputTokens: 120000,
          costUSD: 0.74,
        },
      },
    },
  ]);

  // Set realistic mtime on main jsonl
  fs.utimesSync(
    path.join(projWebDir, `${sidA}.jsonl`),
    new Date(tAEnd),
    new Date(tAEnd)
  );

  // custom-title.json (should survive prune_bloat!)
  writeJson(path.join(projWebDir, sidA, "custom-title.json"), {
    customTitle: "Passkey enrollment & rate limiting audit",
  });

  // Heavy subagents/ bloat
  for (let i = 1; i <= 4; i++) {
    writeJsonl(
      path.join(projWebDir, sidA, "subagents", `agent-sub00${i}.jsonl`),
      [
        {
          type: "assistant",
          sessionId: sidA,
          agentId: `sub00${i}`,
          timestamp: iso(tAEnd),
          message: {
            role: "assistant",
            content: [
              {
                type: "text",
                text: `Subagent #${i} codebase scan output: ` + "line ".repeat(1400),
              },
            ],
          },
        },
      ]
    );
  }

  // Spilled tool-results/ bloat
  fs.mkdirSync(path.join(projWebDir, sidA, "tool-results"), { recursive: true });
  fs.writeFileSync(
    path.join(projWebDir, sidA, "tool-results", "toolu_a_dump1.txt"),
    "PASS src/auth/webauthn.test.ts\n".repeat(900),
    "utf8"
  );
  fs.writeFileSync(
    path.join(projWebDir, sidA, "tool-results", "toolu_a_dump2.txt"),
    "eslint clean output\n".repeat(450),
    "utf8"
  );

  // workflows/ state
  writeJson(path.join(projWebDir, sidA, "workflows", "wf-01.json"), {
    status: "completed",
    steps: Array.from({ length: 20 }, (_, i) => ({ step: i, log: "ok".repeat(40) })),
  });

  // Companion artifacts for Session A
  fs.mkdirSync(path.join(targetDir, "file-history", sidA), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "file-history", sidA, "001@v1"),
    "old version snapshot\n".repeat(200),
    "utf8"
  );
  fs.mkdirSync(path.join(targetDir, "session-env", sidA), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "session-env", sidA, "env.sh"),
    "export NODE_ENV=test\n",
    "utf8"
  );
  fs.mkdirSync(path.join(targetDir, "todos"), { recursive: true });
  writeJson(path.join(targetDir, "todos", `${sidA}-agent-sub001.json`), [
    { content: "Add rate limiter", status: "completed" },
  ]);
  fs.mkdirSync(path.join(targetDir, "tasks", sidA), { recursive: true });
  writeJson(path.join(targetDir, "tasks", sidA, "1.json"), {
    id: "1",
    status: "completed",
  });
  fs.mkdirSync(path.join(targetDir, "debug"), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "debug", `${sidA}.txt`),
    "[DEBUG] claude session trace\n".repeat(120),
    "utf8"
  );

  // -------------------------------------------------------------------------
  // Session B: Older Claude Code 2.0.x session with sessions-index.json + legacy root agent-*.jsonl
  // -------------------------------------------------------------------------
  const sidB = "11111111-1111-4111-8111-111111111102";
  const tBStart = ts(42, -2);
  const tBEnd = ts(42);
  writeJsonl(path.join(projWebDir, `${sidB}.jsonl`), [
    {
      type: "user",
      uuid: "u-b-1",
      sessionId: sidB,
      cwd: "/Users/dev/projects/acme-web",
      gitBranch: "main",
      version: "2.0.76",
      timestamp: iso(tBStart),
      message: {
        role: "user",
        content: "Upgrade Tailwind CSS from v3 to v4 across the frontend.",
      },
    },
    {
      type: "assistant",
      uuid: "a-b-1",
      sessionId: sidB,
      timestamp: iso(tBEnd),
      message: {
        role: "assistant",
        model: "claude-sonnet-4-5",
        content: [
          {
            type: "text",
            text: "Migrated tailwind.config.ts to CSS-first @theme directives and updated PostCSS plugins.",
          },
        ],
      },
    },
  ]);
  fs.utimesSync(
    path.join(projWebDir, `${sidB}.jsonl`),
    new Date(tBEnd),
    new Date(tBEnd)
  );

  // Legacy root-level agent-*.jsonl referencing sidB
  writeJsonl(path.join(projWebDir, "agent-legacy01.jsonl"), [
    {
      type: "assistant",
      sessionId: sidB,
      isSidechain: true,
      timestamp: iso(tBEnd),
      message: {
        role: "assistant",
        content: "Legacy subagent grep output: " + "match ".repeat(800),
      },
    },
  ]);

  // Legacy sessions-index.json
  writeJson(path.join(projWebDir, "sessions-index.json"), {
    version: 1,
    entries: [
      {
        sessionId: sidB,
        fullPath: path.join(projWebDir, `${sidB}.jsonl`),
        firstPrompt: "Upgrade Tailwind CSS from v3 to v4 across the frontend.",
        summary: "Tailwind v4 migration",
        messageCount: 2,
        created: iso(tBStart),
        modified: iso(tBEnd),
        gitBranch: "main",
        projectPath: "/Users/dev/projects/acme-web",
      },
    ],
  });

  // -------------------------------------------------------------------------
  // Session C: Billing API session inside Dec 1 – Dec 15 with ai-title + bloat
  // -------------------------------------------------------------------------
  const sidC = "22222222-2222-4222-8222-222222222201";
  writeJsonl(path.join(projApiDir, `${sidC}.jsonl`), [
    {
      type: "user",
      uuid: "u-c-1",
      sessionId: sidC,
      cwd: "/Users/dev/projects/billing-api",
      gitBranch: "fix/stripe-retry",
      version: "2.1.312",
      timestamp: iso(dec12 - 3600_000),
      message: {
        role: "user",
        content: "Fix deadlocks during concurrent Stripe invoice webhook retries.",
      },
    },
    {
      type: "assistant",
      uuid: "a-c-1",
      sessionId: sidC,
      timestamp: iso(dec12),
      message: {
        role: "assistant",
        model: "claude-sonnet-4-6",
        content: [
          {
            type: "text",
            text: "Sorted row locks by invoice_id before acquiring FOR UPDATE and added advisory lock fallback.",
          },
        ],
      },
    },
    {
      type: "ai-title",
      sessionId: sidC,
      aiTitle: "Resolve Stripe webhook Postgres deadlocks",
      timestamp: iso(dec12),
    },
  ]);
  fs.utimesSync(
    path.join(projApiDir, `${sidC}.jsonl`),
    new Date(dec12),
    new Date(dec12)
  );

  writeJsonl(
    path.join(projApiDir, sidC, "subagents", "agent-sql01.jsonl"),
    [
      {
        type: "assistant",
        sessionId: sidC,
        timestamp: iso(dec12),
        message: { role: "assistant", content: "EXPLAIN ANALYZE output\n".repeat(700) },
      },
    ]
  );

  // -------------------------------------------------------------------------
  // Orphaned artifacts & auxiliary caches (for Maintenance actions)
  // -------------------------------------------------------------------------
  const orphanId1 = "99999999-9999-4999-8999-999999999901";
  const orphanId2 = "99999999-9999-4999-8999-999999999902";

  fs.mkdirSync(path.join(targetDir, "session-env", orphanId1), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "session-env", orphanId1, "env.sh"),
    "export OLD_VAR=1\n",
    "utf8"
  );
  fs.mkdirSync(path.join(targetDir, "session-env", orphanId2), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "session-env", orphanId2, "env.sh"),
    "export OLD_VAR=2\n",
    "utf8"
  );

  fs.mkdirSync(path.join(targetDir, "file-history", orphanId1), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "file-history", orphanId1, "stale@v1"),
    "orphaned checkpoint content\n".repeat(300),
    "utf8"
  );

  // Global history.jsonl with live + orphaned lines
  writeJsonl(path.join(targetDir, "history.jsonl"), [
    {
      display: "Audit our WebAuthn passkey enrollment flow",
      timestamp: tAStart,
      project: "/Users/dev/projects/acme-web",
      sessionId: sidA,
    },
    {
      display: "Upgrade Tailwind CSS from v3 to v4",
      timestamp: tBStart,
      project: "/Users/dev/projects/acme-web",
      sessionId: sidB,
    },
    {
      display: "Fix deadlocks during concurrent Stripe invoice webhook retries",
      timestamp: dec12,
      project: "/Users/dev/projects/billing-api",
      sessionId: sidC,
    },
    {
      display: "Old deleted session prompt 1",
      timestamp: ts(80),
      project: "/Users/dev/projects/old-repo",
      sessionId: orphanId1,
    },
    {
      display: "Old deleted session prompt 2",
      timestamp: ts(85),
      project: "/Users/dev/projects/old-repo",
      sessionId: orphanId2,
    },
  ]);

  // Auxiliary caches
  fs.mkdirSync(path.join(targetDir, "paste-cache"), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "paste-cache", "paste-demo-1.txt"),
    "pasted stack trace line\n".repeat(400),
    "utf8"
  );
  fs.mkdirSync(path.join(targetDir, "shell-snapshots"), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "shell-snapshots", "snapshot-zsh-001.sh"),
    "alias ll='ls -la'\n".repeat(120),
    "utf8"
  );
  fs.writeFileSync(
    path.join(targetDir, "debug", `${orphanId1}.txt`),
    "[DEBUG] orphaned debug log\n".repeat(200),
    "utf8"
  );

  return targetDir;
}

/**
 * Generates a realistic Codex directory (~/.codex) containing:
 * - state_5.sqlite (threads, thread_spawn_edges, thread_attachments, thread_read_receipts)
 * - thread_history_1.sqlite (thread_turns, thread_items with userMessage/agentMessage/reasoning/commandExecution/fileChange, plus orphaned rows)
 * - logs_2.sqlite (diagnostic trace logs), queue_1.sqlite (with reclaimable freelist), memories_1.sqlite + memories/ (protected!)
 * - sessions/YYYY/MM/DD/rollout-*.jsonl (user thread, spawned subagent, guardian review, plus an unindexed legacy CLI rollout)
 * - archived_sessions/rollout-*.jsonl
 * - visualizations/YYYY/MM/DD/<threadId>/ & generated_images/<threadId>/
 * - session_index.jsonl (with live + orphaned lines) & history.jsonl
 * - Auxiliary caches (.tmp/, cache/, shell_snapshots/, ..codex-global-state.json.tmp-*)
 */
export async function createCodexDemoFixture(
  targetDir: string,
  nowMs = Date.now()
): Promise<string> {
  fs.mkdirSync(targetDir, { recursive: true });

  const ts = (daysAgo: number, hourOffset = 0) =>
    nowMs - daysAgo * DAY_MS + hourOffset * 3600 * 1000;
  const sec = (ms: number) => Math.floor(ms / 1000);
  const iso = (ms: number) => new Date(ms).toISOString();

  const year = new Date(nowMs).getFullYear();
  const dec12 = new Date(year, 11, 12, 16, 45, 0).getTime();

  const tidUser = "01a20000-0000-7000-8000-000000000001";
  const tidSub = "01a20000-0000-7000-8000-000000000002";
  const tidGuardian = "01a20000-0000-7000-8000-000000000003";
  const tidArchived = "01a20000-0000-7000-8000-000000000004";
  const tidLegacyOnly = "01a20000-0000-7000-8000-000000000005";
  const tidOrphan = "01a20000-0000-7000-8000-999999999999";

  // 1. Protected memories/ + worktrees/
  fs.mkdirSync(path.join(targetDir, "memories"), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "memories", "MEMORY.md"),
    "# Codex User Memory\n- Prefer strict TypeScript.\n",
    "utf8"
  );
  fs.mkdirSync(path.join(targetDir, "worktrees", "wt-keep-01"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(targetDir, "worktrees", "wt-keep-01", "README.md"),
    "Active worktree — must never be touched\n",
    "utf8"
  );

  // 2. Rollout files on disk
  const rolloutUser = path.join(
    targetDir,
    "sessions",
    "2026",
    "12",
    "17",
    `rollout-2026-12-17T10-00-00-${tidUser}.jsonl`
  );
  writeJsonl(rolloutUser, [
    {
      timestamp: iso(ts(2, -3)),
      type: "session_meta",
      payload: {
        id: tidUser,
        cwd: "/Users/dev/projects/acme-web",
        originator: "Codex Desktop",
        cli_version: "0.144.2",
        git: { branch: "feat/codex-support" },
      },
    },
    {
      timestamp: iso(ts(2)),
      type: "event_msg",
      payload: {
        type: "user_message",
        message: "Build automated benchmark visualizer and export charts",
      },
    },
  ]);

  const rolloutSub = path.join(
    targetDir,
    "sessions",
    "2026",
    "12",
    "17",
    `rollout-2026-12-17T10-05-00-${tidSub}.jsonl`
  );
  writeJsonl(rolloutSub, [
    {
      timestamp: iso(ts(2, -2)),
      type: "session_meta",
      payload: {
        id: tidSub,
        parent_thread_id: tidUser,
        cwd: "/Users/dev/projects/acme-web",
        source: {
          subagent: {
            thread_spawn: {
              parent_thread_id: tidUser,
              depth: 1,
              agent_nickname: "Maxwell",
            },
          },
        },
      },
    },
    {
      timestamp: iso(ts(2, -2)),
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "Completed parallel code scan ".repeat(120) }],
      },
    },
  ]);

  const rolloutGuardian = path.join(
    targetDir,
    "sessions",
    "2026",
    "12",
    "17",
    `rollout-2026-12-17T10-10-00-${tidGuardian}.jsonl`
  );
  writeJsonl(rolloutGuardian, [
    {
      timestamp: iso(ts(2, -1)),
      type: "session_meta",
      payload: {
        id: tidGuardian,
        cwd: "/Users/dev/projects/acme-web",
        source: { subagent: { other: "guardian" } },
      },
    },
    {
      timestamp: iso(ts(2, -1)),
      type: "response_item",
      payload: {
        type: "compaction",
        encrypted_content: "guardian-payload-".repeat(250),
      },
    },
  ]);

  const rolloutArchived = path.join(
    targetDir,
    "archived_sessions",
    `rollout-2026-12-12T16-45-00-${tidArchived}.jsonl`
  );
  writeJsonl(rolloutArchived, [
    {
      timestamp: iso(dec12),
      type: "session_meta",
      payload: {
        id: tidArchived,
        cwd: "/Users/dev/projects/billing-api",
        originator: "vscode",
        cli_version: "0.141.0",
        git: { branch: "main" },
      },
    },
    {
      timestamp: iso(dec12),
      type: "response_item",
      payload: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "Optimize Postgres invoice query index" }],
      },
    },
    {
      timestamp: iso(dec12 + 30_000),
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        content: [
          {
            type: "output_text",
            text: "Added composite partial index on invoices(account_id, created_at) reducing P99 from 410ms to 8ms.",
          },
        ],
      },
    },
  ]);
  fs.utimesSync(rolloutArchived, new Date(dec12), new Date(dec12));

  // Unindexed legacy CLI-only rollout (NOT in state_5.sqlite)
  const rolloutLegacy = path.join(
    targetDir,
    "sessions",
    "2026",
    "11",
    "01",
    `rollout-2026-11-01T09-00-00-${tidLegacyOnly}.jsonl`
  );
  writeJsonl(rolloutLegacy, [
    {
      timestamp: iso(ts(48)),
      type: "session_meta",
      payload: {
        id: tidLegacyOnly,
        cwd: "/Users/dev/projects/deep-swe",
        originator: "codex_cli_rs",
        cli_version: "0.98.0",
        git: { branch: "exp/legacy" },
      },
    },
    {
      timestamp: iso(ts(48)),
      type: "turn_context",
      payload: { model: "gpt-5.2-codex" },
    },
    {
      timestamp: iso(ts(48)),
      type: "event_msg",
      payload: {
        type: "user_message",
        message: "Legacy CLI rollout: debug Python wheel build on arm64",
      },
    },
    {
      timestamp: iso(ts(48) + 15_000),
      type: "response_item",
      payload: {
        type: "function_call",
        call_id: "call_leg_1",
        name: "shell",
        arguments: JSON.stringify({ command: "python -m build" }),
      },
    },
    {
      timestamp: iso(ts(48) + 20_000),
      type: "response_item",
      payload: {
        type: "function_call_output",
        call_id: "call_leg_1",
        output: "Successfully built wheel-1.0.0-cp312-macosx_14_0_arm64.whl",
      },
    },
  ]);
  fs.utimesSync(rolloutLegacy, new Date(ts(48)), new Date(ts(48)));

  // Per-thread visualizations/ and generated_images/ for tidUser
  const vizDir = path.join(targetDir, "visualizations", "2026", "12", "17", tidUser);
  fs.mkdirSync(vizDir, { recursive: true });
  fs.writeFileSync(
    path.join(vizDir, "benchmark-report.html"),
    "<html><body>Chart data</body></html>\n".repeat(600),
    "utf8"
  );
  const genImgDir = path.join(targetDir, "generated_images", tidUser);
  fs.mkdirSync(genImgDir, { recursive: true });
  fs.writeFileSync(
    path.join(genImgDir, "arch-diagram.png"),
    Buffer.alloc(24_000, 0x42)
  );

  // 3. state_5.sqlite
  const stateDb = await openSqlite(path.join(targetDir, "state_5.sqlite"), {
    readonly: false,
    create: true,
  });
  try {
    stateDb.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE threads (
        id TEXT PRIMARY KEY,
        rollout_path TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        created_at_ms INTEGER,
        updated_at_ms INTEGER,
        source TEXT NOT NULL,
        thread_source TEXT,
        model_provider TEXT NOT NULL,
        model TEXT,
        cwd TEXT NOT NULL,
        title TEXT NOT NULL,
        name TEXT,
        preview TEXT,
        first_user_message TEXT NOT NULL DEFAULT '',
        tokens_used INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        archived_at INTEGER,
        git_branch TEXT,
        cli_version TEXT NOT NULL DEFAULT '',
        agent_nickname TEXT,
        agent_role TEXT,
        originator TEXT,
        attached_thread_parent_id TEXT
      );
      CREATE TABLE thread_spawn_edges (
        parent_thread_id TEXT NOT NULL,
        child_thread_id TEXT NOT NULL PRIMARY KEY,
        status TEXT NOT NULL
      );
      CREATE TABLE thread_attachments (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        attachment_type TEXT NOT NULL,
        identity_key TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE thread_read_receipts (
        thread_id TEXT PRIMARY KEY NOT NULL,
        revision TEXT NOT NULL
      );
    `);

    stateDb.run(
      `INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      tidUser,
      rolloutUser,
      sec(ts(2, -3)),
      sec(ts(2)),
      ts(2, -3),
      ts(2),
      "vscode",
      "user",
      "openai",
      "gpt-6.1-sol",
      "/Users/dev/projects/acme-web",
      "Build automated benchmark visualizer and export charts",
      "Benchmark visualizer & chart exports",
      "Build automated benchmark visualizer",
      "Build automated benchmark visualizer and export charts",
      184000,
      0,
      null,
      "feat/codex-support",
      "0.144.2",
      null,
      null,
      "Codex Desktop"
    );

    stateDb.run(
      `INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      tidSub,
      rolloutSub,
      sec(ts(2, -2)),
      sec(ts(2, -2)),
      ts(2, -2),
      ts(2, -2),
      JSON.stringify({
        subagent: {
          thread_spawn: {
            parent_thread_id: tidUser,
            depth: 1,
            agent_nickname: "Maxwell",
          },
        },
      }),
      "subagent",
      "openai",
      "gpt-6.1-sol",
      "/Users/dev/projects/acme-web",
      "Subagent: audit chart rendering pipeline",
      "Audit chart rendering pipeline",
      "Audit chart rendering pipeline",
      "Audit chart rendering pipeline",
      24000,
      0,
      null,
      "feat/codex-support",
      "0.144.2",
      "Maxwell",
      "explorer",
      "Codex Desktop"
    );

    stateDb.run(
      `INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      tidGuardian,
      rolloutGuardian,
      sec(ts(2, -1)),
      sec(ts(2, -1)),
      ts(2, -1),
      ts(2, -1),
      JSON.stringify({ subagent: { other: "guardian" } }),
      "guardian_review",
      "openai",
      "codex-auto-review",
      "/Users/dev/projects/acme-web",
      "Guardian review",
      "Guardian review",
      "Guardian review",
      "",
      8000,
      0,
      null,
      "feat/codex-support",
      "0.144.2",
      null,
      null,
      "Codex Desktop"
    );

    stateDb.run(
      `INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      tidArchived,
      rolloutArchived,
      sec(dec12 - 3600_000),
      sec(dec12),
      dec12 - 3600_000,
      dec12,
      "vscode",
      "user",
      "openai",
      "gpt-6.1-sol",
      "/Users/dev/projects/billing-api",
      "Optimize Postgres invoice query index",
      "Postgres invoice index tuning",
      "Optimize Postgres invoice query index",
      "Optimize Postgres invoice query index",
      52000,
      1,
      sec(dec12 + 3600_000),
      "main",
      "0.141.0",
      null,
      null,
      "vscode"
    );

    stateDb.run(
      `INSERT INTO thread_spawn_edges VALUES (?, ?, 'open')`,
      tidUser,
      tidSub
    );
    stateDb.run(
      `INSERT INTO thread_attachments VALUES ('att_1', ?, 'pull_request', 'pr#1', '{}', ?)`,
      tidUser,
      sec(ts(2))
    );
    stateDb.run(`INSERT INTO thread_read_receipts VALUES (?, 'rev_1')`, tidUser);
  } finally {
    stateDb.close();
  }

  // 4. thread_history_1.sqlite (with rich items for tidUser + orphaned rows for tidOrphan)
  const histDb = await openSqlite(
    path.join(targetDir, "thread_history_1.sqlite"),
    { readonly: false, create: true }
  );
  try {
    histDb.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE thread_history_projection_state (
        thread_id TEXT PRIMARY KEY,
        next_rollout_byte_offset INTEGER NOT NULL,
        next_rollout_ordinal INTEGER NOT NULL
      );
      CREATE TABLE thread_turns (
        thread_id TEXT NOT NULL,
        turn_id TEXT NOT NULL,
        rollout_ordinal INTEGER NOT NULL,
        status TEXT NOT NULL,
        PRIMARY KEY (thread_id, turn_id)
      );
      CREATE TABLE thread_items (
        thread_id TEXT NOT NULL,
        turn_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        rollout_ordinal INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL,
        item_json TEXT NOT NULL,
        item_type TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (thread_id, turn_id, item_id)
      );
      CREATE TABLE thread_realtime_items (
        thread_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        rollout_ordinal INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL,
        item_type TEXT NOT NULL,
        item_json TEXT NOT NULL,
        PRIMARY KEY (thread_id, item_id)
      );
    `);

    histDb.run(
      `INSERT INTO thread_history_projection_state VALUES (?, 12000, 5)`,
      tidUser
    );
    histDb.run(
      `INSERT INTO thread_turns VALUES (?, 'turn_1', 1, 'completed')`,
      tidUser
    );
    histDb.run(
      `INSERT INTO thread_items VALUES (?, 'turn_1', 'item_1', 1, ?, ?, 'userMessage')`,
      tidUser,
      ts(2, -3),
      JSON.stringify({
        type: "userMessage",
        id: "item_1",
        content: [
          {
            type: "text",
            text: "Build automated benchmark visualizer and export charts",
          },
        ],
      })
    );
    histDb.run(
      `INSERT INTO thread_items VALUES (?, 'turn_1', 'item_2', 2, ?, ?, 'reasoning')`,
      tidUser,
      ts(2, -2),
      JSON.stringify({
        type: "reasoning",
        id: "item_2",
        summary: ["Inspecting benchmark JSON files and generating HTML report."],
      })
    );
    histDb.run(
      `INSERT INTO thread_items VALUES (?, 'turn_1', 'item_3', 3, ?, ?, 'commandExecution')`,
      tidUser,
      ts(2, -2),
      JSON.stringify({
        type: "commandExecution",
        id: "item_3",
        command: "pnpm bench:report",
        status: "completed",
        exitCode: 0,
        aggregatedOutput: "Generated benchmark-report.html (14 charts)\n",
      })
    );
    histDb.run(
      `INSERT INTO thread_items VALUES (?, 'turn_1', 'item_4', 4, ?, ?, 'fileChange')`,
      tidUser,
      ts(2, -1),
      JSON.stringify({
        type: "fileChange",
        id: "item_4",
        status: "completed",
        changes: [
          {
            path: "/Users/dev/projects/acme-web/scripts/bench-report.ts",
            kind: { type: "update" },
            diff: "@@ -1,3 +1,5 @@\n+export function renderCharts() {}",
          },
        ],
      })
    );
    histDb.run(
      `INSERT INTO thread_items VALUES (?, 'turn_1', 'item_5', 5, ?, ?, 'agentMessage')`,
      tidUser,
      ts(2),
      JSON.stringify({
        type: "agentMessage",
        id: "item_5",
        text: "Built the automated benchmark visualizer and exported all 14 SVG/HTML charts.",
      })
    );

    // Orphaned thread in thread_history_1.sqlite (not in state_5.sqlite!)
    histDb.run(
      `INSERT INTO thread_history_projection_state VALUES (?, 9000, 2)`,
      tidOrphan
    );
    histDb.run(
      `INSERT INTO thread_turns VALUES (?, 'turn_orphan', 1, 'completed')`,
      tidOrphan
    );
    histDb.run(
      `INSERT INTO thread_items VALUES (?, 'turn_orphan', 'item_orphan', 1, ?, ?, 'commandExecution')`,
      tidOrphan,
      ts(50),
      JSON.stringify({
        type: "commandExecution",
        command: "cargo test",
        aggregatedOutput: "orphaned output ".repeat(500),
      })
    );
  } finally {
    histDb.close();
  }

  // 5. logs_2.sqlite + queue_1.sqlite (with reclaimable freelist!) + memories_1.sqlite (protected!)
  const logsDb = await openSqlite(path.join(targetDir, "logs_2.sqlite"), {
    readonly: false,
    create: true,
  });
  try {
    logsDb.exec(`
      CREATE TABLE logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        level TEXT NOT NULL,
        target TEXT NOT NULL,
        feedback_log_body TEXT,
        thread_id TEXT
      );
    `);
    for (let i = 0; i < 60; i++) {
      logsDb.run(
        `INSERT INTO logs (ts, level, target, feedback_log_body, thread_id) VALUES (?, 'TRACE', 'codex_mcp', ?, ?)`,
        sec(ts(1)) + i,
        "trace diagnostic log payload ".repeat(30),
        i < 10 ? tidUser : tidOrphan
      );
    }
  } finally {
    logsDb.close();
  }

  const queueDb = await openSqlite(path.join(targetDir, "queue_1.sqlite"), {
    readonly: false,
    create: true,
  });
  try {
    queueDb.exec(`
      CREATE TABLE queued_items (
        id TEXT PRIMARY KEY NOT NULL,
        thread_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        queue_order INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
      CREATE TABLE queued_thread_revisions (
        revision INTEGER PRIMARY KEY AUTOINCREMENT,
        thread_id TEXT NOT NULL UNIQUE
      );
    `);
    // Populate then delete rows to simulate real-world queue_1.sqlite freelist bloat
    for (let i = 0; i < 50; i++) {
      queueDb.run(
        `INSERT INTO queued_items VALUES (?, ?, ?, ?, ?, ?)`,
        `q_${i}`,
        tidOrphan,
        "queued payload ".repeat(200),
        i,
        ts(10),
        ts(10)
      );
    }
    queueDb.run(`DELETE FROM queued_items`);
    queueDb.run(`INSERT INTO queued_thread_revisions (thread_id) VALUES (?)`, tidUser);
  } finally {
    queueDb.close();
  }

  const memDb = await openSqlite(path.join(targetDir, "memories_1.sqlite"), {
    readonly: false,
    create: true,
  });
  try {
    memDb.exec(`
      CREATE TABLE stage1_outputs (
        thread_id TEXT PRIMARY KEY,
        raw_memory TEXT NOT NULL
      );
    `);
    memDb.run(
      `INSERT INTO stage1_outputs VALUES (?, 'Important preserved memory')`,
      tidUser
    );
  } finally {
    memDb.close();
  }

  // 6. session_index.jsonl & history.jsonl (with live + orphaned lines)
  writeJsonl(path.join(targetDir, "session_index.jsonl"), [
    { id: tidUser, thread_name: "Benchmark visualizer & chart exports", updated_at: iso(ts(2)) },
    { id: tidArchived, thread_name: "Postgres invoice index tuning", updated_at: iso(dec12) },
    { id: tidOrphan, thread_name: "Deleted old thread", updated_at: iso(ts(60)) },
  ]);
  writeJsonl(path.join(targetDir, "history.jsonl"), [
    { session_id: tidUser, ts: sec(ts(2)), text: "Build automated benchmark visualizer" },
    { session_id: tidOrphan, ts: sec(ts(60)), text: "Orphaned codex prompt" },
  ]);

  // 7. Auxiliary caches & stale global-state tmp file
  fs.mkdirSync(path.join(targetDir, ".tmp"), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, ".tmp", "scratch-dump.txt"),
    "tmp cache data\n".repeat(400),
    "utf8"
  );
  fs.mkdirSync(path.join(targetDir, "cache"), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "cache", "models-cache.bin"),
    Buffer.alloc(16_000, 0x33)
  );
  fs.mkdirSync(path.join(targetDir, "shell_snapshots"), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "shell_snapshots", "zsh-001.sh"),
    "export PATH=/usr/bin\n".repeat(80),
    "utf8"
  );
  fs.writeFileSync(
    path.join(targetDir, "..codex-global-state.json.tmp-1784350822363-demo"),
    JSON.stringify({ stale: true }).repeat(100),
    "utf8"
  );

  return targetDir;
}

function writeMaybeZstdJsonl(
  basePathWithoutExt: string,
  records: unknown[]
): string {
  const raw = records.map((r) => JSON.stringify(r)).join("\n") + "\n";
  const zstdCompressSync = (
    zlib as unknown as { zstdCompressSync?: (input: Buffer) => Buffer }
  ).zstdCompressSync;
  if (zstdCompressSync) {
    const outPath = `${basePathWithoutExt}.jsonl.zstd`;
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, zstdCompressSync(Buffer.from(raw, "utf8")));
    return outPath;
  }
  const outPath = `${basePathWithoutExt}.jsonl`;
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, raw, "utf8");
  return outPath;
}

/**
 * Generates a realistic synthetic DeepSeek Harness (~/.dsh) dataset containing:
 * - Active v4 Zstd root session + delegated child subagent
 * - Archived multi-generation session (legacy v0 + newer v3 side-by-side)
 * - Fast per-session projection cache + legacy session_projcache.json + orphaned cache entry
 * - workspace.json with archived session IDs + empty workspace entry + empty encoded dir
 * - Protected .credentials.yaml and skills/ directory
 */
export async function createDeepSeekDemoFixture(
  targetDir: string,
  nowMs = Date.now()
): Promise<string> {
  fs.mkdirSync(targetDir, { recursive: true });
  const ts = (daysAgo: number, hourOffset = 0) =>
    nowMs - daysAgo * DAY_MS + hourOffset * 3600 * 1000;

  const projWeb = "/Users/dev/projects/acme-web";
  const projMl = "/Users/dev/projects/deep-swe";
  const encWeb = "--Users-dev-projects-acme-web--";
  const encMl = "--Users-dev-projects-deep-swe--";

  const rootId = "session-dsh-11111111-aaaa-4111-8111-111111111111";
  const subId = "dsh-sub-22222222-bbbb-4222-8222-222222222222";
  const legacyMigId = "session-dsh-33333333-cccc-4333-8333-333333333333";
  const orphanId = "session-dsh-99999999-ffff-4999-8999-999999999999";

  // 1. Root v4 Zstd session
  const rootDir = path.join(targetDir, "sessions", encWeb, rootId);
  const rootFile = writeMaybeZstdJsonl(path.join(rootDir, "session.v4"), [
    {
      type: "session",
      version: 4,
      id: rootId,
      cwd: projWeb,
      origin: "user",
      agentPreset: "coder",
      createdAt: ts(3),
    },
    {
      type: "session/title",
      time: ts(3),
      data: { title: "Refactor checkout streaming API & rate limits" },
    },
    {
      type: "user/message",
      time: ts(3),
      data: {
        id: "u1",
        content: [
          {
            type: "text",
            text: "Audit src/api/checkout.ts for burst traffic bottlenecks and add token-bucket rate limiting.",
          },
        ],
      },
    },
    {
      type: "assistant/message",
      time: ts(2),
      data: {
        message: {
          role: "assistant",
          content: [
            {
              type: "reasoning",
              text: "Token bucket in Redis avoids stampede during flash sales while keeping p99 under 12ms.",
            },
            {
              type: "tool-call",
              id: "call_dsh_1",
              name: "read_file",
              arguments: JSON.stringify({ path: "src/api/checkout.ts" }),
            },
            {
              type: "text",
              text: "Added Redis sliding-window limiter with per-tenant overrides and delegated load-test verification.",
            },
          ],
        },
      },
    },
    {
      type: "tool/result",
      time: ts(2),
      data: {
        message: {
          toolCallId: "call_dsh_1",
          content: [{ type: "text", text: "export async function handleCheckout() { ... }" }],
        },
      },
    },
  ]);
  const rootMtime = new Date(ts(2));
  fs.utimesSync(rootFile, rootMtime, rootMtime);

  // 2. Delegated child subagent
  const subDir = path.join(targetDir, "sessions", encWeb, subId);
  const subFile = writeMaybeZstdJsonl(path.join(subDir, "session.v4"), [
    {
      type: "session",
      version: 4,
      id: subId,
      cwd: projWeb,
      parentSession: rootId,
      origin: "subagent",
      agentPreset: "explorer",
      createdAt: ts(2, -1),
    },
    {
      type: "user/message",
      time: ts(2, -1),
      data: {
        id: "su1",
        content: [{ type: "text", text: "Find all Redis client callers in src/api." }],
      },
    },
    {
      type: "assistant/message",
      time: ts(2, -1),
      data: {
        message: {
          role: "assistant",
          content: [
            {
              type: "text",
              text: "Found 4 Redis callers across checkout.ts, cart.ts, and session-store.ts.",
            },
          ],
        },
      },
    },
  ]);
  fs.utimesSync(subFile, rootMtime, rootMtime);

  // 3. Multi-generation archived session (legacy v0 + active v3)
  const migDir = path.join(targetDir, "sessions", encMl, legacyMigId);
  const oldGen = writeMaybeZstdJsonl(path.join(migDir, "session"), [
    {
      type: "session",
      version: 1,
      id: legacyMigId,
      cwd: projMl,
      origin: "user",
      createdAt: ts(28),
    },
    {
      type: "user/message",
      time: ts(28),
      data: {
        content: [{ type: "text", text: "Legacy v0 payload ".repeat(600) }],
      },
    },
  ]);
  const newGen = writeMaybeZstdJsonl(path.join(migDir, "session.v3"), [
    {
      type: "session",
      version: 3,
      id: legacyMigId,
      cwd: projMl,
      origin: "user",
      createdAt: ts(28),
    },
    {
      type: "session/title",
      time: ts(25),
      data: { title: "Benchmark KV-cache quantization on long traces" },
    },
    {
      type: "user/message",
      time: ts(25),
      data: {
        content: [{ type: "text", text: "Compare FP8 vs INT4 KV cache memory footprint on 64k context." }],
      },
    },
    {
      type: "assistant/message",
      time: ts(25),
      data: {
        message: {
          role: "assistant",
          content: [
            {
              type: "text",
              text: "FP8 cut KV memory by 48% with < 0.3% eval delta across SWE-bench Lite.",
            },
          ],
        },
      },
    },
  ]);
  const migMtime = new Date(ts(25));
  fs.utimesSync(oldGen, migMtime, migMtime);
  fs.utimesSync(newGen, migMtime, migMtime);

  // Empty encoded project directory (reclaimable via dsh_purge_empty_workspaces)
  fs.mkdirSync(path.join(targetDir, "sessions", "--tmp-empty-workspace--"), {
    recursive: true,
  });

  // 4. Per-session projection caches + 1 orphaned cache + legacy session_projcache.json
  writeJson(
    path.join(
      targetDir,
      "storages",
      "session_projcache",
      "sessions",
      `${rootId}.json`
    ),
    {
      version: 1,
      record: {
        identity: { cwd: projWeb, createdAt: ts(3), formatVersion: 4 },
        rows: {
          title: { val: "Refactor checkout streaming API & rate limits" },
          sessionStats: { val: { turns: 2, steps: 4 } },
          tokenUsage: {
            val: {
              totals: {
                uncachedInputTokens: 12400,
                cacheReadTokens: 6000,
                outputTokens: 3100,
              },
            },
          },
        },
      },
    }
  );
  writeJson(
    path.join(
      targetDir,
      "storages",
      "session_projcache",
      "sessions",
      `${legacyMigId}.json`
    ),
    {
      version: 1,
      record: {
        identity: { cwd: projMl, createdAt: ts(28), formatVersion: 3 },
        rows: {
          title: { val: "Benchmark KV-cache quantization on long traces" },
          sessionStats: { val: { turns: 2, steps: 2 } },
          tokenUsage: {
            val: {
              totals: {
                uncachedInputTokens: 32100,
                cacheReadTokens: 10000,
                outputTokens: 6400,
              },
            },
          },
        },
      },
    }
  );
  writeJson(
    path.join(
      targetDir,
      "storages",
      "session_projcache",
      "sessions",
      `${orphanId}.json`
    ),
    {
      version: 1,
      record: {
        identity: { cwd: "/tmp/deleted-project", createdAt: ts(60), formatVersion: 2 },
        rows: { title: { val: "Stale orphaned cache entry" } },
      },
    }
  );
  writeJson(path.join(targetDir, "storages", "session_projcache.json"), {
    tables: {
      sessions: {
        [legacyMigId]: {
          identity: { cwd: projMl, createdAt: ts(28), formatVersion: 3 },
          rows: {
            title: { val: "Benchmark KV-cache quantization on long traces" },
          },
        },
        [orphanId]: {
          identity: { cwd: "/tmp/deleted-project", createdAt: ts(60) },
          rows: { title: { val: "Stale orphaned legacy entry" } },
        },
      },
    },
  });

  // 5. storages/workspace.json (archived + empty workspace entry)
  writeJson(path.join(targetDir, "storages", "workspace.json"), {
    global: {
      archivedSessionIds: [legacyMigId, orphanId],
      pinnedSessionIds: [rootId],
      workspaceIds: ["ws-web", "ws-ml", "ws-empty"],
    },
    tables: {
      workspaces: {
        "ws-web": { id: "ws-web", path: projWeb, sessionIds: [rootId, subId] },
        "ws-ml": { id: "ws-ml", path: projMl, sessionIds: [legacyMigId] },
        "ws-empty": {
          id: "ws-empty",
          path: "/tmp/old-removed-repo",
          sessionIds: [orphanId],
        },
      },
    },
  });

  // 6. Protected files that must NEVER be deleted
  fs.writeFileSync(
    path.join(targetDir, ".credentials.yaml"),
    "api_key: red_demo_do_not_delete\n",
    "utf8"
  );
  fs.mkdirSync(path.join(targetDir, "skills", "custom-skill"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(targetDir, "skills", "custom-skill", "SKILL.md"),
    "# Protected DeepSeek Harness skill\n",
    "utf8"
  );

  return targetDir;
}

/**
 * Generates realistic synthetic Cursor / Grok Build datasets across all 3 backends:
 * - Grok Build (~/.grok/agent-host-daemon/): root + subagent session, data.sqlite, daemon.log
 * - Cursor IDE (Cursor AppSupport): globalStorage/state.vscdb (migrated duplicate, IDE-only, empty draft, protected empty-state-draft),
 *   agent-host-import-ledger.json, workspaceStorage/, AgentStores/, molten/media-cache/
 * - Cursor CLI (~/.cursor): chats/<wsHash>/<uuid>/store.db, projects/.../agent-transcripts/ + 1 orphaned transcript
 * - Protected settings.json, skills-cursor/, byok.json
 */
export async function createCursorDemoFixture(
  cursorDir: string,
  cursorAppDir: string,
  grokDir: string,
  nowMs = Date.now()
): Promise<{ cursorDir: string; cursorAppDir: string; grokDir: string }> {
  fs.mkdirSync(cursorDir, { recursive: true });
  fs.mkdirSync(cursorAppDir, { recursive: true });
  fs.mkdirSync(grokDir, { recursive: true });

  const ts = (daysAgo: number, hourOffset = 0) =>
    nowMs - daysAgo * DAY_MS + hourOffset * 3600 * 1000;

  const projWeb = "/Users/dev/projects/acme-web";
  const projApi = "/Users/dev/projects/billing-api";
  const encWeb = "Users-dev-projects-acme-web";

  const sharedMigratedId = "a1111111-1111-4111-8111-111111111111";
  const grokSubId = "a2222222-2222-4222-8222-222222222222";
  const vscdbOnlyId = "b3333333-3333-4333-8333-333333333333";
  const emptyDraftId = "b4444444-4444-4444-8444-444444444444";
  const cliChatId = "c5555555-5555-4555-8555-555555555555";
  const orphanTranscriptId = "d6666666-6666-4666-8666-666666666666";

  // ---- 1. Grok Build (~/.grok/agent-host-daemon/) ----
  const grokDaemon = path.join(grokDir, "agent-host-daemon");
  const grokRootDir = path.join(grokDaemon, "sessions", sharedMigratedId);
  fs.mkdirSync(grokRootDir, { recursive: true });
  writeJson(path.join(grokRootDir, "meta.json"), {
    sessionId: sharedMigratedId,
    title: "Migrate GraphQL subscriptions to SSE stream",
    createdAtMs: ts(5),
    updatedAtMs: ts(4),
    isArchived: false,
    workspacePaths: [projWeb],
    origin: "migrated-from-renderer-cas",
  });
  const grokRootDb = await openSqlite(path.join(grokRootDir, "session.sqlite"), {
    readonly: false,
    create: true,
  });
  try {
    grokRootDb.exec(`
      CREATE TABLE cursorDiskKV (key TEXT PRIMARY KEY, value BLOB);
    `);
    grokRootDb.run(
      `INSERT INTO cursorDiskKV VALUES (?, ?)`,
      "agentKv:blob:001",
      JSON.stringify({
        role: "user",
        content: "Replace our GraphQL WebSocket subscription layer with SSE for order status updates.",
      })
    );
    grokRootDb.run(
      `INSERT INTO cursorDiskKV VALUES (?, ?)`,
      "agentKv:blob:002",
      JSON.stringify({
        role: "assistant",
        content: [
          {
            type: "reasoning",
            text: "SSE eliminates sticky-session load balancer issues while supporting automatic EventSource reconnect.",
          },
          {
            type: "text",
            text: "Replaced ws subscription endpoint with /api/orders/stream SSE handler and updated React hook.",
          },
        ],
      })
    );
  } finally {
    grokRootDb.close();
  }

  // Grok subagent session
  const grokSubDir = path.join(grokDaemon, "sessions", grokSubId);
  fs.mkdirSync(grokSubDir, { recursive: true });
  writeJson(path.join(grokSubDir, "meta.json"), {
    sessionId: grokSubId,
    title: "Subagent: verify EventSource retry backoff tests",
    createdAtMs: ts(4, -2),
    updatedAtMs: ts(4, -1),
    isArchived: true,
    workspacePaths: [projWeb],
  });
  const grokSubDb = await openSqlite(path.join(grokSubDir, "session.sqlite"), {
    readonly: false,
    create: true,
  });
  try {
    grokSubDb.exec(`CREATE TABLE cursorDiskKV (key TEXT PRIMARY KEY, value BLOB);`);
    grokSubDb.run(
      `INSERT INTO cursorDiskKV VALUES (?, ?)`,
      "agentKv:blob:s1",
      JSON.stringify({ role: "assistant", content: "All 9 SSE reconnect tests pass." })
    );
  } finally {
    grokSubDb.close();
  }

  // Grok data.sqlite with subagent link + execConfig
  const grokDataDb = await openSqlite(path.join(grokDaemon, "data.sqlite"), {
    readonly: false,
    create: true,
  });
  try {
    grokDataDb.exec(`CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB);`);
    grokDataDb.run(
      `INSERT INTO ItemTable VALUES (?, ?)`,
      `agentHostDaemon:execConfig:${sharedMigratedId}`,
      JSON.stringify({ model: "grok-code-fast" })
    );
    grokDataDb.run(
      `INSERT INTO ItemTable VALUES (?, ?)`,
      `agentHostDaemon:subagentChild:${sharedMigratedId}:call_sub_1`,
      JSON.stringify(grokSubId)
    );
  } finally {
    grokDataDb.close();
  }

  // Grok daemon.log (aux cache) + protected byok.json
  fs.writeFileSync(
    path.join(grokDaemon, "daemon.log"),
    "[info] agent-host-daemon heartbeat ok\n".repeat(300),
    "utf8"
  );
  writeJson(path.join(grokDir, "byok.json"), { provider: "protected-demo" });

  // ---- 2. Cursor IDE (state.vscdb + workspaceStorage + ledger + AgentStores) ----
  const globalStorage = path.join(cursorAppDir, "User", "globalStorage");
  fs.mkdirSync(globalStorage, { recursive: true });
  const vscdbPath = path.join(globalStorage, "state.vscdb");
  const vscdb = await openSqlite(vscdbPath, { readonly: false, create: true });
  try {
    vscdb.exec(`
      CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB);
      CREATE TABLE cursorDiskKV (key TEXT PRIMARY KEY, value BLOB);
    `);
    vscdb.run(
      `INSERT INTO ItemTable VALUES ('cursorAuth/cachedEmail', 'dev@example.com')`
    );

    // 2a. Migrated duplicate of sharedMigratedId
    vscdb.run(
      `INSERT INTO cursorDiskKV VALUES (?, ?)`,
      `composerData:${sharedMigratedId}`,
      JSON.stringify({
        composerId: sharedMigratedId,
        name: "Migrate GraphQL subscriptions to SSE stream",
        createdAt: ts(5),
        lastUpdatedAt: ts(4),
        isArchived: false,
        unifiedMode: "agent",
        workspaceUris: [`file://${projWeb}`],
        modelConfig: { modelName: "claude-sonnet-4.5" },
        fullConversationHeadersOnly: [{ bubbleId: "bub_m1", type: 1 }],
      })
    );
    vscdb.run(
      `INSERT INTO cursorDiskKV VALUES (?, ?)`,
      `bubbleId:${sharedMigratedId}:bub_m1`,
      JSON.stringify({
        type: 1,
        text: "Replace our GraphQL WebSocket subscription layer with SSE for order status updates.",
        createdAt: new Date(ts(5)).toISOString(),
      })
    );

    // 2b. Cursor IDE-only session (20 days old, with bubbles + checkpoint + diff)
    vscdb.run(
      `INSERT INTO cursorDiskKV VALUES (?, ?)`,
      `composerData:${vscdbOnlyId}`,
      JSON.stringify({
        composerId: vscdbOnlyId,
        name: "Optimize Rust invoice PDF renderer memory",
        createdAt: ts(21),
        lastUpdatedAt: ts(20),
        isArchived: false,
        unifiedMode: "agent",
        workspaceUris: [`file://${projApi}`],
        modelConfig: { modelName: "gpt-5.2-codex" },
        fullConversationHeadersOnly: [
          { bubbleId: "bub_v1", type: 1 },
          { bubbleId: "bub_v2", type: 2 },
        ],
      })
    );
    vscdb.run(
      `INSERT INTO cursorDiskKV VALUES (?, ?)`,
      `bubbleId:${vscdbOnlyId}:bub_v1`,
      JSON.stringify({
        type: 1,
        text: "Invoice PDF generation spikes to 1.8 GB RSS on 500-line invoices. Profile and stream chunks instead.",
        createdAt: new Date(ts(21)).toISOString(),
      })
    );
    vscdb.run(
      `INSERT INTO cursorDiskKV VALUES (?, ?)`,
      `bubbleId:${vscdbOnlyId}:bub_v2`,
      JSON.stringify({
        type: 2,
        thinking: { text: "Buffering full rasterized pages in Vec<u8> causes peak RSS spike." },
        text: "Switched PDF writer to chunked BufWriter flushing per page; peak RSS dropped to 94 MB.",
        toolFormerData: {
          name: "run_terminal_cmd",
          status: "completed",
          params: JSON.stringify({ command: "cargo test pdf_stream" }),
          result: "test result: ok. 8 passed; 0 failed",
        },
        createdAt: new Date(ts(20)).toISOString(),
      })
    );
    vscdb.run(
      `INSERT INTO cursorDiskKV VALUES (?, ?)`,
      `checkpointId:${vscdbOnlyId}:cp_1`,
      JSON.stringify({ snapshot: "checkpoint data ".repeat(400) })
    );
    vscdb.run(
      `INSERT INTO cursorDiskKV VALUES (?, ?)`,
      `codeBlockDiff:${vscdbOnlyId}:diff_1`,
      JSON.stringify({ file: "src/pdf/writer.rs", delta: "+48 -19" })
    );

    // 2c. Empty draft composer (reclaimable via cursor_purge_empty_drafts)
    vscdb.run(
      `INSERT INTO cursorDiskKV VALUES (?, ?)`,
      `composerData:${emptyDraftId}`,
      JSON.stringify({
        composerId: emptyDraftId,
        name: "",
        createdAt: ts(35),
        lastUpdatedAt: ts(35),
        fullConversationHeadersOnly: [],
      })
    );

    // 2d. Protected sentinel `empty-state-draft` (must NEVER be scanned or deleted!)
    vscdb.run(
      `INSERT INTO cursorDiskKV VALUES (?, ?)`,
      `composerData:empty-state-draft`,
      JSON.stringify({ composerId: "empty-state-draft", name: "" })
    );
  } finally {
    vscdb.close();
  }

  // User/globalStorage/agent-host-import-ledger.json
  writeJson(path.join(globalStorage, "agent-host-import-ledger.json"), {
    targets: {
      grok: {
        held: [sharedMigratedId],
      },
    },
  });

  // workspaceStorage/<hash>/workspace.json + state.vscdb
  const wsHashDir = path.join(cursorAppDir, "User", "workspaceStorage", "ws_demo_01");
  fs.mkdirSync(wsHashDir, { recursive: true });
  writeJson(path.join(wsHashDir, "workspace.json"), {
    folder: `file://${projApi}`,
  });
  const wsDb = await openSqlite(path.join(wsHashDir, "state.vscdb"), {
    readonly: false,
    create: true,
  });
  try {
    wsDb.exec(`CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB);`);
    wsDb.run(
      `INSERT INTO ItemTable VALUES ('composer.composerData', ?)`,
      JSON.stringify({
        allComposers: [{ composerId: vscdbOnlyId }, { composerId: emptyDraftId }],
      })
    );
  } finally {
    wsDb.close();
  }

  // Protected settings.json + molten media cache
  writeJson(path.join(cursorAppDir, "User", "settings.json"), {
    "editor.fontSize": 13,
  });
  fs.mkdirSync(path.join(cursorAppDir, "molten", "media-cache"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(cursorAppDir, "molten", "media-cache", "thumb.bin"),
    Buffer.alloc(24_000, 0x42)
  );
  fs.mkdirSync(
    path.join(cursorAppDir, "AgentStores", "cursor_agent_stores", sharedMigratedId),
    { recursive: true }
  );
  fs.writeFileSync(
    path.join(
      cursorAppDir,
      "AgentStores",
      "cursor_agent_stores",
      sharedMigratedId,
      "state.bin"
    ),
    Buffer.alloc(8192, 0x11)
  );

  // ---- 3. Cursor CLI (~/.cursor/chats & ~/.cursor/projects/.../agent-transcripts) ----
  const cliChatDir = path.join(cursorDir, "chats", "ws_hash_demo", cliChatId);
  fs.mkdirSync(cliChatDir, { recursive: true });
  writeJson(path.join(cliChatDir, "meta.json"), {
    cwd: projWeb,
    createdAtMs: ts(10),
    updatedAtMs: ts(9),
  });
  const storeDb = await openSqlite(path.join(cliChatDir, "store.db"), {
    readonly: false,
    create: true,
  });
  try {
    storeDb.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE blobs (id TEXT PRIMARY KEY, data BLOB);
    `);
    const hexMeta = Buffer.from(
      JSON.stringify({
        name: "CLI: generate OpenAPI TypeScript SDK",
        createdAt: ts(10),
      }),
      "utf8"
    ).toString("hex");
    storeDb.run(`INSERT INTO meta VALUES ('0', ?)`, hexMeta);
    storeDb.run(
      `INSERT INTO blobs VALUES ('b1', ?)`,
      JSON.stringify({
        role: "user",
        content: "Generate typed fetch hooks from docs/openapi.yaml.",
      })
    );
    storeDb.run(
      `INSERT INTO blobs VALUES ('b2', ?)`,
      JSON.stringify({
        role: "assistant",
        content: "Generated src/api/generated.ts with strict Zod response schemas.",
      })
    );
  } finally {
    storeDb.close();
  }

  // Shared companion transcript for sharedMigratedId + 1 orphaned transcript
  const sharedTranscriptDir = path.join(
    cursorDir,
    "projects",
    encWeb,
    "agent-transcripts",
    sharedMigratedId
  );
  fs.mkdirSync(sharedTranscriptDir, { recursive: true });
  writeJsonl(path.join(sharedTranscriptDir, `${sharedMigratedId}.jsonl`), [
    {
      role: "user",
      message: {
        content: [
          {
            type: "text",
            text: "<user_query>Replace our GraphQL WebSocket subscription layer with SSE for order status updates.</user_query>",
          },
        ],
      },
    },
    {
      role: "assistant",
      message: {
        content: [
          {
            type: "text",
            text: "Replaced ws subscription endpoint with /api/orders/stream SSE handler and updated React hook.",
          },
        ],
      },
    },
  ]);

  const orphanTranscriptDir = path.join(
    cursorDir,
    "projects",
    encWeb,
    "agent-transcripts",
    orphanTranscriptId
  );
  fs.mkdirSync(orphanTranscriptDir, { recursive: true });
  writeJsonl(path.join(orphanTranscriptDir, `${orphanTranscriptId}.jsonl`), [
    { role: "user", content: "Orphaned transcript from removed composer".repeat(20) },
  ]);

  // Protected skills-cursor/
  fs.mkdirSync(path.join(cursorDir, "skills-cursor", "demo-skill"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(cursorDir, "skills-cursor", "demo-skill", "SKILL.md"),
    "# Protected Cursor skill\n",
    "utf8"
  );

  return { cursorDir, cursorAppDir, grokDir };
}

/**
 * Generates a realistic synthetic Antigravity (~/.gemini/antigravity) dataset containing:
 * - Root conversation + delegated research subagent + archived conversation
 * - Per-conversation SQLite DBs in conversations/<uuid>.db
 * - conversation_summaries.db with conversation_summaries, conversations_fts, conversation_parents
 * - brain/<uuid>/ with .system_generated/logs/transcript.jsonl, steps/, tasks/, scratch/
 * - 1 orphaned brain/<uuid>/ + annotations/<uuid>.pbtxt + presence/<uuid>.lock
 * - log/, cache/, crashes/, brain/tempmediaStorage/
 * - Protected builtin/, mcp/, installation_id, antigravity_state.pbtxt
 */
export async function createAntigravityDemoFixture(
  targetDir: string,
  nowMs = Date.now()
): Promise<string> {
  fs.mkdirSync(targetDir, { recursive: true });
  const ts = (daysAgo: number, hourOffset = 0) =>
    nowMs - daysAgo * DAY_MS + hourOffset * 3600 * 1000;
  const iso = (ms: number) => new Date(ms).toISOString();

  const projWeb = "/Users/dev/projects/acme-web";
  const projMl = "/Users/dev/projects/deep-swe";

  const rootId = "e1111111-1111-4111-8111-111111111111";
  const subId = "e2222222-2222-4222-8222-222222222222";
  const archivedId = "e3333333-3333-4333-8333-333333333333";
  const orphanId = "e9999999-9999-4999-8999-999999999999";

  // 1. conversation_summaries.db
  const summariesDbPath = path.join(targetDir, "conversation_summaries.db");
  const sdb = await openSqlite(summariesDbPath, { readonly: false, create: true });
  try {
    sdb.exec(`
      CREATE TABLE conversation_summaries (
        conversation_id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        preview TEXT NOT NULL DEFAULT '',
        step_count INTEGER NOT NULL DEFAULT 0,
        last_modified_time DATETIME NOT NULL,
        workspace_uris TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT '',
        project_id TEXT NOT NULL DEFAULT '',
        agent_name TEXT NOT NULL DEFAULT '',
        parent_conversation_id TEXT NOT NULL DEFAULT '',
        nesting_depth INTEGER NOT NULL DEFAULT 0,
        not_fully_idle NUMERIC NOT NULL DEFAULT 0,
        killed NUMERIC NOT NULL DEFAULT 0,
        last_user_input_time DATETIME NOT NULL
      );
      CREATE TABLE conversation_parents (
        conversation_id TEXT PRIMARY KEY,
        parent_id TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE conversations_fts USING fts5(
        conversation_id UNINDEXED,
        chunk_index UNINDEXED,
        archived UNINDEXED,
        title,
        workspace,
        user_body,
        agent_body
      );
    `);

    sdb.run(
      `INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, '', '', 0, 0, 0, ?)`,
      rootId,
      "Redesign multi-agent trajectory workspace UI",
      "Redesign multi-agent trajectory workspace UI",
      48,
      iso(ts(1)),
      JSON.stringify([`file://${projWeb}`]),
      "CASCADE_RUN_STATUS_IDLE",
      "proj-web",
      iso(ts(1))
    );
    sdb.run(
      `INSERT INTO conversation_summaries VALUES (?, '', '', ?, ?, ?, ?, '', ?, 'research', ?, 1, 0, 0, '0001-01-01 00:00:00+00:00')`,
      subId,
      14,
      iso(ts(1, -1)),
      JSON.stringify([`file://${projWeb}`]),
      "CASCADE_RUN_STATUS_IDLE",
      "proj-web",
      rootId
    );
    sdb.run(
      `INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, '', '', 0, 0, 0, ?)`,
      archivedId,
      "Evaluate distributed cache eviction latency",
      "Evaluate distributed cache eviction latency",
      22,
      iso(ts(34)),
      JSON.stringify([`file://${projMl}`]),
      "CASCADE_RUN_STATUS_IDLE",
      "proj-ml",
      iso(ts(34))
    );
    sdb.run(`INSERT INTO conversation_parents VALUES (?, ?)`, subId, rootId);
    sdb.run(
      `INSERT INTO conversations_fts (conversation_id, chunk_index, archived, title, workspace, user_body, agent_body) VALUES (?, 0, 1, ?, ?, ?, ?)`,
      archivedId,
      "Evaluate distributed cache eviction latency",
      projMl,
      "Benchmark LRU vs W-TinyLFU on 10M request replay.",
      "W-TinyLFU raised hit ratio by 6.4% while holding p99 under 0.9ms."
    );
  } finally {
    sdb.close();
  }

  // 2. Per-conversation SQLite DBs in conversations/<uuid>.db
  const convDir = path.join(targetDir, "conversations");
  fs.mkdirSync(convDir, { recursive: true });
  for (const [id, daysAgo] of [
    [rootId, 1],
    [subId, 1],
    [archivedId, 34],
  ] as const) {
    const cdbPath = path.join(convDir, `${id}.db`);
    const cdb = await openSqlite(cdbPath, { readonly: false, create: true });
    try {
      cdb.exec(`
        CREATE TABLE trajectory_meta (trajectory_id TEXT PRIMARY KEY, cascade_id TEXT);
        CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, step_payload BLOB);
      `);
      cdb.run(`INSERT INTO trajectory_meta VALUES (?, ?)`, id, id);
      cdb.run(
        `INSERT INTO steps VALUES (0, 1, ?)`,
        Buffer.from("synthetic protobuf step payload ".repeat(120))
      );
    } finally {
      cdb.close();
    }
    const mtime = new Date(ts(daysAgo));
    fs.utimesSync(cdbPath, mtime, mtime);
  }

  // 3. brain/<uuid>/ transcripts, step logs, scratch, and artifacts
  const rootBrain = path.join(targetDir, "brain", rootId);
  writeJsonl(
    path.join(rootBrain, ".system_generated", "logs", "transcript.jsonl"),
    [
      {
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        status: "DONE",
        created_at: iso(ts(2)),
        content:
          "<USER_REQUEST>\nRedesign the workspace navigation so 6+ AI coding agents stay clean without wrapping.\n</USER_REQUEST>",
      },
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: iso(ts(1)),
        model: "gemini-4-hydrogen-high",
        input_tokens: 18500,
        cache_read_tokens: 9200,
        output_tokens: 1450,
        thought:
          "A collapsible left agent rail plus unified 4-KPI summary strip scales smoothly to 10+ trajectory formats.",
        content:
          "Implemented the collapsible left agent sidebar, centralized agent registry, contextual source filter, and vertical maintenance modal.",
        tool_calls: [
          {
            name: "edit_file",
            args: { Path: "src/web/App.tsx" },
          },
        ],
      },
    ]
  );
  fs.mkdirSync(path.join(rootBrain, ".system_generated", "steps", "1"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(rootBrain, ".system_generated", "steps", "1", "output.txt"),
    "large command stdout dump\n".repeat(1200),
    "utf8"
  );
  fs.mkdirSync(path.join(rootBrain, "scratch"), { recursive: true });
  fs.writeFileSync(
    path.join(rootBrain, "scratch", "layout_notes.md"),
    "# Layout notes\n",
    "utf8"
  );

  const subBrain = path.join(targetDir, "brain", subId);
  writeJsonl(
    path.join(subBrain, ".system_generated", "logs", "transcript.jsonl"),
    [
      {
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        status: "DONE",
        created_at: iso(ts(1, -2)),
        content: "Survey existing UI components and color tokens.",
      },
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: iso(ts(1, -1)),
        model: "gemini-4-flash",
        input_tokens: 4200,
        output_tokens: 410,
        content: "Catalogued 6 component files and Tailwind dark/light tokens.",
      },
    ]
  );

  // Orphaned brain + annotation + presence
  const orphanBrain = path.join(targetDir, "brain", orphanId);
  fs.mkdirSync(path.join(orphanBrain, ".system_generated", "steps", "0"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(orphanBrain, ".system_generated", "steps", "0", "output.txt"),
    "orphaned step output\n".repeat(400),
    "utf8"
  );

  // 4. annotations/*.pbtxt & presence/*.lock
  fs.mkdirSync(path.join(targetDir, "annotations"), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "annotations", `${rootId}.pbtxt`),
    `title:"Redesign multi-agent trajectory workspace UI"\n`,
    "utf8"
  );
  fs.writeFileSync(
    path.join(targetDir, "annotations", `${archivedId}.pbtxt`),
    `title:"Evaluate distributed cache eviction latency"  archived:true\n`,
    "utf8"
  );
  fs.writeFileSync(
    path.join(targetDir, "annotations", `${orphanId}.pbtxt`),
    `title:"Deleted conversation annotation"\n`,
    "utf8"
  );
  fs.mkdirSync(path.join(targetDir, "presence"), { recursive: true });
  fs.writeFileSync(path.join(targetDir, "presence", `${rootId}.lock`), "", "utf8");
  fs.writeFileSync(path.join(targetDir, "presence", `${orphanId}.lock`), "", "utf8");

  // 5. Aux caches (log/, cache/, crashes/, brain/tempmediaStorage/)
  fs.mkdirSync(path.join(targetDir, "log"), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "log", "cli-demo.log"),
    "[info] hub listening\n".repeat(400),
    "utf8"
  );
  fs.mkdirSync(path.join(targetDir, "cache"), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "cache", "index.bin"),
    Buffer.alloc(12_000, 0x55)
  );
  fs.mkdirSync(path.join(targetDir, "brain", "tempmediaStorage"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(targetDir, "brain", "tempmediaStorage", "preview.png"),
    Buffer.alloc(16_000, 0x22)
  );

  // 6. Protected files that must NEVER be deleted
  fs.writeFileSync(
    path.join(targetDir, "installation_id"),
    "demo-installation-id-protected\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(targetDir, "antigravity_state.pbtxt"),
    "onboarding_completed: true\n",
    "utf8"
  );
  fs.mkdirSync(path.join(targetDir, "mcp"), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "mcp", "servers.json"),
    JSON.stringify({ protected: true }),
    "utf8"
  );

  return targetDir;
}

/**
 * Generates a realistic synthetic Pi coding agent (`~/.pi/agent`) fixture:
 * - Tree-structured v3 JSONL session with branches, compaction, labels, usage, edit diff, and session_info title
 * - Forked v3 JSONL session (`parentSession`) with `! bash` execution
 * - Legacy v2 JSONL session without `session_info` (title falls back to first user message)
 * - Empty `--<encoded-cwd>--` project directory & `pi-debug.log` for maintenance actions
 * - Protected `auth.json`, `settings.json`, `bin/`, `git/`, and `extensions/`
 */
export async function createPiDemoFixture(
  targetDir: string,
  nowMs = Date.now()
): Promise<string> {
  fs.mkdirSync(targetDir, { recursive: true });

  const ts = (daysAgo: number, hourOffset = 0) =>
    nowMs - daysAgo * DAY_MS + hourOffset * 3600 * 1000;
  const iso = (ms: number) => new Date(ms).toISOString();
  const fileStamp = (ms: number) => iso(ms).replace(/[:.]/g, "-");

  const projWeb = "/Users/dev/projects/acme-web";
  const projApi = "/Users/dev/projects/billing-api";
  const projMl = "/Users/dev/projects/deep-swe";

  const sessionsRoot = path.join(targetDir, "sessions");
  const webDir = path.join(sessionsRoot, "--Users-dev-projects-acme-web--");
  const apiDir = path.join(sessionsRoot, "--Users-dev-projects-billing-api--");
  const mlDir = path.join(sessionsRoot, "--Users-dev-projects-deep-swe--");
  const emptyDir = path.join(
    sessionsRoot,
    "--Users-dev-projects-archived-scratch--"
  );
  fs.mkdirSync(webDir, { recursive: true });
  fs.mkdirSync(apiDir, { recursive: true });
  fs.mkdirSync(mlDir, { recursive: true });
  fs.mkdirSync(emptyDir, { recursive: true });

  // 1. Branched + compacted v3 session with custom name, thinking, edit diff, and label
  const s1Id = "019b1111-1111-7111-8111-111111111111";
  const s1Created = ts(2, -3);
  const s1Updated = ts(1, -1);
  const s1Path = path.join(webDir, `${fileStamp(s1Created)}_${s1Id}.jsonl`);
  writeJsonl(s1Path, [
    {
      type: "session",
      version: 3,
      id: s1Id,
      timestamp: iso(s1Created),
      cwd: projWeb,
    },
    {
      type: "message",
      id: "a1000001",
      parentId: null,
      timestamp: iso(s1Created),
      message: {
        role: "system",
        content: "",
        sections: {
          preamble: "You are Pi, a fast terminal coding agent.",
          cwd: projWeb,
        },
        toolsAdded: [{ name: "read" }, { name: "edit" }, { name: "bash" }],
        timestamp: s1Created,
      },
    },
    {
      type: "thinking_level_change",
      id: "a1000002",
      parentId: "a1000001",
      timestamp: iso(s1Created + 500),
      thinkingLevel: "high",
    },
    {
      type: "message",
      id: "a1000003",
      parentId: "a1000002",
      timestamp: iso(s1Created + 1000),
      message: {
        role: "user",
        content:
          "Build a zero-copy NDJSON stream parser in src/stream/ndjson.ts that handles multi-byte UTF-8 boundaries cleanly.",
        timestamp: s1Created + 1000,
      },
    },
    // Abandoned alternate branch from a1000003
    {
      type: "message",
      id: "dead0001",
      parentId: "a1000003",
      timestamp: iso(s1Created + 1500),
      message: {
        role: "assistant",
        content: [
          {
            type: "text",
            text: "Attempt 1: splitting buffers naively with toString('utf8') — abandoned due to split surrogate pairs.",
          },
        ],
        api: "anthropic-messages",
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        usage: {
          input: 1800,
          output: 320,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2120,
          cost: { input: 0.0054, output: 0.0048, cacheRead: 0, cacheWrite: 0, total: 0.0102 },
        },
        stopReason: "stop",
        timestamp: s1Created + 1500,
      },
    },
    // Active branch via branch_summary
    {
      type: "branch_summary",
      id: "a1000004",
      parentId: "a1000003",
      timestamp: iso(s1Created + 2000),
      fromId: "dead0001",
      summary:
        "Abandoned naive Buffer.toString() splitting; switching to StringDecoder('utf8') with incremental newline scanning.",
    },
    {
      type: "compaction",
      id: "a1000005",
      parentId: "a1000004",
      timestamp: iso(s1Created + 3000),
      summary:
        "Agreed on StringDecoder('utf8') streaming parser design with bounded line buffers.",
      firstKeptEntryId: "a1000004",
      tokensBefore: 14200,
    },
    {
      type: "model_change",
      id: "a1000006",
      parentId: "a1000005",
      timestamp: iso(s1Created + 3500),
      provider: "anthropic",
      modelId: "claude-opus-4-5",
    },
    {
      type: "usage",
      id: "a1000007",
      parentId: "a1000006",
      timestamp: iso(s1Created + 3600),
      kind: "cache_warm",
      provider: "anthropic",
      model: "claude-opus-4-5",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 12000,
        cacheWrite: 0,
        totalTokens: 12000,
        cost: { input: 0, output: 0, cacheRead: 0.0036, cacheWrite: 0, total: 0.0036 },
      },
    },
    {
      type: "message",
      id: "a1000008",
      parentId: "a1000007",
      timestamp: iso(s1Updated - 2000),
      message: {
        role: "assistant",
        content: [
          {
            type: "thinking",
            thinking:
              "Using StringDecoder('utf8') guarantees incomplete multi-byte sequences stay buffered across chunks without copying.",
          },
          {
            type: "toolCall",
            id: "call_edit_ndjson",
            name: "edit",
            arguments: {
              path: "src/stream/ndjson.ts",
              oldText: "const text = chunk.toString('utf8');",
              newText: "const text = decoder.write(chunk);",
            },
          },
          {
            type: "text",
            text: "Updated `src/stream/ndjson.ts` to stream chunks through `StringDecoder('utf8')` and flush trailing lines on EOF.",
          },
        ],
        api: "anthropic-messages",
        provider: "anthropic",
        model: "claude-opus-4-5",
        thinkingLevel: "high",
        usage: {
          input: 9400,
          output: 1250,
          cacheRead: 6200,
          cacheWrite: 1100,
          reasoning: 420,
          totalTokens: 17950,
          cost: {
            input: 0.047,
            output: 0.031,
            cacheRead: 0.003,
            cacheWrite: 0.006,
            total: 0.087,
          },
        },
        stopReason: "toolUse",
        timestamp: s1Updated - 2000,
      },
    },
    {
      type: "message",
      id: "a1000009",
      parentId: "a1000008",
      timestamp: iso(s1Updated - 1000),
      message: {
        role: "toolResult",
        toolCallId: "call_edit_ndjson",
        toolName: "edit",
        content: [{ type: "text", text: "Successfully replaced text in src/stream/ndjson.ts." }],
        isError: false,
        timestamp: s1Updated - 1000,
      },
    },
    {
      type: "label",
      id: "a1000010",
      parentId: "a1000009",
      timestamp: iso(s1Updated - 500),
      targetId: "a1000008",
      label: "decoder-fix",
    },
    {
      type: "session_info",
      id: "a1000011",
      parentId: "a1000010",
      timestamp: iso(s1Updated),
      name: "Implement zero-copy NDJSON stream parser",
    },
  ]);
  fs.utimesSync(s1Path, new Date(s1Updated), new Date(s1Updated));

  // 2. Forked v3 session with direct `! bash` execution
  const s2Id = "019b2222-2222-7222-8222-222222222222";
  const s2Created = ts(4, -2);
  const s2Updated = ts(4);
  const s2Path = path.join(apiDir, `${fileStamp(s2Created)}_${s2Id}.jsonl`);
  writeJsonl(s2Path, [
    {
      type: "session",
      version: 3,
      id: s2Id,
      timestamp: iso(s2Created),
      cwd: projApi,
      parentSession: s1Path,
    },
    {
      type: "message",
      id: "b2000001",
      parentId: null,
      timestamp: iso(s2Created),
      message: {
        role: "user",
        content: "Reuse the NDJSON parser for invoice webhook batch ingestion and benchmark 100k records.",
        timestamp: s2Created,
      },
    },
    {
      type: "message",
      id: "b2000002",
      parentId: "b2000001",
      timestamp: iso(s2Created + 2000),
      message: {
        role: "bashExecution",
        command: "cargo test --release invoice_stream",
        output: "test invoice_stream_100k ... ok (0.14s)\n".repeat(40),
        exitCode: 0,
        cancelled: false,
        truncated: false,
        timestamp: s2Created + 2000,
      },
    },
    {
      type: "message",
      id: "b2000003",
      parentId: "b2000002",
      timestamp: iso(s2Updated),
      message: {
        role: "assistant",
        content: [
          {
            type: "text",
            text: "100k invoice webhook records parsed in 140ms with flat 12 MB RSS.",
          },
        ],
        api: "openai-responses",
        provider: "openai",
        model: "gpt-5.2-codex",
        usage: {
          input: 5200,
          output: 610,
          cacheRead: 2400,
          cacheWrite: 0,
          totalTokens: 8210,
          cost: { input: 0.015, output: 0.009, cacheRead: 0.001, cacheWrite: 0, total: 0.025 },
        },
        stopReason: "stop",
        timestamp: s2Updated,
      },
    },
    {
      type: "session_info",
      id: "b2000004",
      parentId: "b2000003",
      timestamp: iso(s2Updated),
      name: "Benchmark 100k NDJSON invoice ingestion",
    },
  ]);
  fs.utimesSync(s2Path, new Date(s2Updated), new Date(s2Updated));

  // 3. Older v2 session (28 days old) without session_info (falls back to first user message)
  const s3Id = "019b3333-3333-7333-8333-333333333333";
  const s3Created = ts(29);
  const s3Updated = ts(28);
  const s3Path = path.join(mlDir, `${fileStamp(s3Created)}_${s3Id}.jsonl`);
  writeJsonl(s3Path, [
    {
      type: "session",
      version: 2,
      id: s3Id,
      timestamp: iso(s3Created),
      cwd: projMl,
    },
    {
      type: "message",
      id: "c3000001",
      parentId: null,
      timestamp: iso(s3Created),
      message: {
        role: "user",
        content: "Profile KV-cache paging overhead across 8xH100 evaluation workers",
        timestamp: s3Created,
      },
    },
    {
      type: "message",
      id: "c3000002",
      parentId: "c3000001",
      timestamp: iso(s3Updated),
      message: {
        role: "assistant",
        content: [
          {
            type: "text",
            text: "Pinned block-table allocations cut p95 step latency by 18.4%.\n" + "metric row ".repeat(180),
          },
        ],
        api: "anthropic-messages",
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        usage: {
          input: 14000,
          output: 2100,
          cacheRead: 8000,
          cacheWrite: 0,
          totalTokens: 24100,
          cost: { input: 0.042, output: 0.031, cacheRead: 0.002, cacheWrite: 0, total: 0.075 },
        },
        stopReason: "stop",
        timestamp: s3Updated,
      },
    },
  ]);
  fs.utimesSync(s3Path, new Date(s3Updated), new Date(s3Updated));

  // Debug log for maintenance testing
  fs.writeFileSync(
    path.join(targetDir, "pi-debug.log"),
    "[pi-debug] session tree loaded\n".repeat(380),
    "utf8"
  );

  // Protected user config, credentials, binaries & packages (MUST NEVER be modified)
  writeJson(path.join(targetDir, "auth.json"), {});
  writeJson(path.join(targetDir, "settings.json"), {
    lastChangelogVersion: "1.5.2",
    theme: "dark",
  });
  writeJson(path.join(targetDir, "models-store.json"), {});
  fs.mkdirSync(path.join(targetDir, "bin"), { recursive: true });
  fs.writeFileSync(path.join(targetDir, "bin", "rg"), Buffer.alloc(8192, 0x7f));
  fs.mkdirSync(path.join(targetDir, "git", "github.com", "example", "ext"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(targetDir, "git", "github.com", "example", "ext", "README.md"),
    "# Demo Pi extension package\n",
    "utf8"
  );
  fs.mkdirSync(path.join(targetDir, "extensions"), { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, "extensions", "helper.ts"),
    "export default function() {}\n",
    "utf8"
  );

  return targetDir;
}
