/** What sign-in keeps besides the tables of its library. */
import type { Queryable } from './client.ts';

/** Counts one more try under a key. Gives 0 when it may go on, or the seconds until counting starts again. Servers share the count. */
export async function countAttempt(q: Queryable, key: string, max: number, windowMs: number, now: Date): Promise<number> {
  const [r] = await q.query<{ n: number; until: Date }>(
    `insert into auth.attempts as a (key, n, until) values ($1, 1, $2)
     on conflict (key) do update set n = case when a.until <= $3 then 1 else least(a.n, $4::int) + 1 end, until = case when a.until <= $3 then excluded.until else a.until end
     returning n, until`, [key, new Date(+now + windowMs), now, max]);
  return r.n > max ? Math.max(1, Math.ceil((+r.until - +now) / 1000)) : 0;
}
/** Throws away what has run out, a little at a time: counts, codes and sessions. */
export async function sweepSignIn(q: Queryable, now: Date): Promise<void> {
  for (const [table, id, until] of [['attempts', 'key', 'until'], ['"verification"', '"id"', '"expiresAt"'], ['"session"', '"id"', '"expiresAt"']]) {
    await q.query(`delete from auth.${table} where ${id} in (select ${id} from auth.${table} where ${until} <= $1 limit 100 for update skip locked)`, [now]);
  }
}
