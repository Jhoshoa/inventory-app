/**
 * Lo mínimo de SQLite que usa la app. En el teléfono lo implementa expo-sqlite; en las
 * pruebas, sql.js (SQLite compilado a wasm), así las consultas se prueban de verdad.
 */
export type SqlValue = string | number | null;

export interface SqlDatabase {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params: SqlValue[]): Promise<unknown>;
  getAllAsync<T>(sql: string, params: SqlValue[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, params: SqlValue[]): Promise<T | null>;
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
}
