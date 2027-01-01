/** The people who sign in, and which company each of them plays. */
import type { Db, Queryable } from './client.ts';

/** How exact `last_seen_at` is: it is written once in this time at most. */
export const SEEN_EVERY_MS = 5 * 60_000;

/** The account, with its company in this world if it has one there. Undefined when there is no such account. */
export async function accountById(q: Queryable, id: string, worldId: number): Promise<{ accountId: string; companyId: string | null } | undefined> {
  return (await q.query<{ accountId: string; companyId: string | null }>(
    `select a.id as "accountId", f.company_id as "companyId" from game.accounts a
     left join game.founders f on f.world_id = a.world_id and f.id = a.founder_id and f.world_id = $2 where a.id = $1::uuid`, [id, worldId]))[0];
}
/** Makes the account of somebody who has signed in for the first time. Afterwards it does nothing. */
export async function createAccount(q: Queryable, id: string): Promise<void> {
  await q.query('insert into game.accounts (id) values ($1::uuid) on conflict (id) do nothing', [id]);
}
/** What a person may read about their own account, and nobody else. An account made for development has no email address. */
export async function ownAccount(q: Queryable, id: string): Promise<{ email: string | null; joinedAt: Date } | undefined> {
  return (await q.query<{ email: string | null; joinedAt: Date }>('select u."email", a.created_at as "joinedAt" from game.accounts a left join auth."user" u on u."id" = a.id where a.id = $1::uuid', [id]))[0];
}
/** The founder who runs a company. */
export async function founderOf(q: Queryable, worldId: number, companyId: string): Promise<string | undefined> {
  return (await q.query<{ id: string }>('select id from game.founders where world_id = $1 and company_id = $2', [worldId, companyId]))[0]?.id;
}
/** Writes down that a player was here, unless that was done a moment ago. */
export async function markSeen(q: Queryable, id: string, at: Date): Promise<void> {
  await q.query('update game.accounts set last_seen_at = $2 where id = $1::uuid and (last_seen_at is null or last_seen_at <= $3)', [id, at, new Date(+at - SEEN_EVERY_MS)]);
}
/** For development: gives every founder without an account one, and lists the accounts of a world. */
export function accountsForFounders(db: Db, worldId: number): Promise<{ id: string; companyId: string }[]> {
  return db.tx(async (q) => {
    await q.query(
      `insert into game.accounts (world_id, founder_id) select f.world_id, f.id from game.founders f
       join game.companies c on c.world_id = f.world_id and c.id = f.company_id and c.status = 'active' where f.world_id = $1
       on conflict (world_id, founder_id) do nothing`, [worldId]);
    return linkedAccounts(q, worldId);
  });
}
/** The accounts that play in a world, and which company each has. */
export const linkedAccounts = (q: Queryable, worldId: number): Promise<{ id: string; companyId: string }[]> => q.query(
  `select a.id, f.company_id as "companyId" from game.accounts a join game.founders f on f.world_id = a.world_id and f.id = a.founder_id
   where a.world_id = $1 order by a.created_at, a.id`, [worldId]);
