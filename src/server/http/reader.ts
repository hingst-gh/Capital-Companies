/** The world as a request reads it. Reading all of it is slow, so one copy is kept and read again only when its version has changed. */
import { recallWipes } from '../../db/accounts.ts';
import type { Db, Queryable } from '../../db/client.ts';
import { stagedView } from '../../db/orders.ts';
import type { Staged } from '../../db/orders.ts';
import { RESUMES } from '../rejoin.ts';
import { readWorld } from '../../db/worldRows.ts';
import { companyById } from '../../engine/realm.ts';
import type { GameState } from '../../engine/state.ts';
import type { Registry } from '../orders/registry.ts';

/**
 * What a player's view is made from: the version of the world, which goes up with every published week and every trade, and the company's
 * waiting orders. An order never waits again once it is cancelled, replaced or dealt with, and new ones get higher numbers, so the highest
 * number and the count tell any two moments apart. For a player who has rejoined, the time the company goes on can change as well. The database is asked, because the tick job and other servers change it too.
 */
async function markOf(q: Queryable, worldId: number, companyId: string): Promise<{ version: number; mark: string; rejoining: Mine['rejoining'] }> {
  const [r] = await q.query<{ version: number; last: unknown; n: number; back: boolean; at: Date | null }>(
    `select w.version, o.last, o.n, b.for_tick is not null as back, b.at from game.worlds w
     left join lateral (${RESUMES}) b on true,
       (select max(seq) as last, count(*)::int as n from game.orders where world_id = $1 and company_id = $2 and status = 'queued') o where w.id = $1`, [worldId, companyId]);
  if (!r) throw new Error(`There is no world ${worldId}`);
  const rejoining = r.back ? { resumesAt: r.at?.toISOString() ?? null } : null;
  return { version: r.version, mark: `${r.version}:${r.last}:${r.n}${rejoining ? `:${rejoining.resumesAt}` : ''}`, rejoining };
}

/** A person's company in the published week, and with its waiting orders carried out. Nothing may change either: work on a copy. */
export interface Mine { mark: string; published: GameState; staged: Staged; /** Their player has rejoined: when the company goes on, if that is known. */ rejoining: { resumesAt: string | null } | null }
export interface Reader {
  /** The published world, as its first company. Nothing may change it. */
  world(): Promise<{ version: number; state: GameState }>;
  /** Changes whenever `mine` would. Cheap to ask for. */
  mark(companyId: string): Promise<string>;
  /** Null when the world has no such company, or the computer runs it. */
  mine(companyId: string): Promise<Mine | null>;
}

/** How many players' staged worlds are kept: enough for those who have a window with a preview open. Each is a whole world. */
const MAX_STAGED = 8;

export function reader(db: Db, worldId: number, registry?: Registry): Reader {
  let last: { version: number; state: Promise<GameState> } | null = null;
  const at = (q: Queryable, version: number): Promise<GameState> => {
    if (last?.version !== version) {
      // Kept as a promise, so that everybody who comes for a new week waits for one reading of it.
      const next = { version, state: readWorld(q, worldId).then(async ({ state }) => { await recallWipes(q, worldId, state); return state; }) };
      next.state.catch(() => { if (last === next) last = null; });
      last = next;
    }
    return last.state;
  };
  /** The world and the orders from the same moment. */
  const moment = <T>(work: (q: Queryable) => Promise<T>): Promise<T> => db.tx(async (q) => { await q.query('set transaction isolation level repeatable read, read only'); return work(q); });
  const kept = new Map<string, Mine>();
  return {
    world: () => moment(async (q) => {
      const [r] = await q.query<{ version: number }>('select version from game.worlds where id = $1', [worldId]);
      if (!r) throw new Error(`There is no world ${worldId}`);
      return { version: r.version, state: await at(q, r.version) };
    }),
    mark: async (companyId) => (await markOf(db, worldId, companyId)).mark,
    mine: async (companyId) => {
      const had = kept.get(companyId);
      if (had && had.mark === (await markOf(db, worldId, companyId)).mark) { kept.delete(companyId); kept.set(companyId, had); return had; }
      return moment(async (q) => {
        const { version, mark, rejoining } = await markOf(q, worldId, companyId), published = companyById(await at(q, version), companyId);
        if (!published || published.ai) return null;
        const mine = { mark, published, staged: await stagedView(q, published, { worldId, companyId }, registry, { dice: 'fixed' }), rejoining };
        kept.delete(companyId); kept.set(companyId, mine);
        if (kept.size > MAX_STAGED) kept.delete(kept.keys().next().value!);
        return mine;
      });
    },
  };
}
