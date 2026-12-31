/** The one way the server talks to its database: Postgres when it runs, PGlite (Postgres inside the process) in tests. */
import type { PGlite, Transaction } from '@electric-sql/pglite';
import { PGliteDialect, PostgresDialect } from 'kysely';
import type { Dialect } from 'kysely';
import pg from 'pg';

export interface Queryable {
  /** Runs a statement and gives back its rows. Without parameters the text may hold several statements; the rows are then the last one's. */
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<R[]>;
}
export interface Db extends Queryable {
  /** Runs the work in one transaction. If it throws, nothing it did is kept and the error is passed on. */
  tx<T>(work: (q: Queryable) => Promise<T>): Promise<T>;
  /** The same database, as the sign-in library wants it. Nothing else uses it. */
  dialect?: Dialect;
}

/** A real Postgres. Close it when done, or the process stays alive. */
export function openPg(url: string, opts: { max?: number } = {}): Db & { close(): Promise<void> } {
  const pool = new pg.Pool({ connectionString: url, max: opts.max ?? 5 });
  // A connection that breaks while idle is replaced by the pool. Without a listener the error would end the process.
  pool.on('error', (e) => console.error('database connection lost:', e.message));
  const on = (c: pg.Pool | pg.PoolClient): Queryable => ({
    async query<R>(sql: string, params?: unknown[]): Promise<R[]> {
      const r = (await c.query(sql, params)) as pg.QueryResult | pg.QueryResult[];
      return (Array.isArray(r) ? r.at(-1)!.rows : r.rows) as R[];
    },
  });
  return {
    ...on(pool),
    dialect: new PostgresDialect({ pool }),
    async tx(work) {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query('begin');
        const result = await work(on(client));
        await client.query('commit');
        return result;
      } catch (e) {
        await client.query('rollback').catch((lost: Error) => { broken = lost; });
        throw e;
      } finally { client.release(broken); }
    },
    close: () => pool.end(),
  };
}

/** PGlite, for tests. It has one connection, so it cannot show how two savers get in each other's way. */
export function pgliteDb(lite: PGlite): Db {
  const on = (c: PGlite | Transaction): Queryable => ({
    async query<R>(sql: string, params?: unknown[]): Promise<R[]> {
      return (params ? (await c.query(sql, params)).rows : ((await c.exec(sql)).at(-1)?.rows ?? [])) as R[];
    },
  });
  return { ...on(lite), dialect: new PGliteDialect({ pglite: lite }), tx: (work) => lite.transaction((t) => work(on(t))) };
}

/** Opens the database a DATABASE_URL names: a Postgres, or for playing on one's own machine `pglite:<folder>`, which needs no server. */
export async function openDb(url: string, opts?: { max?: number }): Promise<Db & { close(): Promise<void> }> {
  if (!url.startsWith('pglite:')) return openPg(url, opts);
  const { PGlite } = await import('@electric-sql/pglite'); // a development package: the server runs without it
  const lite = await PGlite.create(url.slice('pglite:'.length));
  return { ...pgliteDb(lite), close: () => lite.close() };
}
