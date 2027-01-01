/** Brings a database up to date: runs each file of `migrations/` that it has not had, in order, and remembers it. */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db, Queryable } from './client.ts';

const MIGRATIONS = fileURLToPath(new URL('./migrations/', import.meta.url));
/** Any fixed number: only one migration runs at a time. */
const LOCK = 4200;

/** The migrations this version of the game comes with, in order. */
export function shippedMigrations(dir = MIGRATIONS): string[] {
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  files.forEach((f, i) => { if (!/^\d{3}_\w+\.sql$/.test(f) || f.slice(0, 3) === files[i - 1]?.slice(0, 3)) throw new Error(`${f}: a migration is called NNN_name.sql, with a number of its own`); });
  return files;
}
/**
 * Why this version of the game and the database do not go together, or null: a migration it comes with has not run, or one has run that it
 * does not know. Not for inside a transaction, which a missing table would break off. Compares the record `migrate` keeps with the files, so a new migration needs no change here. `newer: 'ok'` lets the second pass.
 */
export async function migrationRefusal(q: Queryable, { shipped = shippedMigrations(), newer = 'refuse' }: { shipped?: string[]; newer?: 'refuse' | 'ok' } = {}): Promise<string | null> {
  const rows = await q.query<{ name: string }>('select name from public.schema_migrations order by name').catch((e: { code?: string }) => { if (e.code === '42P01') return []; throw e; }); // no such table: nothing ever ran
  const had = new Set(rows.map((r) => r.name));
  const missing = shipped.filter((f) => !had.has(f)), unknown = [...had].filter((f) => !shipped.includes(f));
  if (missing.length) return `The database is not up to date: ${missing.join(', ')} has not run. Run: npm run db:migrate`;
  if (unknown.length && newer === 'refuse') return `The database is newer than this version of the game, which does not know ${unknown.join(', ')}. Start the version that came with it`;
  return null;
}

/** Runs what is missing, all of it or nothing, and gives back the names of the files that ran. */
export function migrate(db: Db, dir = MIGRATIONS): Promise<string[]> {
  const files = shippedMigrations(dir);
  return db.tx(async (q) => {
    await q.query('select pg_advisory_xact_lock($1)', [LOCK]);
    // With its schema, or a database user called "game" would look for it in the schema of that name once there is one, and run everything again.
    await q.query('create table if not exists public.schema_migrations (name text primary key, sha256 text not null, applied_at timestamptz not null default now())');
    const had = new Map((await q.query<{ name: string; sha256: string }>('select name, sha256 from public.schema_migrations')).map((r) => [r.name, r.sha256]));
    const ran: string[] = [];
    for (const name of files) {
      const sql = readFileSync(join(dir, name), 'utf8'), sha256 = createHash('sha256').update(sql).digest('hex'), before = had.get(name);
      if (before === sha256) continue;
      if (before) throw new Error(`${name} was changed after it ran here. Add a new migration instead`);
      try { await q.query(sql); } catch (e) { throw new Error(`${name}: ${e instanceof Error ? e.message : String(e)}`, { cause: e }); }
      await q.query('insert into public.schema_migrations (name, sha256) values ($1, $2)', [name, sha256]);
      ran.push(name);
    }
    return ran;
  });
}
