import fs from "node:fs";
import path from "node:path";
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
