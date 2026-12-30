import {
  makeSessionKey,
  type PeekMessage,
  type PeekPart,
  type SessionDetail,
  type SessionSummary,
} from "../../shared/types.js";
import {
  chunkArray,
  getReferencingForeignKeys,
  getTableColumns,
  listTables,
  normalizeEpochMs,
  safeJsonParse,
  type SqliteDb,
} from "../sqlite-driver.js";
import {
  extractModelLabel,
  normalizeDiffs,
  normalizePart,
} from "./part-parser.js";

function optCol(cols: Set<string>, name: string, alias = name): string {
  return cols.has(name) ? `s."${name}" AS "${alias}"` : `NULL AS "${alias}"`;
}

export function scanSqliteV1(
  db: SqliteDb,
  tables: Set<string>
): { available: boolean; sessions: SessionSummary[] } {
  if (!tables.has("session")) {
    return { available: false, sessions: [] };
  }

  const sCols = getTableColumns(db, "session");
  if (!sCols.has("id")) {
    return { available: false, sessions: [] };
  }

  // Optional project table for fallback working directory & archived project inheritance
  const projectMap = new Map<string, string>();
  const projectArchivedMap = new Map<string, number>();
  if (tables.has("project")) {
    const pCols = getTableColumns(db, "project");
    const dirCol = pCols.has("worktree")
      ? "worktree"
      : pCols.has("directory")
      ? "directory"
      : null;
    const hasProjArchived = pCols.has("time_archived");
    if (pCols.has("id") && (dirCol || hasProjArchived)) {
      const dirExpr = dirCol ? `"${dirCol}" AS dir` : `NULL AS dir`;
      const archExpr = hasProjArchived
        ? `"time_archived" AS time_archived`
        : `NULL AS time_archived`;
      const pRows = db.all<{
        id: string;
        dir: string | null;
        time_archived: unknown;
      }>(`SELECT id, ${dirExpr}, ${archExpr} FROM project`);
      for (const r of pRows) {
        if (r.dir) projectMap.set(r.id, r.dir);
        if (r.time_archived !== null && r.time_archived !== undefined) {
          const archMs = normalizeEpochMs(r.time_archived, 0);
          if (archMs > 0) projectArchivedMap.set(r.id, archMs);
        }
      }
    }
  }

  // Aggregate message counts & bytes per session
  const msgStats = new Map<string, { count: number; bytes: number }>();
  if (tables.has("message")) {
    const mCols = getTableColumns(db, "message");
    if (mCols.has("session_id")) {
      const byteExpr = mCols.has("data")
        ? "COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0)"
        : "0";
      const rows = db.all<{ session_id: string; cnt: number; bytes: number }>(
        `SELECT session_id, COUNT(*) AS cnt, ${byteExpr} AS bytes FROM message GROUP BY +session_id`
      );
      for (const r of rows) {
        msgStats.set(r.session_id, {
          count: Number(r.cnt ?? 0),
          bytes: Number(r.bytes ?? 0),
        });
      }
    }
  }

  // Aggregate part counts & bytes per session
  const partStats = new Map<string, { count: number; bytes: number }>();
  if (tables.has("part")) {
    const ptCols = getTableColumns(db, "part");
    if (ptCols.has("session_id")) {
      const byteExpr = ptCols.has("data")
        ? "COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0)"
        : "0";
      const rows = db.all<{ session_id: string; cnt: number; bytes: number }>(
        `SELECT session_id, COUNT(*) AS cnt, ${byteExpr} AS bytes FROM part GROUP BY +session_id`
      );
      for (const r of rows) {
        partStats.set(r.session_id, {
          count: Number(r.cnt ?? 0),
          bytes: Number(r.bytes ?? 0),
        });
      }
    }
  }

  const diffSizeExpr = sCols.has("summary_diffs")
    ? `COALESCE(LENGTH(CAST(s."summary_diffs" AS BLOB)), 0)`
    : "0";

  const selectCols = [
    `s."id" AS id`,
    optCol(sCols, "project_id"),
    optCol(sCols, "parent_id"),
    optCol(sCols, "slug"),
    optCol(sCols, "directory"),
    optCol(sCols, "path"),
    optCol(sCols, "title"),
    optCol(sCols, "version"),
    optCol(sCols, "model"),
    optCol(sCols, "cost"),
    optCol(sCols, "tokens_input"),
    optCol(sCols, "tokens_output"),
    optCol(sCols, "tokens_reasoning"),
    optCol(sCols, "time_created"),
    optCol(sCols, "time_updated"),
    optCol(sCols, "time_archived"),
    `${diffSizeExpr} AS diff_bytes`,
  ];

  const rows = db.all<Record<string, unknown>>(
    `SELECT ${selectCols.join(", ")} FROM session s`
  );

  const sessions: SessionSummary[] = rows.map((row) => {
    const id = String(row.id);
    const projectId =
      typeof row.project_id === "string" ? row.project_id : null;
    const parentId = typeof row.parent_id === "string" ? row.parent_id : null;
    const directory =
      (typeof row.directory === "string" && row.directory) ||
      (typeof row.path === "string" && row.path) ||
      (projectId ? projectMap.get(projectId) ?? null : null);
    const slug = typeof row.slug === "string" ? row.slug : null;
    const title =
      (typeof row.title === "string" && row.title.trim()) || slug || id;

    const timeCreated = normalizeEpochMs(row.time_created, 0);
    const timeUpdated = normalizeEpochMs(row.time_updated, timeCreated);
    const ownArchived =
      row.time_archived !== null && row.time_archived !== undefined
        ? normalizeEpochMs(row.time_archived, 0) || null
        : null;
    const timeArchived =
      ownArchived ?? (projectId ? projectArchivedMap.get(projectId) ?? null : null);

    const ms = msgStats.get(id) ?? { count: 0, bytes: 0 };
    const ps = partStats.get(id) ?? { count: 0, bytes: 0 };
    const diffBytes = Number(row.diff_bytes ?? 0);
    const sessionOverhead = 512 + (title.length * 2);

    return {
      key: makeSessionKey("sqlite-v1", id),
      id,
      agent: "opencode",
      source: "sqlite-v1",
      title,
      slug,
      projectId,
      directory,
      parentId,
      parentKey: parentId ? makeSessionKey("sqlite-v1", parentId) : null,
      childKeys: [],
      isSubagent: parentId !== null,
      version: typeof row.version === "string" ? row.version : null,
      model: extractModelLabel(row.model),
      timeCreated,
      timeUpdated,
      timeArchived,
      messageCount: ms.count,
      partCount: ps.count,
      eventCount: 0,
      hasDiff: diffBytes > 2,
      bytes: {
        session: sessionOverhead,
        messages: ms.bytes,
        parts: ps.bytes,
        events: 0,
        diffs: diffBytes,
        total: sessionOverhead + ms.bytes + ps.bytes + diffBytes,
      },
      cost: typeof row.cost === "number" ? row.cost : null,
      tokensInput:
        typeof row.tokens_input === "number" ? row.tokens_input : null,
      tokensOutput:
        typeof row.tokens_output === "number" ? row.tokens_output : null,
      tokensReasoning:
        typeof row.tokens_reasoning === "number" ? row.tokens_reasoning : null,
      duplicateInSources: [],
      isMigratedLegacy: false,
    };
  });

  return { available: true, sessions };
}

export function getSqliteV1Summary(
  db: SqliteDb,
  tables: Set<string>,
  sessionId: string
): SessionSummary | null {
  if (!tables.has("session")) return null;
  const sCols = getTableColumns(db, "session");
  if (!sCols.has("id")) return null;

  const diffSizeExpr = sCols.has("summary_diffs")
    ? `COALESCE(LENGTH(CAST(s."summary_diffs" AS BLOB)), 0)`
    : "0";
  const selectCols = [
    `s."id" AS id`,
    optCol(sCols, "project_id"),
    optCol(sCols, "parent_id"),
    optCol(sCols, "slug"),
    optCol(sCols, "directory"),
    optCol(sCols, "path"),
    optCol(sCols, "title"),
    optCol(sCols, "version"),
    optCol(sCols, "model"),
    optCol(sCols, "cost"),
    optCol(sCols, "tokens_input"),
    optCol(sCols, "tokens_output"),
    optCol(sCols, "tokens_reasoning"),
    optCol(sCols, "time_created"),
    optCol(sCols, "time_updated"),
    optCol(sCols, "time_archived"),
    `${diffSizeExpr} AS diff_bytes`,
  ];

  const row = db.get<Record<string, unknown>>(
    `SELECT ${selectCols.join(", ")} FROM session s WHERE s."id" = ?`,
    sessionId
  );
  if (!row) return null;

  const id = String(row.id);
  const projectId = typeof row.project_id === "string" ? row.project_id : null;
  const parentId = typeof row.parent_id === "string" ? row.parent_id : null;

  let projectDir: string | null = null;
  let projectArchived: number | null = null;
  if (projectId && tables.has("project")) {
    const pCols = getTableColumns(db, "project");
    const dirCol = pCols.has("worktree")
      ? "worktree"
      : pCols.has("directory")
      ? "directory"
      : null;
    const hasProjArchived = pCols.has("time_archived");
    if (pCols.has("id") && (dirCol || hasProjArchived)) {
      const dirExpr = dirCol ? `"${dirCol}" AS dir` : `NULL AS dir`;
      const archExpr = hasProjArchived
        ? `"time_archived" AS time_archived`
        : `NULL AS time_archived`;
      const pRow = db.get<{ dir: string | null; time_archived: unknown }>(
        `SELECT ${dirExpr}, ${archExpr} FROM project WHERE id = ?`,
        projectId
      );
      projectDir = pRow?.dir ?? null;
      if (
        pRow &&
        pRow.time_archived !== null &&
        pRow.time_archived !== undefined
      ) {
        projectArchived = normalizeEpochMs(pRow.time_archived, 0) || null;
      }
    }
  }

  let msgCount = 0;
  let msgBytes = 0;
  if (tables.has("message")) {
    const mCols = getTableColumns(db, "message");
    if (mCols.has("session_id")) {
      const byteExpr = mCols.has("data")
        ? "COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0)"
        : "0";
      const r = db.get<{ cnt: number; bytes: number }>(
        `SELECT COUNT(*) AS cnt, ${byteExpr} AS bytes FROM message WHERE session_id = ?`,
        id
      );
      msgCount = Number(r?.cnt ?? 0);
      msgBytes = Number(r?.bytes ?? 0);
    }
  }

  let partCount = 0;
  let partBytes = 0;
  if (tables.has("part")) {
    const ptCols = getTableColumns(db, "part");
    if (ptCols.has("session_id")) {
      const byteExpr = ptCols.has("data")
        ? "COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0)"
        : "0";
      const r = db.get<{ cnt: number; bytes: number }>(
        `SELECT COUNT(*) AS cnt, ${byteExpr} AS bytes FROM part WHERE session_id = ?`,
        id
      );
      partCount = Number(r?.cnt ?? 0);
      partBytes = Number(r?.bytes ?? 0);
    }
  }

  const childKeys: string[] = [];
  if (sCols.has("parent_id")) {
    const children = db.all<{ id: string }>(
      `SELECT id FROM session WHERE parent_id = ?`,
      id
    );
    for (const c of children) childKeys.push(makeSessionKey("sqlite-v1", c.id));
  }

  const directory =
    (typeof row.directory === "string" && row.directory) ||
    (typeof row.path === "string" && row.path) ||
    projectDir;
  const slug = typeof row.slug === "string" ? row.slug : null;
  const title =
    (typeof row.title === "string" && row.title.trim()) || slug || id;
  const timeCreated = normalizeEpochMs(row.time_created, 0);
  const timeUpdated = normalizeEpochMs(row.time_updated, timeCreated);
  const ownArchived =
    row.time_archived !== null && row.time_archived !== undefined
      ? normalizeEpochMs(row.time_archived, 0) || null
      : null;
  const timeArchived = ownArchived ?? projectArchived;
  const diffBytes = Number(row.diff_bytes ?? 0);
  const sessionOverhead = 512 + title.length * 2;

  return {
    key: makeSessionKey("sqlite-v1", id),
    id,
    agent: "opencode",
    source: "sqlite-v1",
    title,
    slug,
    projectId,
    directory,
    parentId,
    parentKey: parentId ? makeSessionKey("sqlite-v1", parentId) : null,
    childKeys,
    isSubagent: parentId !== null,
    version: typeof row.version === "string" ? row.version : null,
    model: extractModelLabel(row.model),
    timeCreated,
    timeUpdated,
    timeArchived,
    messageCount: msgCount,
    partCount,
    eventCount: 0,
    hasDiff: diffBytes > 2,
    bytes: {
      session: sessionOverhead,
      messages: msgBytes,
      parts: partBytes,
      events: 0,
      diffs: diffBytes,
      total: sessionOverhead + msgBytes + partBytes + diffBytes,
    },
    cost: typeof row.cost === "number" ? row.cost : null,
    tokensInput: typeof row.tokens_input === "number" ? row.tokens_input : null,
    tokensOutput:
      typeof row.tokens_output === "number" ? row.tokens_output : null,
    tokensReasoning:
      typeof row.tokens_reasoning === "number" ? row.tokens_reasoning : null,
    duplicateInSources: [],
    isMigratedLegacy: false,
  };
}

export function peekSqliteV1Session(
  db: SqliteDb,
  dbPath: string,
  tables: Set<string>,
  summary: SessionSummary
): SessionDetail | null {
  if (!tables.has("session")) return null;
  const rawSession = db.get<Record<string, unknown>>(
    `SELECT * FROM session WHERE id = ?`,
    summary.id
  );
  if (!rawSession) return null;

  const partsByMessage = new Map<string, PeekPart[]>();
  if (tables.has("part")) {
    const ptCols = getTableColumns(db, "part");
    const orderBy = ptCols.has("time_created")
      ? "ORDER BY time_created ASC, id ASC"
      : "ORDER BY id ASC";
    const partRows = db.all<Record<string, unknown>>(
      `SELECT * FROM part WHERE session_id = ? ${orderBy}`,
      summary.id
    );
    for (const pr of partRows) {
      const msgId = String(pr.message_id ?? "");
      const list = partsByMessage.get(msgId) ?? [];
      list.push(normalizePart(String(pr.id ?? list.length), pr.data ?? pr));
      partsByMessage.set(msgId, list);
    }
  }

  const messages: PeekMessage[] = [];
  if (tables.has("message")) {
    const mCols = getTableColumns(db, "message");
    const orderBy = mCols.has("time_created")
      ? "ORDER BY time_created ASC, id ASC"
      : "ORDER BY id ASC";
    const msgRows = db.all<Record<string, unknown>>(
      `SELECT * FROM message WHERE session_id = ? ${orderBy}`,
      summary.id
    );
    for (const mr of msgRows) {
      const msgId = String(mr.id);
      const parsedData = safeJsonParse<Record<string, unknown>>(mr.data) ?? {};
      const role =
        (typeof parsedData.role === "string" && parsedData.role) ||
        (typeof mr.role === "string" && mr.role) ||
        "unknown";
      const model =
        extractModelLabel(parsedData.model) ??
        extractModelLabel({
          providerID: parsedData.providerID,
          modelID: parsedData.modelID,
        });
      const parts = partsByMessage.get(msgId) ?? [];
      if (parts.length === 0 && typeof parsedData.content === "string") {
        parts.push({
          id: `${msgId}:content`,
          type: "text",
          text: parsedData.content,
          raw: parsedData,
        });
      }
      messages.push({
        id: msgId,
        role,
        seq: null,
        timeCreated: normalizeEpochMs(mr.time_created, 0) || null,
        model,
        parts,
        raw: parsedData,
      });
    }
  }

  const diffs = normalizeDiffs(rawSession.summary_diffs);

  return {
    summary,
    messages,
    diffs,
    eventBreakdown: [],
    sampleEvents: [],
    storagePaths: [`${dbPath} (tables: session, message, part)`],
    rawSession,
  };
}

export function deleteSqliteV1Sessions(
  db: SqliteDb,
  sessionIds: string[]
): { deletedIds: string[]; rowsRemoved: number } {
  if (sessionIds.length === 0) return { deletedIds: [], rowsRemoved: 0 };
  const tables = listTables(db);
  if (!tables.has("session")) return { deletedIds: [], rowsRemoved: 0 };

  const fkRefs = getReferencingForeignKeys(db, "session", tables);
  const childTables = new Map<string, string>();
  for (const ref of fkRefs) {
    childTables.set(ref.table, ref.fromColumn);
  }
  for (const known of ["part", "message", "todo", "session_share"]) {
    if (tables.has(known) && !childTables.has(known)) {
      const cols = getTableColumns(db, known);
      if (cols.has("session_id")) {
        childTables.set(known, "session_id");
      }
    }
  }

  // Delete deepest children first (part -> message -> others -> session)
  const orderedChildren = Array.from(childTables.entries()).sort(([a], [b]) => {
    const rank = (t: string) => (t === "part" ? 0 : t === "message" ? 1 : 2);
    return rank(a) - rank(b);
  });

  let rowsRemoved = 0;
  const deletedIds: string[] = [];

  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("BEGIN IMMEDIATE;");
  try {
    for (const chunk of chunkArray(sessionIds, 400)) {
      const placeholders = chunk.map(() => "?").join(", ");

      // Track which IDs actually exist in session table
      const existing = db.all<{ id: string }>(
        `SELECT id FROM session WHERE id IN (${placeholders})`,
        ...chunk
      );
      const existingIds = existing.map((r) => r.id);
      if (existingIds.length === 0) continue;

      const exPh = existingIds.map(() => "?").join(", ");

      // Clear parent_id references on any surviving child sessions so FK won't block
      const sCols = getTableColumns(db, "session");
      if (sCols.has("parent_id")) {
        db.run(
          `UPDATE session SET parent_id = NULL WHERE parent_id IN (${exPh}) AND id NOT IN (${exPh})`,
          ...existingIds,
          ...existingIds
        );
      }

      for (const [tbl, col] of orderedChildren) {
        const safeTbl = tbl.replace(/"/g, '""');
        const safeCol = col.replace(/"/g, '""');
        const res = db.run(
          `DELETE FROM "${safeTbl}" WHERE "${safeCol}" IN (${exPh})`,
          ...existingIds
        );
        rowsRemoved += res.changes;
      }

      const sRes = db.run(
        `DELETE FROM session WHERE id IN (${exPh})`,
        ...existingIds
      );
      rowsRemoved += sRes.changes;
      deletedIds.push(...existingIds);
    }

    db.exec("COMMIT;");
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }

  return { deletedIds, rowsRemoved };
}
