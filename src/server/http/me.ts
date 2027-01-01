/** Each player's own view, kept ready between requests. Working one out takes the whole world; checking that it still holds takes one small query. */
import { createHash } from 'node:crypto';
import type { Db, Queryable } from '../../db/client.ts';
import { stagedView } from '../../db/orders.ts';
import { readWorld } from '../../db/worldRows.ts';
import { companyById } from '../../engine/realm.ts';
import type { GameState } from '../../engine/state.ts';
import { playerView } from '../views/index.ts';

export interface Page { etag: string; body: string }
/** How many players' views are kept. The one that was asked for longest ago goes first. */
const MAX_PAGES = 200;

/**
 * What a view was made from: the version of the world, which goes up with every published week and every trade, and the company's waiting
 * orders. An order never waits again once it is cancelled or dealt with, and new ones get higher numbers, so the highest number and the count
 * tell any two moments apart. The database is asked, because the tick job and other servers change it too.
 */
async function markOf(q: Queryable, worldId: number, companyId: string): Promise<{ version: number; mark: string }> {
  const [r] = await q.query<{ version: number; last: unknown; n: number }>(
    `select w.version, o.last, o.n from game.worlds w,
       (select max(seq) as last, count(*)::int as n from game.orders where world_id = $1 and company_id = $2 and status = 'queued') o where w.id = $1`, [worldId, companyId]);
  if (!r) throw new Error(`There is no world ${worldId}`);
  return { version: r.version, mark: `${r.version}:${r.last}:${r.n}` };
}

/** Gives a function from a company to its page, or null when the world has no such company. */
export function mePages(db: Db, worldId: number, maxPages = MAX_PAGES): (companyId: string) => Promise<Page | null> {
  const pages = new Map<string, Page & { mark: string }>();
  /** The last world read. Nothing may change it: `stagedView` and the views work on copies. */
  let world: { version: number; state: Promise<GameState> } | null = null;
  const worldAt = (q: Queryable, version: number): Promise<GameState> => {
    if (world?.version !== version) {
      // Kept as a promise, so that everybody who comes for a new week waits for one reading of it.
      const next = { version, state: readWorld(q, worldId).then((w) => w.state) };
      next.state.catch(() => { if (world === next) world = null; });
      world = next;
    }
    return world.state;
  };

  return async (companyId) => {
    const had = pages.get(companyId);
    if (had && had.mark === (await markOf(db, worldId, companyId)).mark) {
      pages.delete(companyId); pages.set(companyId, had); // now the last to go
      return had;
    }
    return db.tx(async (q) => {
      await q.query('set transaction isolation level repeatable read, read only'); // the world and the orders from the same moment
      const { version, mark } = await markOf(q, worldId, companyId), state = await worldAt(q, version), asker = companyById(state, companyId);
      if (!asker || asker.ai) return null;
      const staged = await stagedView(q, state, { worldId, companyId });
      const body = JSON.stringify({ view: playerView(asker, staged.company), refused: staged.refused.map(({ seq, type, error }) => ({ id: seq, name: type, reason: error })) });
      const page = { mark, body, etag: `"${createHash('sha256').update(body).digest('base64url')}"` };
      pages.delete(companyId); pages.set(companyId, page);
      if (pages.size > maxPages) pages.delete(pages.keys().next().value!);
      return page;
    });
  };
}
