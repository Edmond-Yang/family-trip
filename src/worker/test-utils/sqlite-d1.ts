import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Minimal Cloudflare D1-compatible adapter backed by Node 22 built-in SQLite.
 * Runs all SQL migrations in migrations/ in sorted order for fast, deterministic
 * security integration tests with real SQL constraints and foreign keys.
 */
export function createSqliteD1(): { db: D1Database; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  const migrationsDir = resolve(process.cwd(), 'migrations');
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const schemaSql = readFileSync(resolve(migrationsDir, file), 'utf8');
    raw.exec(schemaSql);
  }

  function createStatement(sql: string, boundParams: unknown[] = []) {
    const stmt = {
      bind(...values: unknown[]) {
        return createStatement(sql, values);
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const prepared = raw.prepare(sql);
        const row = prepared.get(
          ...(boundParams as Array<string | number | null | Uint8Array>)
        ) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName) {
          return (row[colName] as T) ?? null;
        }
        return { ...row } as T;
      },
      async all<T = Record<string, unknown>>() {
        const prepared = raw.prepare(sql);
        const rows = prepared.all(
          ...(boundParams as Array<string | number | null | Uint8Array>)
        ) as Array<Record<string, unknown>>;
        return {
          results: rows.map((r) => ({ ...r })) as T[],
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: rows.length,
            rows_written: 0,
            last_row_id: 0,
            changed_db: false,
            changes: 0,
          },
        };
      },
      async run() {
        const prepared = raw.prepare(sql);
        const info = prepared.run(
          ...(boundParams as Array<string | number | null | Uint8Array>)
        );
        return {
          results: [],
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: Number(info.changes),
            last_row_id: Number(info.lastInsertRowid),
            changed_db: Number(info.changes) > 0,
            changes: Number(info.changes),
          },
        };
      },
    };
    return stmt;
  }

  const db = {
    prepare(sql: string) {
      return createStatement(sql);
    },
    async batch(statements: Array<ReturnType<typeof createStatement>>) {
      raw.exec('BEGIN');
      try {
        const results = [];
        for (const stmt of statements) {
          results.push(await stmt.run());
        }
        raw.exec('COMMIT');
        return results;
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      }
    },
  } as unknown as D1Database;

  return { db, raw };
}
