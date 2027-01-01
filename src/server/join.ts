/** How an account comes to play a company. */
import type { Db } from '../db/client.ts';
import { THREW } from '../db/orders.ts';
import { readWorld, writeWorld } from '../db/worldRows.ts';
import { K } from '../data/constants.ts';
import { assertSound } from '../engine/guard.ts';
import { companyById, nameOf } from '../engine/realm.ts';
import { companyNameRefusal } from '../engine/state.ts';
import type { GameState } from '../engine/state.ts';
import { joinWorld } from '../engine/world.ts';
import { betweenWeeks } from './orders/trade.ts';

/** Starts a founder's first days: at joining, and again after a complete wipe. `tick` is the last week published. `accounts.welcome_until` has the same number. */
export function giveWelcome(c: GameState, tick: number): number { return (c.founder!.welcomeUntil = tick + K.welcomeTicks); }

export type Joined =
  | { ok: true; companyId: string; name: string; /** The first week the company takes part in. */ week: number }
  | { ok: false; code: 'already_playing' | 'bad_name' | 'name_taken' | 'joining_paused' | 'order_failed'; error: string; reopensAt?: Date | null; cause?: unknown };

/**
 * Founds a company for an account that has none, at once. Like a trade it changes the published world, so it waits its turn with them and is
 * refused from the cutoff until the week is published. The account is tied to the founder, and the founder to the company.
 */
export function joinAccount(db: Db, worldId: number, accountId: string, name: unknown, now?: () => Date): Promise<Joined> {
  const unfit = typeof name === 'string' ? companyNameRefusal(name.normalize('NFC').trim()) : 'Enter a name';
  if (unfit !== null) return Promise.resolve({ ok: false, code: 'bad_name', error: unfit });
  return db.tx(async (q): Promise<Joined> => {
    const week = await betweenWeeks(q, worldId, now);
    if (typeof week !== 'number') return { ok: false, code: 'joining_paused', error: 'New companies can be founded again once the week is published', reopensAt: week.reopensAt ?? null };
    // After the world's lock, like the tick job. Somebody who asks twice at once finds the first company here the second time.
    const [account] = await q.query<{ founderId: string | null }>('select founder_id as "founderId" from game.accounts where id = $1::uuid for update', [accountId]);
    if (!account) throw new Error(`There is no account ${accountId}`);
    if (account.founderId !== null) return { ok: false, code: 'already_playing', error: 'You have a company already' };
    const { state, saved } = await readWorld(q, worldId);
    let joined: ReturnType<typeof joinWorld>;
    try {
      joined = joinWorld(state, { name: name as string });
      if (typeof joined === 'string') return { ok: false, code: 'name_taken', error: joined };
      giveWelcome(companyById(state, joined.companyId)!, state.tick);
      assertSound(state);
    } catch (cause) { return { ok: false, code: 'order_failed', error: THREW, cause }; }
    await writeWorld(q, state, saved);
    const c = companyById(state, joined.companyId)!, at = now?.() ?? new Date();
    await q.query(
      `update game.accounts set world_id = $2, founder_id = $3, joined_at = coalesce(joined_at, $4), welcome_until = $5, boost_used = '{}', last_seen_at = $4, last_seen_tick = $6, away = false where id = $1::uuid`,
      [accountId, worldId, joined.founderId, at, c.founder!.welcomeUntil, state.tick]);
    return { ok: true, companyId: c.id, name: nameOf(c), week };
  });
}

export type Claimed = { ok: true; companyId: string } | { ok: false; code: 'already_playing' | 'no_free_company'; error: string };
/**
 * For development (`POST /dev/claim`): gives the account the first person's company in the world, if nobody plays it yet. A new world has one
 * that nobody joined with. Asked again by an account that has its company, it changes nothing and says which one that is.
 */
export function claimCompany(db: Db, worldId: number, accountId: string): Promise<Claimed> {
  return db.tx(async (q) => {
    const [account] = await q.query<{ worldId: number | null; founderId: string | null }>('select world_id as "worldId", founder_id as "founderId" from game.accounts where id = $1::uuid for update', [accountId]);
    if (!account) throw new Error(`There is no account ${accountId}`);
    if (account.founderId !== null && account.worldId !== worldId) return { ok: false, code: 'already_playing', error: 'You play in another world already' };
    const [mine] = await q.query<{ companyId: string | null }>('select company_id as "companyId" from game.founders where world_id = $1 and id = $2', [worldId, account.founderId]);
    if (mine?.companyId) return { ok: true, companyId: mine.companyId };
    // Two accounts asking at once: the lock on the founder's row makes the second wait, and it then finds the founder taken.
    const [free] = await q.query<{ id: string; companyId: string }>(
      `select f.id, f.company_id as "companyId" from game.founders f join game.companies c on c.world_id = f.world_id and c.id = f.company_id and c.kind = 'human' and c.status = 'active'
       where f.world_id = $1 order by f.id limit 1 for update of f`, [worldId]);
    const [theirs] = free ? await q.query('select 1 from game.accounts where world_id = $1 and founder_id = $2', [worldId, free.id]) : [];
    if (!free || theirs) return { ok: false, code: 'no_free_company', error: 'Somebody plays the company of this world already' };
    await q.query('update game.accounts set world_id = $2, founder_id = $3 where id = $1::uuid', [accountId, worldId, free.id]);
    return { ok: true, companyId: free.companyId };
  });
}
