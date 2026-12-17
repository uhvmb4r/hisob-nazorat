/** Замена node:sqlite в браузере: тот же API (DatabaseSync, prepare().all/get/run, exec) поверх sql.js. */
type SqlJsDb = {
  exec(sql: string): unknown;
  run(sql: string, params?: unknown[]): void;
  prepare(sql: string): {
    bind(p: unknown[]): void;
    step(): boolean;
    getAsObject(): Record<string, unknown>;
    free(): void;
  };
  getRowsModified(): number;
  export(): Uint8Array;
  close(): void;
};
type SqlJs = { Database: new (data?: Uint8Array) => SqlJsDb };

let SQL: SqlJs | null = null;
export function setSqlJs(s: SqlJs) {
  SQL = s;
}

export class DatabaseSync {
  raw: SqlJsDb;
  constructor(source: string | Uint8Array = ":memory:") {
    if (!SQL) throw new Error("sql.js is not loaded");
    this.raw = typeof source === "string" ? new SQL.Database() : new SQL.Database(source);
  }
  exec(sql: string) {
    this.raw.exec(sql);
  }
  prepare(sql: string) {
    const raw = this.raw;
    const rows = (params: unknown[], limit = Infinity) => {
      const st = raw.prepare(sql);
      try {
        if (params.length) st.bind(params);
        const out: Record<string, unknown>[] = [];
        while (out.length < limit && st.step()) out.push(st.getAsObject());
        return out;
      } finally {
        st.free();
      }
    };
    return {
      all: (...p: unknown[]) => rows(p),
      get: (...p: unknown[]) => rows(p, 1)[0],
      run: (...p: unknown[]) => {
        raw.run(sql, p);
        return { changes: raw.getRowsModified() };
      },
    };
  }
  export() {
    // sql.js переоткрывает базу при export() и сбрасывает PRAGMA — включаем внешние ключи обратно.
    const bytes = this.raw.export();
    this.raw.exec("PRAGMA foreign_keys = ON;");
    return bytes;
  }
  close() {
    this.raw.close();
  }
}
