import {
  makeSessionKey,
  type EventTypeBreakdown,
  type PeekMessage,
  type PeekPart,
  type SampleEventEntry,
  type SessionDetail,
  type SessionSummary,
} from "../../shared/types.js";
import {
  chunkArray,
  getReferencingForeignKeys,
  getTableColumns,
  listTables,
  normalizeEpochMs,
  type SqliteDb,
} from "../sqlite-driver.js";
import {
  extractModelLabel,
  normalizeDiffs,
  normalizePart,
  normalizeV2Message,
} from "./part-parser.js";

function optCol(cols: Set<string>, name: string, alias = name): string {
  return cols.has(name) ? `s."${name}" AS "${alias}"` : `NULL AS "${alias}"`;
}

interface EventSchemaInfo {
  aggCol: string;
  dataCol: string | null;
  typeCol: string | null;
  seqCol: string | null;
  timeCol: string | null;
}

export function detectEventSchema(
  db: SqliteDb,
  tables: Set<string>
): EventSchemaInfo | null {
  if (!tables.has("event")) return null;
  const cols = getTableColumns(db, "event");
  const aggCol = cols.has("aggregate_id")
    ? "aggregate_id"
    : cols.has("session_id")
    ? "session_id"
    : null;
  if (!aggCol) return null;
  return {
    aggCol,
    dataCol: cols.has("data") ? "data" : cols.has("payload") ? "payload" : null,
    typeCol: cols.has("type") ? "type" : null,
    seqCol: cols.has("seq") ? "seq" : null,
    timeCol: cols.has("time_created")
      ? "time_created"
      : cols.has("created")
      ? "created"
      : cols.has("created_at")
      ? "created_at"
      : null,
  };
}

export function scanSqliteV2(
  db: SqliteDb,
  tables: Set<string>
): { available: boolean; sessions: SessionSummary[] } {
  if (!tables.has("session_v2")) {
    return { available: false, sessions: [] };
  }

  const sCols = getTableColumns(db, "session_v2");
  if (!sCols.has("id")) {
    return { available: false, sessions: [] };
  }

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

  // Aggregate session_message stats
  const msgStats = new Map<string, { count: number; bytes: number }>();
  if (tables.has("session_message")) {
    const mCols = getTableColumns(db, "session_message");
    if (mCols.has("session_id")) {
      const byteExpr = mCols.has("data")
        ? "COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0)"
        : "0";
      const rows = db.all<{ session_id: string; cnt: number; bytes: number }>(
        `SELECT session_id, COUNT(*) AS cnt, ${byteExpr} AS bytes FROM session_message GROUP BY +session_id`
      );
      for (const r of rows) {
        msgStats.set(r.session_id, {
          count: Number(r.cnt ?? 0),
          bytes: Number(r.bytes ?? 0),
        });
      }
    }
  }

  // Aggregate session_part stats (newer 2.x builds)
  const partStats = new Map<string, { count: number; bytes: number }>();
  if (tables.has("session_part")) {
    const ptCols = getTableColumns(db, "session_part");
    if (ptCols.has("session_id")) {
      const byteExpr = ptCols.has("data")
        ? "COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0)"
        : "0";
      const rows = db.all<{ session_id: string; cnt: number; bytes: number }>(
        `SELECT session_id, COUNT(*) AS cnt, ${byteExpr} AS bytes FROM session_part GROUP BY +session_id`
      );
      for (const r of rows) {
        partStats.set(r.session_id, {
          count: Number(r.cnt ?? 0),
          bytes: Number(r.bytes ?? 0),
        });
      }
    }
  }

  // Aggregate append-only event log stats per session
  const eventStats = new Map<string, { count: number; bytes: number }>();
  const evSchema = detectEventSchema(db, tables);
  if (evSchema) {
    const byteExpr = evSchema.dataCol
      ? `COALESCE(SUM(LENGTH(CAST("${evSchema.dataCol}" AS BLOB))), 0)`
      : "0";
    const rows = db.all<{ agg_id: string; cnt: number; bytes: number }>(
      `SELECT "${evSchema.aggCol}" AS agg_id, COUNT(*) AS cnt, ${byteExpr} AS bytes FROM event GROUP BY +"${evSchema.aggCol}"`
    );
    for (const r of rows) {
      if (r.agg_id) {
        eventStats.set(String(r.agg_id), {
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
    `SELECT ${selectCols.join(", ")} FROM session_v2 s`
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
    const es = eventStats.get(id) ?? { count: 0, bytes: 0 };
    const diffBytes = Number(row.diff_bytes ?? 0);
    const sessionOverhead = 512 + title.length * 2;

    return {
      key: makeSessionKey("sqlite-v2", id),
      id,
      agent: "opencode",
      source: "sqlite-v2",
      title,
      slug,
      projectId,
      directory,
      parentId,
      parentKey: parentId ? makeSessionKey("sqlite-v2", parentId) : null,
      childKeys: [],
      isSubagent: parentId !== null,
      version: typeof row.version === "string" ? row.version : null,
      model: extractModelLabel(row.model),
      timeCreated,
      timeUpdated,
      timeArchived,
      messageCount: ms.count,
      partCount: ps.count,
      eventCount: es.count,
      hasDiff: diffBytes > 2,
      bytes: {
        session: sessionOverhead,
        messages: ms.bytes,
        parts: ps.bytes,
        events: es.bytes,
        diffs: diffBytes,
        total: sessionOverhead + ms.bytes + ps.bytes + es.bytes + diffBytes,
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

function buildOrphanEventConditions(
  tables: Set<string>,
  aggCol: string
): string[] {
  const conditions: string[] = [];
  if (tables.has("session_v2")) {
    conditions.push(`"${aggCol}" NOT IN (SELECT id FROM session_v2)`);
  }
  if (tables.has("session")) {
    conditions.push(`"${aggCol}" NOT IN (SELECT id FROM session)`);
  }
  if (conditions.length === 0) return [];
  // Exclude known non-session aggregates (global, project, workspace)
  conditions.push(`"${aggCol}" != 'global'`);
  if (tables.has("project")) {
    conditions.push(`"${aggCol}" NOT IN (SELECT id FROM project)`);
  }
  if (tables.has("workspace")) {
    conditions.push(`"${aggCol}" NOT IN (SELECT id FROM workspace)`);
  }
  return conditions;
}

export function getOrphanedEventStats(
  db: SqliteDb,
  tables: Set<string>
): { count: number; bytes: number; aggregateCount: number } {
  const evSchema = detectEventSchema(db, tables);
  if (!evSchema) return { count: 0, bytes: 0, aggregateCount: 0 };

  const conditions = buildOrphanEventConditions(tables, evSchema.aggCol);
  if (conditions.length === 0) {
    return { count: 0, bytes: 0, aggregateCount: 0 };
  }

  const byteExpr = evSchema.dataCol
    ? `COALESCE(SUM(LENGTH(CAST("${evSchema.dataCol}" AS BLOB))), 0)`
    : "0";
  const row = db.get<{ cnt: number; bytes: number; aggs: number }>(
    `SELECT COUNT(*) AS cnt, ${byteExpr} AS bytes, COUNT(DISTINCT "${evSchema.aggCol}") AS aggs
     FROM event
     WHERE ${conditions.join(" AND ")}`
  );

  return {
    count: Number(row?.cnt ?? 0),
    bytes: Number(row?.bytes ?? 0),
    aggregateCount: Number(row?.aggs ?? 0),
  };
}

export function purgeOrphanedEvents(db: SqliteDb): { eventsRemoved: number } {
  const tables = listTables(db);
  const evSchema = detectEventSchema(db, tables);
  if (!evSchema) return { eventsRemoved: 0 };

  const conditions = buildOrphanEventConditions(tables, evSchema.aggCol);
  if (conditions.length === 0) return { eventsRemoved: 0 };

  db.exec("BEGIN IMMEDIATE;");
  try {
    const res = db.run(
      `DELETE FROM event WHERE ${conditions.join(" AND ")}`
    );
    if (tables.has("event_sequence")) {
      const seqCols = getTableColumns(db, "event_sequence");
      if (seqCols.has("aggregate_id")) {
        const seqConds = buildOrphanEventConditions(tables, "aggregate_id");
        if (seqConds.length > 0) {
          db.run(`DELETE FROM event_sequence WHERE ${seqConds.join(" AND ")}`);
        }
      }
    }
    db.exec("COMMIT;");
    return { eventsRemoved: res.changes };
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }
}

export function getSqliteV2Summary(
  db: SqliteDb,
  tables: Set<string>,
  sessionId: string
): SessionSummary | null {
  if (!tables.has("session_v2")) return null;
  const sCols = getTableColumns(db, "session_v2");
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
    `SELECT ${selectCols.join(", ")} FROM session_v2 s WHERE s."id" = ?`,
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
  if (tables.has("session_message")) {
    const mCols = getTableColumns(db, "session_message");
    if (mCols.has("session_id")) {
      const byteExpr = mCols.has("data")
        ? "COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0)"
        : "0";
      const r = db.get<{ cnt: number; bytes: number }>(
        `SELECT COUNT(*) AS cnt, ${byteExpr} AS bytes FROM session_message WHERE session_id = ?`,
        id
      );
      msgCount = Number(r?.cnt ?? 0);
      msgBytes = Number(r?.bytes ?? 0);
    }
  }

  let partCount = 0;
  let partBytes = 0;
  if (tables.has("session_part")) {
    const ptCols = getTableColumns(db, "session_part");
    if (ptCols.has("session_id")) {
      const byteExpr = ptCols.has("data")
        ? "COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0)"
        : "0";
      const r = db.get<{ cnt: number; bytes: number }>(
        `SELECT COUNT(*) AS cnt, ${byteExpr} AS bytes FROM session_part WHERE session_id = ?`,
        id
      );
      partCount = Number(r?.cnt ?? 0);
      partBytes = Number(r?.bytes ?? 0);
    }
  }

  let evCount = 0;
  let evBytes = 0;
  const evSchema = detectEventSchema(db, tables);
  if (evSchema) {
    const byteExpr = evSchema.dataCol
      ? `COALESCE(SUM(LENGTH(CAST("${evSchema.dataCol}" AS BLOB))), 0)`
      : "0";
    const r = db.get<{ cnt: number; bytes: number }>(
      `SELECT COUNT(*) AS cnt, ${byteExpr} AS bytes FROM event WHERE "${evSchema.aggCol}" = ?`,
      id
    );
    evCount = Number(r?.cnt ?? 0);
    evBytes = Number(r?.bytes ?? 0);
  }

  const childKeys: string[] = [];
  if (sCols.has("parent_id")) {
    const children = db.all<{ id: string }>(
      `SELECT id FROM session_v2 WHERE parent_id = ?`,
      id
    );
    for (const c of children) childKeys.push(makeSessionKey("sqlite-v2", c.id));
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
    key: makeSessionKey("sqlite-v2", id),
    id,
    agent: "opencode",
    source: "sqlite-v2",
    title,
    slug,
    projectId,
    directory,
    parentId,
    parentKey: parentId ? makeSessionKey("sqlite-v2", parentId) : null,
    childKeys,
    isSubagent: parentId !== null,
    version: typeof row.version === "string" ? row.version : null,
    model: extractModelLabel(row.model),
    timeCreated,
    timeUpdated,
    timeArchived,
    messageCount: msgCount,
    partCount,
    eventCount: evCount,
    hasDiff: diffBytes > 2,
    bytes: {
      session: sessionOverhead,
      messages: msgBytes,
      parts: partBytes,
      events: evBytes,
      diffs: diffBytes,
      total: sessionOverhead + msgBytes + partBytes + evBytes + diffBytes,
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

export function peekSqliteV2Session(
  db: SqliteDb,
  dbPath: string,
  tables: Set<string>,
  summary: SessionSummary
): SessionDetail | null {
  if (!tables.has("session_v2")) return null;
  const rawSession = db.get<Record<string, unknown>>(
    `SELECT * FROM session_v2 WHERE id = ?`,
    summary.id
  );
  if (!rawSession) return null;

  const partsByMessage = new Map<string, PeekPart[]>();
  if (tables.has("session_part")) {
    const ptCols = getTableColumns(db, "session_part");
    const orderBy = ptCols.has("ordinal")
      ? ptCols.has("time_created")
        ? "ORDER BY ordinal ASC, time_created ASC"
        : "ORDER BY ordinal ASC"
      : ptCols.has("id")
      ? ptCols.has("time_created")
        ? "ORDER BY time_created ASC, id ASC"
        : "ORDER BY id ASC"
      : ptCols.has("time_created")
      ? "ORDER BY time_created ASC"
      : "";
    const partRows = db.all<Record<string, unknown>>(
      `SELECT * FROM session_part WHERE session_id = ? ${orderBy}`,
      summary.id
    );
    for (const pr of partRows) {
      const msgId = String(pr.message_id ?? "");
      const list = partsByMessage.get(msgId) ?? [];
      const partId =
        pr.id !== undefined && pr.id !== null
          ? String(pr.id)
          : `${msgId}:${pr.ordinal ?? list.length}`;
      list.push(normalizePart(partId, pr.data ?? pr));
      partsByMessage.set(msgId, list);
    }
  }

  const messages: PeekMessage[] = [];
  if (tables.has("session_message")) {
    const mCols = getTableColumns(db, "session_message");
    const orderBy = mCols.has("seq")
      ? "ORDER BY seq ASC, id ASC"
      : mCols.has("time_created")
      ? "ORDER BY time_created ASC, id ASC"
      : "ORDER BY id ASC";
    const msgRows = db.all<Record<string, unknown>>(
      `SELECT * FROM session_message WHERE session_id = ? ${orderBy}`,
      summary.id
    );
    for (const mr of msgRows) {
      const msgId = String(mr.id);
      messages.push(
        normalizeV2Message({
          id: msgId,
          type: typeof mr.type === "string" ? mr.type : "unknown",
          seq: typeof mr.seq === "number" ? mr.seq : null,
          timeCreated:
            typeof mr.time_created === "number" ? mr.time_created : null,
          rawData: mr.data,
          externalParts: partsByMessage.get(msgId),
        })
      );
    }
  }

  const eventBreakdown: EventTypeBreakdown[] = [];
  const sampleEvents: SampleEventEntry[] = [];
  const evSchema = detectEventSchema(db, tables);
  if (evSchema) {
    const typeExpr = evSchema.typeCol ? `"${evSchema.typeCol}"` : `'event'`;
    const byteExpr = evSchema.dataCol
      ? `COALESCE(SUM(LENGTH(CAST("${evSchema.dataCol}" AS BLOB))), 0)`
      : "0";
    const breakdownRows = db.all<{
      type: string;
      cnt: number;
      bytes: number;
    }>(
      `SELECT ${typeExpr} AS type, COUNT(*) AS cnt, ${byteExpr} AS bytes
       FROM event
       WHERE "${evSchema.aggCol}" = ?
       GROUP BY ${typeExpr}
       ORDER BY bytes DESC, cnt DESC`,
      summary.id
    );
    for (const br of breakdownRows) {
      eventBreakdown.push({
        type: String(br.type ?? "event"),
        count: Number(br.cnt ?? 0),
        bytes: Number(br.bytes ?? 0),
      });
    }

    const orderExpr = evSchema.seqCol
      ? `ORDER BY "${evSchema.seqCol}" DESC`
      : evSchema.timeCol
      ? `ORDER BY "${evSchema.timeCol}" DESC`
      : "";
    const dataSelect = evSchema.dataCol
      ? `SUBSTR(CAST("${evSchema.dataCol}" AS TEXT), 1, 220) AS preview`
      : `'' AS preview`;
    const seqSelect = evSchema.seqCol
      ? `"${evSchema.seqCol}" AS seq`
      : `NULL AS seq`;
    const timeSelect = evSchema.timeCol
      ? `"${evSchema.timeCol}" AS time_created`
      : `NULL AS time_created`;

    const sampleRows = db.all<{
      seq: number | null;
      type: string;
      time_created: number | null;
      preview: string;
    }>(
      `SELECT ${seqSelect}, ${typeExpr} AS type, ${timeSelect}, ${dataSelect}
       FROM event
       WHERE "${evSchema.aggCol}" = ?
       ${orderExpr}
       LIMIT 25`,
      summary.id
    );
    for (const sr of sampleRows) {
      sampleEvents.push({
        seq: typeof sr.seq === "number" ? sr.seq : null,
        type: String(sr.type ?? "event"),
        timeCreated: sr.time_created ? normalizeEpochMs(sr.time_created) : null,
        preview: String(sr.preview ?? ""),
      });
    }
  }

  const activeTables = ["session_v2", "session_message"];
  if (tables.has("session_part")) activeTables.push("session_part");
  if (evSchema) activeTables.push("event");

  return {
    summary,
    messages,
    diffs: normalizeDiffs(rawSession.summary_diffs),
    eventBreakdown,
    sampleEvents,
    storagePaths: [`${dbPath} (tables: ${activeTables.join(", ")})`],
    rawSession,
  };
}

export function deleteSqliteV2Sessions(
  db: SqliteDb,
  sessionIds: string[]
): { deletedIds: string[]; rowsRemoved: number; eventsRemoved: number } {
  if (sessionIds.length === 0) {
    return { deletedIds: [], rowsRemoved: 0, eventsRemoved: 0 };
  }
  const tables = listTables(db);
  if (!tables.has("session_v2")) {
    return { deletedIds: [], rowsRemoved: 0, eventsRemoved: 0 };
  }

  const evSchema = detectEventSchema(db, tables);
  const fkRefs = getReferencingForeignKeys(db, "session_v2", tables);
  const childTables = new Map<string, string>();
  for (const ref of fkRefs) {
    if (ref.table !== "event") {
      childTables.set(ref.table, ref.fromColumn);
    }
  }
  for (const known of ["session_part", "session_message"]) {
    if (tables.has(known) && !childTables.has(known)) {
      const cols = getTableColumns(db, known);
      if (cols.has("session_id")) {
        childTables.set(known, "session_id");
      }
    }
  }

  const orderedChildren = Array.from(childTables.entries()).sort(([a], [b]) => {
    const rank = (t: string) =>
      t === "session_part" ? 0 : t === "session_message" ? 1 : 2;
    return rank(a) - rank(b);
  });

  let rowsRemoved = 0;
  let eventsRemoved = 0;
  const deletedIds: string[] = [];

  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("BEGIN IMMEDIATE;");
  try {
    for (const chunk of chunkArray(sessionIds, 400)) {
      const placeholders = chunk.map(() => "?").join(", ");
      const existing = db.all<{ id: string }>(
        `SELECT id FROM session_v2 WHERE id IN (${placeholders})`,
        ...chunk
      );
      const existingIds = existing.map((r) => r.id);
      if (existingIds.length === 0) continue;

      const exPh = existingIds.map(() => "?").join(", ");

      // Clear parent_id references on surviving children
      const sCols = getTableColumns(db, "session_v2");
      if (sCols.has("parent_id")) {
        db.run(
          `UPDATE session_v2 SET parent_id = NULL WHERE parent_id IN (${exPh}) AND id NOT IN (${exPh})`,
          ...existingIds,
          ...existingIds
        );
      }

      // Delete append-only event stream rows (and event_sequence entries) for these sessions
      if (evSchema) {
        const eRes = db.run(
          `DELETE FROM event WHERE "${evSchema.aggCol}" IN (${exPh})`,
          ...existingIds
        );
        eventsRemoved += eRes.changes;
        rowsRemoved += eRes.changes;
      }
      if (tables.has("event_sequence")) {
        const seqCols = getTableColumns(db, "event_sequence");
        if (seqCols.has("aggregate_id")) {
          const seqRes = db.run(
            `DELETE FROM event_sequence WHERE aggregate_id IN (${exPh})`,
            ...existingIds
          );
          rowsRemoved += seqRes.changes;
        }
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
        `DELETE FROM session_v2 WHERE id IN (${exPh})`,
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

  return { deletedIds, rowsRemoved, eventsRemoved };
}
