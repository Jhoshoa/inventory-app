import initSqlJs, { type Database } from "sql.js";
import type { SqlDatabase, SqlValue } from "@/data/db/sql";

/** SQLite real (wasm) para las pruebas: las mismas consultas que en el teléfono. */
export async function createTestDatabase(): Promise<SqlDatabase & { raw: Database }> {
  const SQL = await initSqlJs();
  const raw = new SQL.Database();
  const all = <T,>(sql: string, params: SqlValue[]): T[] => {
    const statement = raw.prepare(sql);
    statement.bind(params);
    const rows: T[] = [];
    while (statement.step()) rows.push(statement.getAsObject() as T);
    statement.free();
    return rows;
  };
  return {
    raw,
    execAsync: async (sql) => void raw.exec(sql),
    runAsync: async (sql, params) => void raw.run(sql, params),
    getAllAsync: async <T,>(sql: string, params: SqlValue[]) => all<T>(sql, params),
    getFirstAsync: async <T,>(sql: string, params: SqlValue[]) => all<T>(sql, params)[0] ?? null,
    withTransactionAsync: async (task) => {
      raw.exec("BEGIN");
      try {
        await task();
        raw.exec("COMMIT");
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
