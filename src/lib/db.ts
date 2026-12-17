import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { MIGRATIONS } from "./migrations";

export type DB = DatabaseSync;
export type Row = Record<string, unknown>;
type Param = string | number | bigint | null | boolean | undefined;

export function openDb(file: string): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = ON;");
  if (file !== ":memory:") db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  return db;
}

export function migrate(db: DB): string[] {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const done = new Set(all<{ id: string }>(db, "SELECT id FROM schema_migrations").map((r) => r.id));
  const applied: string[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    tx(db, () => {
      db.exec(m.sql);
      run(db, "INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)", m.id, new Date().toISOString());
    });
    applied.push(m.id);
  }
  return applied;
}

function bind(params: Param[]) {
  return params.map((p) => (p === undefined ? null : typeof p === "boolean" ? (p ? 1 : 0) : p));
}

export function all<T = Row>(db: DB, sql: string, ...params: Param[]): T[] {
  return db.prepare(sql).all(...bind(params)) as T[];
}
export function one<T = Row>(db: DB, sql: string, ...params: Param[]): T | undefined {
  return db.prepare(sql).get(...bind(params)) as T | undefined;
}
export function run(db: DB, sql: string, ...params: Param[]) {
  return db.prepare(sql).run(...bind(params));
}

const depth = new WeakMap<DB, number>();
/** Транзакция; вложенные вызовы используют SAVEPOINT. */
export function tx<T>(db: DB, fn: () => T): T {
  const d = depth.get(db) ?? 0;
  const sp = `sp_${d}`;
  db.exec(d === 0 ? "BEGIN" : `SAVEPOINT ${sp}`);
  depth.set(db, d + 1);
  try {
    const result = fn();
    db.exec(d === 0 ? "COMMIT" : `RELEASE ${sp}`);
    return result;
  } catch (e) {
    db.exec(d === 0 ? "ROLLBACK" : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
    throw e;
  } finally {
    depth.set(db, d);
  }
}
