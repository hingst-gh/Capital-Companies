/** The people who sign in, and which company each of them plays. */
import { reserveMoved } from '../engine/grants.ts';
import type { GrantRecord } from '../engine/grants.ts';
import { humansOf } from '../engine/realm.ts';
import type { GameState } from '../engine/state.ts';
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
export async function ownAccount(q: Queryable, id: string): Promise<{ email: string | null; joinedAt: Date; google: boolean; passkeys: number } | undefined> {
  return (await q.query<{ email: string | null; joinedAt: Date; google: boolean; passkeys: number }>(
    `select u."email", coalesce(a.joined_at, a.created_at) as "joinedAt",
       exists (select 1 from auth."account" g where g."userId" = a.id and g."providerId" = 'google') as google,
       (select count(*)::int from auth.passkeys p where p.user_id = a.id) as passkeys
     from game.accounts a left join auth."user" u on u."id" = a.id where a.id = $1::uuid`, [id]))[0];
}
/** The founder who runs a company. */
export async function founderOf(q: Queryable, worldId: number, companyId: string): Promise<string | undefined> {
  return (await q.query<{ id: string }>('select id from game.founders where world_id = $1 and company_id = $2', [worldId, companyId]))[0]?.id;
}
/**
 * Writes down that a player was here and in which week, unless that was done a moment ago. The tick job can hold the row until the week is
 * published. Then nothing is written, as nobody should wait for that: the player's next look at the new week is. Nor is a look at a company
 * that stands still: only rejoining ends an absence (`server/rejoin.ts`).
 */
export async function markSeen(q: Queryable, id: string, at: Date): Promise<void> {
  await q.query(
    `update game.accounts a set last_seen_at = $2, away = false, last_seen_tick = s.tick
     from (select b.id, w.tick from game.accounts b left join game.worlds w on w.id = b.world_id
       left join game.founders f on f.world_id = b.world_id and f.id = b.founder_id left join game.companies c on c.world_id = f.world_id and c.id = f.company_id
       where b.id = $1::uuid and (c.state->>'frozen') is distinct from 'true' for update of b skip locked) s
     where a.id = s.id and (a.last_seen_at is null or a.last_seen_at <= $3 or a.last_seen_tick is distinct from s.tick)`, [id, at, new Date(+at - SEEN_EVERY_MS)]);
}
/** Somebody who has asked for a company that is not founded yet. */
export interface WaitingJoin { accountId: string; name: string; askedAt: Date }
/** Who waits for a company, in the order the companies open. With `lock`, their rows are kept until the transaction ends. */
export const waitingJoins = (q: Queryable, worldId: number, lock = false): Promise<WaitingJoin[]> => q.query(
  `select id as "accountId", join_name as name, join_asked_at as "askedAt" from game.accounts
   where world_id = $1 and join_name is not null and founder_id is null order by join_asked_at, id${lock ? ' for update' : ''}`, [worldId]);
/** The founder an account plays, and the name it waits with. It does not wait for anybody who is changing the row. */
export async function joinStateOf(q: Queryable, id: string): Promise<{ founderId: string | null; waiting: string | null }> {
  const [a] = await q.query<{ founderId: string | null; waiting: string | null }>('select founder_id as "founderId", join_name as waiting from game.accounts where id = $1::uuid', [id]);
  if (!a) throw new Error(`There is no account ${id}`);
  return a;
}
/** Writes down that an account waits for a company. False when it has one, or waits already. */
export async function keepJoin(q: Queryable, worldId: number, w: WaitingJoin): Promise<boolean> {
  return (await q.query(
    `update game.accounts set world_id = $2, join_name = $3, join_asked_at = $4, last_seen_at = greatest(last_seen_at, $4)
     where id = $1::uuid and founder_id is null and join_name is null returning id`, [w.accountId, worldId, w.name, w.askedAt])).length > 0;
}
/** Ties an account to the founder it has just been given. `at` is when the company opened, `askedAt` when its player was last surely here. */
export async function linkFounder(q: Queryable, worldId: number, w: WaitingJoin, founder: { id: string; welcomeUntil: number }, tick: number, at: Date): Promise<void> {
  await q.query(
    `update game.accounts set world_id = $2, founder_id = $3, joined_at = coalesce(joined_at, $4), welcome_until = $5, boost_used = '{}',
       last_seen_at = greatest(last_seen_at, $6), last_seen_tick = $7, away = false, join_name = null, join_asked_at = null where id = $1::uuid`,
    [w.accountId, worldId, founder.id, at, founder.welcomeUntil, w.askedAt, tick]);
}
/**
 * Puts what belongs to each player's account into the world as the accounts have it: the wipes, and what was drawn from the grant reserve. The
 * engine counts its limits from there, so what a world holds from elsewhere does not matter. Only where no reserve is written down for the
 * account does the world's own record stay. For everybody who reads a world to show it or to change it (`keepReserves` is the way back). A
 * company whose record is right already is not touched.
 */
export async function recallAccounts(q: Queryable, worldId: number, state: GameState): Promise<void> {
  const rows = await q.query<{ founderId: string; wipes: number; tick: number | null; reserve: GrantRecord | null }>(
    'select founder_id as "founderId", wipe_count as wipes, last_wipe_tick as tick, grant_reserve as reserve from game.accounts where world_id = $1 and founder_id is not null', [worldId]);
  const by = new Map(rows.map((r) => [r.founderId, r]));
  for (const c of humansOf(state)) {
    const r = by.get(c.founder!.id);
    if (!r) continue;
    const grants = r.reserve ? recordOf(r.reserve) : c.account?.grants;
    const account = { wipes: r.wipes, ...(r.tick === null ? {} : { lastWipeTick: r.tick }), ...(grants ? { grants } : {}) };
    if (JSON.stringify(c.account ?? { wipes: 0 }) !== JSON.stringify(account)) c.account = account;
  }
}
/** The database gives the fields back in an order of its own, and the same world has to give the same bytes. */
const recordOf = ({ missing, recent, tick }: GrantRecord): GrantRecord => ({ missing, recent, tick });
/** Writes down what was drawn from the grant reserves of these founders, who stand as `recallAccounts` and the engine left them. Nothing when a reserve is full. */
export async function keepReserves(q: Queryable, worldId: number, companies: GameState[]): Promise<void> {
  if (!companies.length) return;
  await q.query(
    `update game.accounts a set grant_reserve = r.reserve::jsonb from unnest($2::text[], $3::text[]) as r (id, reserve)
     where a.world_id = $1 and a.founder_id = r.id and a.grant_reserve is distinct from r.reserve::jsonb`,
    [worldId, companies.map((c) => c.founder!.id), companies.map((c) => (c.account?.grants ? JSON.stringify(recordOf(c.account.grants)) : null))]);
}
/** For a new world that the operator puts in the place of this one: every reserve is full again, also of who plays in no world now. */
export async function fillReserves(q: Queryable, worldId: number): Promise<void> {
  await q.query('update game.accounts set grant_reserve = null where grant_reserve is not null and (world_id = $1 or world_id is null)', [worldId]);
}
/** When a world goes to another tick: what each reserve has got back until `from` stays, and goes on coming back from `to`. For who plays in this world, and who plays in none and may come back to it. */
export async function moveReserves(q: Queryable, worldId: number, from: number, to: number): Promise<void> {
  const rows = await q.query<{ id: string; reserve: GrantRecord }>('select id, grant_reserve as reserve from game.accounts where grant_reserve is not null and (world_id = $1 or world_id is null) order by id for update', [worldId]);
  const moved = rows.map((r) => reserveMoved(r.reserve, from, to));
  await q.query('update game.accounts a set grant_reserve = r.reserve::jsonb from unnest($1::uuid[], $2::text[]) as r (id, reserve) where a.id = r.id', [rows.map((r) => r.id), moved.map((m) => m && JSON.stringify(m))]);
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
