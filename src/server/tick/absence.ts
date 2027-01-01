/** Players who stay away: before a week is resolved, their companies are frozen. Those who rejoined go on. */
import type { Queryable } from '../../db/client.ts';
import { freezeRefusal } from '../../engine/freeze.ts';
import { humansOf, keyOf } from '../../engine/index.ts';
import type { GameState } from '../../engine/state.ts';

/** A company is frozen when its player was last here more than this many weeks ago. */
export const AWAY_TICKS = 40;
/** Companies this week freezes, and those whose players have rejoined (`rejoin.ts` gave the order). */
export interface Absent { frozen: string[]; woken: string[] }

/**
 * Gives the system's orders for the coming week, in the transaction that resolves it, in the order of the realm.
 * A frozen company stays so until its player rejoins, whatever else they do; the count then starts again.
 * Weeks are counted by the ticks written down when a player was here. Accounts from before those were written count from now.
 * (`accounts.away` flagged companies that could not be frozen. There are none any more: nothing reads it.)
 */
export async function orderAbsences(q: Queryable, worldId: number, state: GameState): Promise<Absent> {
  const now = state.tick, out: Absent = { frozen: [], woken: [] };
  const rows = await q.query<{ founderId: string; companyId: string; seen: number | null }>(
    `select a.founder_id as "founderId", f.company_id as "companyId", a.last_seen_tick as seen from game.accounts a
     join game.founders f on f.world_id = a.world_id and f.id = a.founder_id where a.world_id = $1`, [worldId]);
  const give = async (type: string, r: { founderId: string; companyId: string }): Promise<void> => {
    await q.query(`insert into game.orders (world_id, founder_id, company_id, client_id, for_tick, type, args, source) values ($1, $2, $3, gen_random_uuid(), $4, $5, '{}', 'system')`, [worldId, r.founderId, r.companyId, now + 1, type]);
  };
  if (rows.some((r) => r.seen === null)) await q.query('update game.accounts set last_seen_tick = $2 where world_id = $1 and founder_id is not null and last_seen_tick is null', [worldId, now]);
  const back = (await q.query<{ id: string }>(`select distinct company_id as id from game.orders where world_id = $1 and for_tick = $2 and source = 'system' and status = 'queued' and type = 'wakeCompany'`, [worldId, now + 1])).map((r) => r.id);
  for (const c of humansOf(state)) {
    const r = rows.find((x) => x.companyId === keyOf(c));
    if (!r) continue;
    if (back.includes(r.companyId)) {
      await q.query('update game.accounts set last_seen_tick = $3 where world_id = $1 and founder_id = $2', [worldId, r.founderId, now]);
      out.woken.push(r.companyId);
    } else if (now - (r.seen ?? now) > AWAY_TICKS && freezeRefusal(c) === null) { await give('freezeCompany', r); out.frozen.push(r.companyId); }
  }
  return out;
}
/** Takes back the week's orders to freeze, when it could not be resolved: the next try looks again at who is here. Those who rejoined stay so. */
export async function dropAbsences(q: Queryable, worldId: number, tick: number): Promise<void> {
  await q.query(`delete from game.orders where world_id = $1 and for_tick = $2 and source = 'system' and status = 'queued' and type = 'freezeCompany'`, [worldId, tick]);
}
