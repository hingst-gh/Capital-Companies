/** The world as a request reads it. Reading all of it is slow, so one copy is kept and read again only when its version has changed. */
import { linkedAccounts, recallAccounts } from '../../db/accounts.ts';
import type { Db, Queryable } from '../../db/client.ts';
import { stagedView } from '../../db/orders.ts';
import type { Staged } from '../../db/orders.ts';
import { RESUMES } from '../rejoin.ts';
import { KeptRows, readKept } from '../../db/worldRows.ts';
import { companyById, sealWorld, worldOf } from '../../engine/realm.ts';
import type { GameState } from '../../engine/state.ts';
import type { Registry } from '../orders/registry.ts';
import type { Played } from '../views/played.ts';

/**
 * What a player's view is made from: the version of the world, which goes up with every published week and every trade, and the company's
 * waiting orders. An order never waits again once it is cancelled, replaced or dealt with, and new ones get higher numbers, so the highest
 * number and the count tell any two moments apart. For a player who has rejoined, the time the company goes on can change as well.
 * For one whose company stands still and who has not, the week they would go on with depends on whether a week is open for orders (`standsStill`). The database is asked, because the tick job and other servers change it too.
 */
async function markOf(q: Queryable, worldId: number, companyId: string, standsStill: (version: number) => Promise<boolean>, now: () => Date): Promise<Pick<Mine, 'mark' | 'rejoining' | 'next'> & { version: number }> {
  const [r] = await q.query<{ version: number; last: unknown; n: number; back: number | null; at: Date | null; week: number | null; status: string | null; cutoff: Date | null }>(
    `select w.version, o.last, o.n, b.for_tick as back, b.at, t.number as week, t.status, t.cutoff_at as cutoff from game.worlds w
     left join lateral (select number, status, cutoff_at from game.ticks where world_id = $1 order by number desc limit 1) t on true
     left join lateral (${RESUMES}) b on true,
       (select max(seq) as last, count(*)::int as n from game.orders where world_id = $1 and company_id = $2 and status = 'queued') o where w.id = $1`, [worldId, companyId]);
  if (!r) throw new Error(`There is no world ${worldId}`);
  const rejoining = r.back !== null ? { resumesAt: r.at?.toISOString() ?? null } : null;
  // As `weekOpen` in `db/orders.ts` has it, but without a lock: an order given now would be for this week.
  const open = r.week === null ? undefined : r.status === 'open' && (r.cutoff === null || +now() < +r.cutoff) ? r.week : r.week + 1;
  const next = r.back ?? (await standsStill(r.version) ? open : undefined);
  return { version: r.version, mark: `${r.version}:${r.last}:${r.n}${rejoining ? `:${rejoining.resumesAt}` : ''}${next === undefined ? '' : `:${next}`}`, rejoining, next };
}

/** A person's company in the published week, and with its waiting orders carried out. Nothing may change either: work on a copy. */
export interface Mine { mark: string; published: GameState; /** The companies accounts play in that week. */ played: Played; staged: Staged; /** Their player has rejoined: when the company goes on, if that is known. */ rejoining: { resumesAt: string | null } | null; /** For a company that stands still: the week it goes on with, if its player has rejoined or does so now. */ next: number | undefined }
export interface Reader {
  /** The published world, as its first company, and the companies accounts play in it. Nothing may change either. */
  world(): Promise<{ version: number; state: GameState; played: Played }>;
  /** Changes whenever `mine` would. Cheap to ask for. */
  mark(companyId: string): Promise<string>;
  /** What is kept of the world's rows, for who carries out a trade. */
  kept: KeptRows;
  /** Null when the world has no such company, or the computer runs it. */
  mine(companyId: string): Promise<Mine | null>;
}

/** How many players' staged worlds are kept: enough for those who have a window with a preview open. Each is a whole world. */
const MAX_STAGED = 8;

export function reader(db: Db, worldId: number, registry?: Registry, now: () => Date = () => new Date()): Reader {
  const rows = new KeptRows();
  /** Whoever changes which company an account plays raises the world's version with it, so who plays is kept as long as the world is. */
  interface Read { state: GameState; played: Played }
  let last: { version: number; read: Promise<Read> } | null = null;
  const at = (q: Queryable, version: number): Promise<Read> => {
    if (last?.version !== version) {
      // Kept as a promise, so that everybody who comes for a new week waits for one reading of it.
      const next = { version, read: readKept(q, worldId, rows).then(async ({ state }): Promise<Read> => {
        await recallAccounts(q, worldId, state);
        const played = new Set((await linkedAccounts(q, worldId)).map((a) => a.companyId));
        sealWorld(state);
        return { state, played };
      }) };
      next.read.catch(() => { if (last === next) last = null; });
      last = next;
    }
    return last.read;
  };
  /** The world and the orders from the same moment. */
  const moment = <T>(work: (q: Queryable) => Promise<T>): Promise<T> => db.tx(async (q) => { await q.query('set transaction isolation level repeatable read, read only'); return work(q); });
  const kept = new Map<string, Mine>();
  /** Told from the copy of the world that is kept. When that is an older one, everything made from it is old too. */
  const still = (companyId: string, q?: Queryable) => async (version: number): Promise<boolean> => {
    const read = q ? await at(q, version) : last?.version === version ? await last.read : null;
    return !!read && !!companyById(read.state, companyId)?.frozen;
  };
  return {
    kept: rows,
    world: () => moment(async (q) => {
      const [r] = await q.query<{ version: number }>('select version from game.worlds where id = $1', [worldId]);
      if (!r) throw new Error(`There is no world ${worldId}`);
      return { version: r.version, ...await at(q, r.version) };
    }),
    mark: async (companyId) => (await markOf(db, worldId, companyId, still(companyId), now)).mark,
    mine: async (companyId) => {
      const had = kept.get(companyId);
      if (had && had.mark === (await markOf(db, worldId, companyId, still(companyId), now)).mark) { kept.delete(companyId); kept.set(companyId, had); return had; }
      return moment(async (q) => {
        const { version, mark, rejoining, next } = await markOf(q, worldId, companyId, still(companyId, q), now), { state, played } = await at(q, version), published = companyById(state, companyId);
        if (!published || published.ai) return null;
        const staged = await stagedView(q, published, { worldId, companyId }, registry, { dice: 'fixed' }), mine = { mark, published, played, staged, rejoining, next };
        for (const c of new Set([staged.company, staged.inForce])) sealWorld(c);
        kept.delete(companyId); kept.set(companyId, mine);
        if (kept.size > MAX_STAGED) kept.delete(kept.keys().next().value!);
        return mine;
      });
    },
  };
}
