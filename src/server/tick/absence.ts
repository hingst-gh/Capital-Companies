/** Players who stay away: before a week is resolved, their companies are frozen if nobody depends on them, and woken when they are back. */
import type { Queryable } from '../../db/client.ts';
import { freezeRefusal } from '../../engine/freeze.ts';
import { companyById } from '../../engine/realm.ts';
import type { GameState } from '../../engine/state.ts';

/** A company is frozen when its player was last here more than this many weeks ago. */
export const AWAY_TICKS = 40;
export interface Absent {
  /** Companies this week freezes or wakes. */
  frozen: string[]; woken: string[];
  /** Companies that go on without their player, and why they cannot be frozen. */
  away: { companyId: string; reason: string }[];
}

/**
 * Gives the system's orders for the coming week, in the transaction that resolves it, and flags the accounts whose company goes on alone.
 * Weeks are counted by the ticks written down when a player was here. Accounts from before those were written count from now.
 */
export async function orderAbsences(q: Queryable, worldId: number, state: GameState): Promise<Absent> {
  const now = state.tick, out: Absent = { frozen: [], woken: [], away: [] };
  const rows = await q.query<{ id: string; founderId: string; companyId: string; seen: number | null; away: boolean }>(
    `select a.id, a.founder_id as "founderId", f.company_id as "companyId", a.last_seen_tick as seen, a.away from game.accounts a
     join game.founders f on f.world_id = a.world_id and f.id = a.founder_id where a.world_id = $1 order by a.created_at, a.id`, [worldId]);
  const give = async (type: string, r: { founderId: string; companyId: string }): Promise<void> => {
    await q.query(`insert into game.orders (world_id, founder_id, company_id, client_id, for_tick, type, args, source) values ($1, $2, $3, gen_random_uuid(), $4, $5, '{}', 'system')`, [worldId, r.founderId, r.companyId, now + 1, type]);
  };
  if (rows.some((r) => r.seen === null)) await q.query('update game.accounts set last_seen_tick = $2 where world_id = $1 and founder_id is not null and last_seen_tick is null', [worldId, now]);
  for (const r of rows) {
    const c = companyById(state, r.companyId);
    if (!c || c.ai) continue;
    const gone = now - (r.seen ?? now) > AWAY_TICKS, reason = gone && !c.frozen ? freezeRefusal(c) : null;
    if (c.frozen && !gone) { await give('wakeCompany', r); out.woken.push(r.companyId); }
    else if (gone && !c.frozen && reason === null) { await give('freezeCompany', r); out.frozen.push(r.companyId); }
    if (reason !== null) out.away.push({ companyId: r.companyId, reason });
    if (r.away !== (reason !== null)) await q.query('update game.accounts set away = $2 where id = $1::uuid', [r.id, reason !== null]);
  }
  return out;
}
/** Takes the system's orders for a week back, when it could not be resolved: the next try looks again at who is here. */
export async function dropAbsences(q: Queryable, worldId: number, tick: number): Promise<void> {
  await q.query(`delete from game.orders where world_id = $1 and for_tick = $2 and source = 'system' and status = 'queued' and type in ('freezeCompany', 'wakeCompany')`, [worldId, tick]);
}
