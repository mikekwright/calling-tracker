// One small interface over two Postgres backends, so the rest of the app never
// knows which it is talking to:
//   - `pg` against a real server when DATABASE_URL is set (local Postgres, Supabase)
//   - PGlite, an in-process Postgres, otherwise (tests and zero-setup local runs)

import { mkdir } from 'node:fs/promises';
import { pgConnection } from './connection';

export type Row = Record<string, any>;

export interface Db {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs fn in a transaction. Calls made on a Db that is already in one just run fn. */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  readonly kind: 'pg' | 'pglite';
}

export async function openPg(connectionString: string): Promise<Db> {
  const { default: pg } = await import('pg');
  // Serverless hosts open many short-lived instances; keep each one's pool small.
  // Throws rather than connect to another machine unencrypted in production.
  const pool = new pg.Pool({ ...pgConnection(connectionString), max: Number(process.env.PG_POOL_MAX ?? 5) });
  const wrap = (runner: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Row[] }> }, inTx: boolean): Db => ({
    kind: 'pg',
    async query<T>(sql: string, params: unknown[] = []) {
      return (await runner.query(sql, params)).rows as T[];
    },
    async tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
      if (inTx) return fn(wrap(runner, true));
      const client = await pool.connect();
      try {
        await client.query('begin');
        const out = await fn(wrap(client, true));
        await client.query('commit');
        return out;
      } catch (err) {
        await client.query('rollback').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  });
  return wrap(pool, false);
}

export async function openPglite(dataDir?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  // PGlite makes the last folder itself but not the ones above it.
  if (dataDir && !/^[a-z]+:\/\//.test(dataDir)) await mkdir(dataDir, { recursive: true });
  const lite = dataDir ? new PGlite(dataDir) : new PGlite();
  await lite.waitReady;
  type Runner = { query: (sql: string, params?: any[]) => Promise<{ rows: unknown[] }> };
  const wrap = (runner: Runner, inTx: boolean): Db => ({
    kind: 'pglite',
    async query<T>(sql: string, params: unknown[] = []) {
      return (await runner.query(sql, params as any[])).rows as T[];
    },
    async tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
      if (inTx) return fn(wrap(runner, true));
      return lite.transaction((t) => fn(wrap(t as unknown as Runner, true))) as Promise<T>;
    },
    close: () => lite.close(),
  });
  return wrap(lite as unknown as Runner, false);
}

/** `$1, $2, …` placeholders for a list, starting after `offset` existing parameters. */
export function placeholders(count: number, offset = 0): string {
  return Array.from({ length: count }, (_, i) => `$${i + 1 + offset}`).join(', ');
}
