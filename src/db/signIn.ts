/** What sign-in keeps besides the tables of its library. */
import { createAccount } from './accounts.ts';
import type { Db, Queryable } from './client.ts';

/** Counts one more try under a key. Gives 0 when it may go on, or the seconds until counting starts again. Servers share the count. */
export async function countAttempt(q: Queryable, key: string, max: number, windowMs: number, now: Date): Promise<number> {
  const [r] = await q.query<{ n: number; until: Date }>(
    `insert into auth.attempts as a (key, n, until) values ($1, 1, $2)
     on conflict (key) do update set n = case when a.until <= $3 then 1 else least(a.n, $4::int) + 1 end, until = case when a.until <= $3 then excluded.until else a.until end
     returning n, until`, [key, new Date(+now + windowMs), now, max]);
  return r.n > max ? Math.max(1, Math.ceil((+r.until - +now) / 1000)) : 0;
}
/** Takes one try back, for something that came to nothing. */
export async function uncountAttempt(q: Queryable, key: string, now: Date): Promise<void> {
  await q.query('update auth.attempts set n = greatest(n - 1, 0) where key = $1 and until > $2', [key, now]);
}
/** Throws away what has run out, a little at a time: counts, codes, sessions and what was begun and never finished. */
export async function sweepSignIn(q: Queryable, now: Date): Promise<void> {
  for (const [table, id, until] of [['attempts', 'key', 'until'], ['"verification"', '"id"', '"expiresAt"'], ['"session"', '"id"', '"expiresAt"'], ['pending', 'key', 'until']]) {
    await q.query(`delete from auth.${table} where ${id} in (select ${id} from auth.${table} where ${until} <= $1 limit 100 for update skip locked)`, [now]);
  }
}

/** Keeps something until it is taken, in place of what the key held before. */
export async function putPending(q: Queryable, key: string, value: object, until: Date): Promise<void> {
  await q.query('insert into auth.pending (key, value, until) values ($1, $2, $3) on conflict (key) do update set value = excluded.value, until = excluded.until', [key, JSON.stringify(value), until]);
}
/** Takes it out. Of many who ask at once, one gets it. */
export async function takePending<T>(q: Queryable, key: string, now: Date): Promise<T | undefined> {
  const [r] = await q.query<{ value: T; until: Date }>('delete from auth.pending where key = $1 returning value, until', [key]);
  return r && r.until > now ? r.value : undefined;
}

/**
 * The account a Google account belongs to. `sub` is Google's id for it, which stays when its email address changes. So a link that is there
 * counts first; otherwise whoever has the address here gets the link, and only an address nobody has makes a new account.
 * With `only`, the account somebody is signed in to, it links that one or none: null, with nothing changed, when the address is not that
 * account's or the Google account belongs to another.
 */
export function accountForGoogle(db: Db, sub: string, email: string): Promise<string>;
export function accountForGoogle(db: Db, sub: string, email: string, only: string | null): Promise<string | null>;
export function accountForGoogle(db: Db, sub: string, email: string, only: string | null = null): Promise<string | null> {
  return db.tx(async (q) => {
    const [linked] = await q.query<{ id: string }>(`select "userId" as id from auth."account" where "providerId" = 'google' and "accountId" = $1`, [sub]);
    if (only !== null) {
      const [same] = await q.query('select 1 from auth."user" where "id" = $1 and "email" = $2', [only, email]);
      if (!same || (linked && linked.id !== only)) return null;
    }
    if (linked) return linked.id;
    await q.query(`insert into auth."user" ("name", "email", "emailVerified") values ('', $1, true) on conflict ("email") do nothing`, [email]);
    const [{ id }] = await q.query<{ id: string }>('select "id" as id from auth."user" where "email" = $1', [email]);
    // Another Google account may be linked from when it had this address. Whoever has the address now takes its place.
    await q.query(
      `insert into auth."account" ("accountId", "providerId", "userId", "updatedAt") values ($1, 'google', $2, now())
       on conflict ("userId", "providerId") do update set "accountId" = excluded."accountId", "updatedAt" = now()`, [sub, id]);
    await createAccount(q, id);
    return id;
  });
}
/** The address somebody signs in by. */
export async function emailOf(q: Queryable, userId: string): Promise<string | undefined> {
  return (await q.query<{ email: string }>('select "email" from auth."user" where "id" = $1', [userId]))[0]?.email;
}
export async function unlinkGoogle(q: Queryable, userId: string): Promise<void> {
  await q.query(`delete from auth."account" where "providerId" = 'google' and "userId" = $1`, [userId]);
}
