/**
 * How a player who was away for long comes back: by saying so. Until then they can look around as they like, and nothing starts to run.
 * It is written down at once as an order of the system for the next week that takes orders. That week begins with the company going on, and the
 * player's own orders come after it.
 */
import type { Db } from '../db/client.ts';
import { lockCompany, standing, weekOpen } from '../db/orders.ts';

/** The week a company goes on with and the time it is out, as SQL on a company `$2` of a world `$1`. No row before its player has rejoined, and no time for a week that is held or has none yet. */
export const RESUMES = `select o.for_tick, case when t.status <> 'held' then t.resolves_at end as at from game.orders o left join game.ticks t on t.world_id = o.world_id and t.number = o.for_tick
  where o.world_id = $1 and o.company_id = $2 and o.source = 'system' and o.type = 'wakeCompany' and o.status = 'queued' order by o.seq limit 1`;

export type Rejoined = { rejoining: true; resumesAt: Date | null } | { rejoining: false };
/** Asked again, it answers the same. For a company that does not stand still it does nothing. */
export function rejoin(db: Db, o: { worldId: number; companyId: string; founderId: string; accountId: string }, now?: Date): Promise<Rejoined> {
  return db.tx(async (q): Promise<Rejoined> => {
    await lockCompany(q, o.worldId, o.companyId);
    const week = await weekOpen(q, o.worldId, now); // read before the company, so that the week cannot close in between
    const { frozen, back } = await standing(q, o.worldId, o.companyId);
    if (!frozen) return { rejoining: false };
    if (back === null) {
      await q.query(`insert into game.orders (world_id, founder_id, company_id, client_id, for_tick, type, args, source) values ($1, $2, $3, gen_random_uuid(), $4, 'wakeCompany', '{}', 'system')`, [o.worldId, o.founderId, o.companyId, week]);
      // When they were last here, for people to read. The weeks of an absence are counted again from the week that carries this out (`tick/absence.ts`).
      await q.query('update game.accounts set last_seen_at = $2 where id = (select id from game.accounts where id = $1::uuid for update skip locked)', [o.accountId, now ?? new Date()]);
    }
    const [r] = await q.query<{ at: Date | null }>(RESUMES, [o.worldId, o.companyId]);
    return { rejoining: true, resumesAt: r?.at ?? null };
  });
}
