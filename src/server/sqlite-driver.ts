import fs from "node:fs";

export interface SqliteRunResult {
  changes: number;
}

export interface SqliteDb {
  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T[];
  get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T | undefined;
  run(sql: string, ...params: unknown[]): SqliteRunResult;
  exec(sql: string): void;
  close(): void;
}

export interface OpenSqliteOptions {
  readonly?: boolean;
  create?: boolean;
}

type BunDatabaseCtor = new (
  filename: string,
  options?: { readonly?: boolean; create?: boolean; readwrite?: boolean }
) => {
  query(sql: string): {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
    run(...params: unknown[]): { changes: number | bigint };
  };
  exec(sql: string): void;
  close(): void;
};

type NodeDatabaseSyncCtor = new (
  filename: string,
  options?: { readOnly?: boolean; open?: boolean; enableForeignKeyConstraints?: boolean }
) => {
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
    run(...params: unknown[]): { changes: number | bigint };
  };
  exec(sql: string): void;
  close(): void;
};

let cachedBunCtor: BunDatabaseCtor | null = null;
let cachedNodeCtor: NodeDatabaseSyncCtor | null = null;

const isBunRuntime =
  typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";

async function loadDriver(): Promise<
  | { kind: "bun"; Ctor: BunDatabaseCtor }
  | { kind: "node"; Ctor: NodeDatabaseSyncCtor }
> {
  if (isBunRuntime) {
    if (!cachedBunCtor) {
      const modName = "bun:sqlite";
      const mod = (await import(modName)) as { Database: BunDatabaseCtor };
      cachedBunCtor = mod.Database;
    }
    return { kind: "bun", Ctor: cachedBunCtor };
  }

  if (!cachedNodeCtor) {
    const modName = "node:sqlite";
    const mod = (await import(modName)) as { DatabaseSync: NodeDatabaseSyncCtor };
    cachedNodeCtor = mod.DatabaseSync;
  }
  return { kind: "node", Ctor: cachedNodeCtor };
}

export async function openSqlite(
  dbPath: string,
  options: OpenSqliteOptions = {}
): Promise<SqliteDb> {
  const readonly = options.readonly ?? true;
  const create = options.create ?? false;

  if (!create && !fs.existsSync(dbPath)) {
    throw new Error(`SQLite database not found: ${dbPath}`);
  }

  const driver = await loadDriver();

  if (driver.kind === "bun") {
    const raw = new driver.Ctor(dbPath, {
      readonly,
      create: readonly ? false : create,
      readwrite: !readonly,
    });
    return {
      all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T[] {
        return raw.query(sql).all(...params) as T[];
      },
      get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T | undefined {
        const row = raw.query(sql).get(...params);
        return (row ?? undefined) as T | undefined;
      },
      run(sql: string, ...params: unknown[]): SqliteRunResult {
        const res = raw.query(sql).run(...params);
        return { changes: Number(res?.changes ?? 0) };
      },
      exec(sql: string): void {
        raw.exec(sql);
      },
      close(): void {
        raw.close();
      },
    };
  }

  const raw = new driver.Ctor(dbPath, {
    readOnly: readonly,
    enableForeignKeyConstraints: !readonly,
  });

  return {
    all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T[] {
      return raw.prepare(sql).all(...params) as T[];
    },
    get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T | undefined {
      const row = raw.prepare(sql).get(...params);
      return (row ?? undefined) as T | undefined;
    },
    run(sql: string, ...params: unknown[]): SqliteRunResult {
      const res = raw.prepare(sql).run(...params);
      return { changes: Number(res?.changes ?? 0) };
    },
    exec(sql: string): void {
      raw.exec(sql);
    },
    close(): void {
      raw.close();
    },
  };
}

export function listTables(db: SqliteDb): Set<string> {
  const rows = db.all<{ name: string }>(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`
  );
  return new Set(rows.map((r) => r.name));
}

export function getTableColumns(db: SqliteDb, table: string): Set<string> {
  const safeTable = table.replace(/"/g, '""');
  const rows = db.all<{ name: string }>(`PRAGMA table_info("${safeTable}")`);
  return new Set(rows.map((r) => r.name));
}

export interface ForeignKeyRef {
  table: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
}

export function getReferencingForeignKeys(
  db: SqliteDb,
  targetTable: string,
  tables?: Set<string>
): ForeignKeyRef[] {
  const allTables = tables ?? listTables(db);
  const refs: ForeignKeyRef[] = [];
  for (const tbl of allTables) {
    if (tbl === targetTable) continue;
    const safeTbl = tbl.replace(/"/g, '""');
    const fks = db.all<{ table: string; from: string; to: string }>(
      `PRAGMA foreign_key_list("${safeTbl}")`
    );
    for (const fk of fks) {
      if (fk.table === targetTable) {
        refs.push({
          table: tbl,
          fromColumn: fk.from,
          toTable: fk.table,
          toColumn: fk.to || "id",
        });
      }
    }
  }
  return refs;
}

/** Normalize epoch seconds or milliseconds to Unix milliseconds. */
export function normalizeEpochMs(value: unknown, fallbackMs = 0): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const asNum = Number(value);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < 1e12 ? Math.round(asNum * 1000) : Math.round(asNum);
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallbackMs;
}

export function safeJsonParse<T = unknown>(text: unknown): T | null {
  if (text === null || text === undefined) return null;
  if (typeof text !== "string") return text as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function chunkArray<T>(items: T[], size = 400): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}
